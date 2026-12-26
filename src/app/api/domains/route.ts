import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains as domainsTable } from "@/db/schema";
import { normalizeHostname } from "@/lib/domains/utils";
import { getEnv } from "@/lib/cloudflare";
import { requireUser } from "@/lib/auth/cookies";
import { canManageDomains, isPrimaryAdmin } from "@/lib/auth/admin";
import { getStoredPrimaryDomainId } from "@/lib/domains/primary";
import { listPendingDeletions } from "@/lib/domains/deletion";
import { orderByPrimary } from "@/lib/domains/primary-utils";
import { addDomainSchema } from "@/lib/validators";
import { addDomainForUser } from "@/lib/domains/service";
import { getDomainScope, listScopedDomains } from "@/lib/multidominio/scope";
import { provisionSendgridDomain } from "@/lib/multidominio/sendgrid";
import { createAuditLog } from "@/lib/mailboxes/audit";
import type { DnsStatusSummary } from "@/lib/dns-status";
import { isDomainDnsReady, summariseDomainDns } from "@/lib/domains/dns-view";
import { getDomainProvisioningError } from "@/lib/domains/errors";
import { mtaStsBlockedResponse } from "@/lib/deliverability/mta-sts-block-response";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDomainPlatform } from "@/lib/domains/platform";

export async function GET(request: NextRequest) {
	const env = getEnv();
	const user = await requireUser(env, request);
	const storedPrimaryId = await getStoredPrimaryDomainId(env);
	// Only the primary admin's own list can tell which domain is primary when none was chosen yet.
	// Multidominio: el superadmin ve todos los dominios; el resto, aquellos de los que es miembro.
	const scoped = await listScopedDomains(env, await getDomainScope(env, user));
	const domains = orderByPrimary(scoped.map((row) => row.domain), storedPrimaryId, isPrimaryAdmin(user));

	const includeDns = request.nextUrl.searchParams.get("includeDns") === "true";

	const dns: Record<string, DnsStatusSummary> = {};
	let domainViews = domains;
	if (includeDns) {
		const results = await Promise.allSettled(
			domains.map(async (domain) => {
				const { summary, sendingEnabled } = await summariseDomainDns(env, domain, { saved: true });
				return { id: domain.id, summary, sendingEnabled };
			}),
		);
		const sendingEnabledByDomain = new Map<string, boolean>();
		for (const r of results) {
			if (r.status === "fulfilled") {
				dns[r.value.id] = r.value.summary;
				sendingEnabledByDomain.set(r.value.id, r.value.sendingEnabled);
			}
		}
		domainViews = domains.map((domain) => ({
			...domain,
			sendingEnabled: sendingEnabledByDomain.get(domain.id) ?? domain.sendingEnabled,
		}));
	}

	if (request.nextUrl.searchParams.get("dnsStatus") === "true") {
		domainViews = await Promise.all(
			domainViews.map(async (domain) => ({
				...domain,
				// A domain that receives nothing, by choice, has no inbound DNS to miss.
				dnsReady: domain.receivingProvider === "none" && !domain.dnsSkipped
					? true
					: await isDomainDnsReady(env, domain, { saved: true }),
			})),
		);
	}

	const pending = await listPendingDeletions(env);
	// Domains waiting to be removed go to the bottom.
	const listed = domainViews
		.map((domain) => ({ ...domain, pendingDeletion: pending.get(domain.id) ?? null }))
		.sort((a, b) => Number(!!a.pendingDeletion) - Number(!!b.pendingDeletion));

	return NextResponse.json({ domains: listed, dns: includeDns ? dns : undefined, canSetPrimary: isPrimaryAdmin(user), platform: getDomainPlatform(env) });
}

export async function POST(request: Request) {
	const env = getEnv();
	const user = await requireUser(env, request);
	if (!canManageDomains(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const parsed = addDomainSchema.safeParse(await request.json());
	if (!parsed.success) {
		return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	}
	// Multidominio: volver a agregar un dominio que ya existe lo reiniciaba (pendiente, sin proveedores)
	// y dejaba de recibir y enviar. Sin Cloudflare no hay nada que reaprovisionar: se rechaza sin tocarlo.
	const hostname = normalizeHostname(parsed.data.hostname);
	const [existing] = await getDb(env).select({ id: domainsTable.id }).from(domainsTable).where(eq(domainsTable.hostname, hostname)).limit(1);
	if (existing) {
		return NextResponse.json({ error: `${hostname} ya está registrado. Elígelo en el selector de dominio.`, code: "DOMINIO_YA_EXISTE" }, { status: 409 });
	}

	try {
		const result = await addDomainForUser(env, user.id, parsed.data.hostname, {
			// Multidominio: sin Cloudflare, los DNS siempre se publican a mano.
			skipDns: true,
			enableRouting: parsed.data.enableRouting,
			enableSending: parsed.data.enableSending,
			replaceMxRecords: parsed.data.replaceMxRecords,
			receivingProvider: "none",
			sendingProvider: "none",
		});
		// Alta en SendGrid (autenticación de envío + Inbound Parse) y registros a copiar.
		const sendgrid = await provisionSendgridDomain(env, result.domain);
		await createAuditLog(env, { actorUserId: user.id, domainId: result.domain.id, action: "domain.created", metadata: { hostname: result.domain.hostname } });
		return NextResponse.json({ ...result, sendgrid: { ...sendgrid, dnsRecords: JSON.parse(sendgrid.dnsRecords) } });
	} catch (err) {
		const blocked = await mtaStsBlockedResponse(err);
		if (blocked) return blocked;
		const failure = getDomainProvisioningError(err, "Failed to add domain");
		return NextResponse.json(
			{ error: failure.message, code: failure.code },
			{ status: failure.status },
		);
	}
}
