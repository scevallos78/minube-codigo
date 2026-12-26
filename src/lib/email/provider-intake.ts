import { EMAIL_APP_OFF_REASON, isEmailAppOn } from "@/lib/apps/mail-app";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { normalizeEmailAddress } from "@/lib/email/address";
import { inboundAttachmentLimitReasonFromRaw } from "@/lib/email/inbound-attachments";
import { intakeIncomingMail } from "@/lib/email/intake";
import { resolveInboundAddress } from "@/lib/email/routing";
import { forwardProviderMail } from "@/lib/multidominio/forward";
import { readHeaderMap, readSesTrace } from "@/lib/email/provider-trace";
import type { ProviderVerdicts } from "@/lib/spam/types";

export const MAX_PROVIDER_MESSAGE_BYTES = 25 * 1024 * 1024;

/**
 * Hands a message a mail provider delivered (SES, Resend) to the normal intake,
 * once per recipient on a domain Mailflare manages. Routing rules, account
 * forwarding and storage then behave exactly as for Cloudflare mail. A provider
 * cannot refuse the message after it has been accepted, so a reject or a size
 * limit simply drops it. Throws on infrastructure failure so the provider retries.
 */
export async function intakeProviderMail(
	env: CloudflareEnv,
	input: { provider: "ses" | "resend" | "imap" | "sendgrid"; from: string; recipients: string[]; raw: ArrayBuffer; headers?: Record<string, string>; verdicts?: ProviderVerdicts },
): Promise<{ delivered: number; forwarded: number; dropped: string | null }> {
	if (!(await isEmailAppOn(env))) return { delivered: 0, forwarded: 0, dropped: EMAIL_APP_OFF_REASON };
	if (input.raw.byteLength > MAX_PROVIDER_MESSAGE_BYTES) return { delivered: 0, forwarded: 0, dropped: "Message exceeds the 25 MiB receiving limit" };
	const limit = await inboundAttachmentLimitReasonFromRaw(input.raw);
	if (limit) return { delivered: 0, forwarded: 0, dropped: limit };
	const trace = readSesTrace(input.raw);
	const verdicts = input.verdicts ?? trace.verdicts;
	if (verdicts?.virus?.toUpperCase() === "FAIL") return { delivered: 0, forwarded: 0, dropped: "Message failed the virus scan" };

	// Providers that give no header map (Resend, or SES with a truncated list) still get the plain headers read from the message.
	const headers = input.headers ?? readHeaderMap(input.raw);
	const db = getDb(env);
	let delivered = 0;
	// Multidominio: un reenvío (regla catch-all o de buzón sin copia) también es correo aceptado,
	// aunque no se guarde; sin contarlo, la entrega quedaba «rechazado» y parecía perdida.
	let forwarded = 0;
	let rejected: string | null = null;
	const unknown: string[] = [];
	for (const recipient of [...new Set(input.recipients.map(normalizeEmailAddress).filter(Boolean))]) {
		const hostname = recipient.slice(recipient.lastIndexOf("@") + 1);
		// Only a domain that receives through this provider: other recipients on the message have their own route.
		const [domain] = await db.select({ id: domains.id }).from(domains).where(and(
			eq(domains.hostname, hostname),
			eq(domains.receivingProvider, input.provider),
			// Multidominio: un dominio pendiente de verificar no recibe aunque su MX ya apunte a SendGrid.
			...(input.provider === "sendgrid" ? [eq(domains.status, "active")] : []),
		)).limit(1);
		if (!domain) continue;
		// Multidominio: sin buzón, alias ni regla catch-all que lo reciba, no se guarda ni se encola;
		// la entrega queda «rechazado» con el motivo en vez de un «entregado» engañoso.
		if (input.provider === "sendgrid" && !(await resolveInboundAddress(db, recipient, normalizeEmailAddress(input.from)))) {
			unknown.push(recipient);
			continue;
		}
		const result = await intakeIncomingMail(
			env,
			{ from: normalizeEmailAddress(input.from), to: recipient, raw: input.raw, headers, verdicts, senderIp: trace.senderIp },
			// minube.biz: SendGrid entrega el correo ya aceptado; un reenvío sale como copia por el
			// proveedor de salida del dominio. Los demás proveedores siguen sin reenvío.
			{
				forward: input.provider === "sendgrid"
					? (destination, extra) => forwardProviderMail(env, { raw: input.raw, recipient, destination, envelopeFrom: normalizeEmailAddress(input.from), headers: extra })
					: async () => false,
			},
		);
		if (result.action === "store") delivered += 1;
		else if (result.action === "forward") forwarded += 1;
		else if (result.action === "reject") rejected = result.reason;
	}
	if (!delivered && !forwarded && unknown.length) return { delivered, forwarded, dropped: `Buzón inexistente: ${unknown.join(", ")}` };
	if (!delivered && !forwarded && rejected) return { delivered, forwarded, dropped: rejected };
	return { delivered, forwarded, dropped: null };
}
