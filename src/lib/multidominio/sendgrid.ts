import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, sendgridDomains } from "@/db/schema";
import { queryDns } from "@/lib/dns-query";

/**
 * Alta de un dominio en SendGrid (autenticación de envío + Inbound Parse) y verificación de sus
 * registros DNS. Ver replica/sendgrid-entrada.md.
 *
 * Sin SENDGRID_API_KEY (desarrollo local, Zona Roja pendiente) funciona en modo «simulado»:
 * genera los registros con la forma que devuelve SendGrid, pero con valores de ejemplo, y no
 * llama a ninguna API. Con la clave llama a la API v3 real.
 */
export type DnsRecord = {
	/** Para qué sirve, en español, para la tabla de la consola. */
	purpose: "recepcion" | "envio" | "spf" | "dkim" | "dmarc";
	type: "MX" | "TXT" | "CNAME";
	name: string;
	value: string;
	priority?: number;
	/** Resultado de la última comprobación por DNS público. */
	status?: "encontrado" | "falta" | "distinto";
	found?: string[];
};

export const SENDGRID_INBOUND_MX = "mx.sendgrid.net";
const SENDGRID_API = "https://api.sendgrid.com/v3";

/** Locales que SendGrid Inbound Parse no entrega: no se pueden crear como buzón. */
export const RESERVED_LOCAL_PARTS = ["abuse", "postmaster", "unsubscribe"] as const;

function readVar(env: CloudflareEnv, name: string): string | undefined {
	const value = (env as unknown as Record<string, unknown>)[name] ?? process.env[name];
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function sendgridMode(env: CloudflareEnv): "api" | "simulado" {
	// SENDGRID_SIMULADO=1 fuerza el alta simulada aunque haya clave (desarrollo con el SendGrid simulado local).
	if (readVar(env, "SENDGRID_SIMULADO") === "1") return "simulado";
	return readVar(env, "SENDGRID_API_KEY") ? "api" : "simulado";
}

function inboundUrl(env: CloudflareEnv): string {
	const base = readVar(env, "SUPABASE_URL") ?? "http://127.0.0.1:54321";
	const token = readVar(env, "INBOUND_URL_TOKEN") ?? "token-local";
	return `${base.replace(/\/+$/, "")}/functions/v1/entrada/${token}`;
}

async function sendgridFetch(env: CloudflareEnv, path: string, init: RequestInit = {}) {
	const key = readVar(env, "SENDGRID_API_KEY");
	if (!key) throw new Error("Falta SENDGRID_API_KEY");
	const response = await fetch(`${SENDGRID_API}${path}`, {
		...init,
		headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
		signal: AbortSignal.timeout(15_000),
	});
	const text = await response.text();
	const body = text ? JSON.parse(text) : null;
	if (!response.ok) throw new Error(`SendGrid ${path} respondió ${response.status}: ${text.slice(0, 300)}`);
	return body;
}

function baseRecords(hostname: string): DnsRecord[] {
	return [
		{ purpose: "recepcion", type: "MX", name: hostname, value: SENDGRID_INBOUND_MX, priority: 10 },
		{ purpose: "dmarc", type: "TXT", name: `_dmarc.${hostname}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${hostname}` },
	];
}

type SgDnsEntry = { host: string; type: string; data: string };

function recordsFromSendgrid(hostname: string, dns: Record<string, SgDnsEntry>): DnsRecord[] {
	const records: DnsRecord[] = [];
	for (const [key, entry] of Object.entries(dns ?? {})) {
		const type = entry.type.toUpperCase() as DnsRecord["type"];
		const purpose: DnsRecord["purpose"] = key.startsWith("dkim") ? "dkim" : key.includes("spf") ? "spf" : "envio";
		records.push({ purpose, type, name: entry.host, value: entry.data, ...(type === "MX" ? { priority: 10 } : {}) });
	}
	return [...baseRecords(hostname), ...records];
}

function simulatedRecords(hostname: string): DnsRecord[] {
	// Misma forma que devuelve SendGrid con automatic_security=false (subdominio de rebote, SPF y DKIM).
	return [
		...baseRecords(hostname),
		{ purpose: "envio", type: "MX", name: `em.${hostname}`, value: SENDGRID_INBOUND_MX, priority: 10 },
		{ purpose: "spf", type: "TXT", name: `em.${hostname}`, value: "v=spf1 include:sendgrid.net ~all" },
		{ purpose: "dkim", type: "TXT", name: `s1._domainkey.${hostname}`, value: "k=rsa; t=s; p=CLAVE-PUBLICA-QUE-DARA-SENDGRID" },
	];
}

/**
 * Da de alta el dominio en SendGrid y guarda los registros a publicar. Idempotente: si ya
 * existe la fila, la devuelve.
 */
export async function provisionSendgridDomain(env: CloudflareEnv, domain: { id: string; hostname: string }) {
	const db = getDb(env);
	const [existing] = await db.select().from(sendgridDomains).where(eq(sendgridDomains.domainId, domain.id)).limit(1);
	// Un alta que falló contra la API (clave sin permisos, red) se reintenta: si no, el dominio se quedaría
	// para siempre con los registros de ejemplo y sin Inbound Parse.
	const retry = !!existing && sendgridMode(env) === "api" && (existing.sgDomainAuthId == null || !existing.parseConfigured);
	if (existing && !retry) return existing;

	let records = simulatedRecords(domain.hostname);
	let sgDomainAuthId: number | null = null;
	let parseConfigured = false;
	let lastError: string | null = null;
	if (sendgridMode(env) === "api") {
		try {
			if (existing?.sgDomainAuthId != null) {
				// La autenticación ya existe; solo faltó Inbound Parse.
				sgDomainAuthId = existing.sgDomainAuthId;
				records = JSON.parse(existing.dnsRecords) as DnsRecord[];
			} else {
				const auth = await sendgridFetch(env, "/whitelabel/domains", {
					method: "POST",
					// automatic_security=false: el dominio recibe por SendGrid, y con CNAME automáticos el correo rebota en bucle.
					body: JSON.stringify({ domain: domain.hostname, automatic_security: false, default: false }),
				}) as { id: number; dns: Record<string, SgDnsEntry> };
				sgDomainAuthId = auth.id;
				records = recordsFromSendgrid(domain.hostname, auth.dns);
			}
			await sendgridFetch(env, "/user/webhooks/parse/settings", {
				method: "POST",
				body: JSON.stringify({ hostname: domain.hostname, url: inboundUrl(env), spam_check: false, send_raw: true }),
			});
			parseConfigured = true;
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
		}
	} else {
		parseConfigured = true;
	}
	if (existing) {
		// Si el reintento vuelve a fallar sin haber creado nada, se conservan los registros anteriores.
		const now = Math.floor(Date.now() / 1000);
		const [row] = await db.update(sendgridDomains).set({
			sgDomainAuthId,
			dnsRecords: sgDomainAuthId == null ? existing.dnsRecords : JSON.stringify(records),
			parseConfigured,
			lastError,
			updatedAt: now,
		}).where(eq(sendgridDomains.domainId, domain.id)).returning();
		return row ?? existing;
	}
	const [row] = await db.insert(sendgridDomains).values({
		domainId: domain.id,
		sgDomainAuthId,
		dnsRecords: JSON.stringify(records),
		parseHostname: domain.hostname,
		parseConfigured,
		lastError,
	}).onConflictDoNothing().returning();
	await db.update(domains).set({ receivingProvider: "sendgrid", sendingProvider: "sendgrid", sendingRequested: true }).where(eq(domains.id, domain.id));
	return row ?? (await db.select().from(sendgridDomains).where(eq(sendgridDomains.domainId, domain.id)).limit(1))[0];
}

function normalizeDnsValue(value: string): string {
	return value.trim().replace(/^"|"$/g, "").replace(/\.$/, "").replace(/\s+/g, " ").toLowerCase();
}

function matches(record: DnsRecord, found: string[]): boolean {
	const wanted = normalizeDnsValue(record.value);
	return found.some((answer) => {
		const value = normalizeDnsValue(answer);
		if (record.type === "MX") return value.endsWith(wanted); // "10 mx.sendgrid.net."
		if (record.purpose === "dmarc") return value.startsWith("v=dmarc1");
		if (record.purpose === "dkim") return value.includes("p=") && (wanted.includes("clave-publica") || value === wanted);
		return value === wanted;
	});
}

/** Comprueba cada registro por DNS público. «simulado» en local los da por encontrados si se pide. */
export async function checkDnsRecords(env: CloudflareEnv, records: DnsRecord[]): Promise<DnsRecord[]> {
	const simulate = sendgridMode(env) === "simulado" && readVar(env, "MULTIDOMINIO_DNS_SIMULADO") === "1";
	return Promise.all(records.map(async (record) => {
		if (simulate) return { ...record, status: "encontrado" as const, found: [record.value] };
		try {
			const found = await queryDns(record.name, record.type);
			if (found.length === 0) return { ...record, status: "falta" as const, found };
			return { ...record, status: matches(record, found) ? ("encontrado" as const) : ("distinto" as const), found };
		} catch {
			return { ...record, status: "falta" as const, found: [] };
		}
	}));
}

export async function getSendgridDomainView(env: CloudflareEnv, domainId: string) {
	const db = getDb(env);
	const [row] = await db.select().from(sendgridDomains).where(eq(sendgridDomains.domainId, domainId)).limit(1);
	if (!row) return null;
	return { ...row, dnsRecords: JSON.parse(row.dnsRecords) as DnsRecord[], mode: sendgridMode(env) };
}

/** Si el dominio ya tiene en SendGrid otra autenticación válida distinta de la nuestra. */
export async function hasOtherValidAuth(env: CloudflareEnv, hostname: string, ownId: number): Promise<boolean> {
	const list = await sendgridFetch(env, `/whitelabel/domains?domain=${encodeURIComponent(hostname)}&limit=50`) as { id: number; domain: string; valid: boolean }[] | null;
	return (list ?? []).some((auth) => auth.id !== ownId && auth.domain?.toLowerCase() === hostname.toLowerCase() && auth.valid);
}

/**
 * Verifica el dominio: DNS públicos y, con clave, la validación de SendGrid. Si el MX de recepción
 * está, el dominio pasa a activo y recibe; si además la autenticación es válida, puede enviar.
 */
export async function verifySendgridDomain(env: CloudflareEnv, domainId: string) {
	const db = getDb(env);
	// «Verificar» también reintenta un alta en SendGrid que falló (p. ej. la clave no tenía permisos).
	const [domain] = await db.select({ id: domains.id, hostname: domains.hostname }).from(domains).where(eq(domains.id, domainId)).limit(1);
	if (domain) await provisionSendgridDomain(env, domain);
	const view = await getSendgridDomainView(env, domainId);
	if (!view) throw new Error("El dominio no tiene alta en SendGrid");
	const checked = await checkDnsRecords(env, view.dnsRecords);
	const ok = (purpose: DnsRecord["purpose"]) => checked.filter((record) => record.purpose === purpose).every((record) => record.status === "encontrado");
	const mxValid = ok("recepcion");
	const dmarcValid = ok("dmarc");
	let authValid = ok("envio") && ok("spf") && ok("dkim");
	let lastError: string | null = null;
	if (sendgridMode(env) === "api" && view.sgDomainAuthId) {
		try {
			// SendGrid deja válida una sola autenticación por dominio: validar la nuestra deja «Failed» la que el
			// cliente ya usaba (la que usan sus otros sistemas). Si ya
			// hay otra válida, SendGrid firma con ella y el dominio puede enviar: no se toca.
			const otherValid = domain ? await hasOtherValidAuth(env, domain.hostname, view.sgDomainAuthId) : false;
			if (otherValid) {
				authValid = true;
			} else {
				const result = await sendgridFetch(env, `/whitelabel/domains/${view.sgDomainAuthId}/validate`, { method: "POST" }) as { valid: boolean };
				authValid = !!result.valid;
			}
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
		}
	}
	const now = Math.floor(Date.now() / 1000);
	await db.update(sendgridDomains).set({
		dnsRecords: JSON.stringify(checked), mxValid, dmarcValid, authValid, lastCheckedAt: now, lastError, updatedAt: now,
	}).where(eq(sendgridDomains.domainId, domainId));
	// SendGrid puede negar Inbound Parse hasta que el dominio está autenticado: se reintenta después de
	// validar, y su error queda guardado (si no, la fila diría «sin error» con la recepción sin configurar).
	let parseConfigured = view.parseConfigured;
	if (domain && !parseConfigured && sendgridMode(env) === "api") {
		const retried = await provisionSendgridDomain(env, domain);
		parseConfigured = !!retried?.parseConfigured;
		if (!parseConfigured) lastError = retried?.lastError ?? lastError;
	}
	// Sin Inbound Parse el correo llegaría a SendGrid y no a nosotros: el dominio no se activa.
	if (mxValid && parseConfigured) {
		await db.update(domains).set({ status: "active", routingEnabled: true, routingStatus: "sendgrid", sendingEnabled: authValid }).where(eq(domains.id, domainId));
	}
	return { records: checked, mxValid, dmarcValid, authValid, parseConfigured, active: mxValid && parseConfigured, lastError };
}
