import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domainSubscriptions, domains, mailboxes, users } from "@/db/schema";
import { isUniqueConstraintError } from "@/lib/database-errors";
import { newId } from "@/lib/ids";
import { passwordHashFor, syncSupabaseIdentity } from "@/lib/auth/identity";
import { deleteSupabaseIdentity } from "@/lib/supabase/auth";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { ensureBookingUsername } from "@/lib/booking/username";
import { addDomainForUser } from "@/lib/domains/service";
import { normalizeHostname } from "@/lib/domains/utils";
import { addMembership } from "./scope";
import { provisionSendgridDomain, RESERVED_LOCAL_PARTS, type DnsRecord } from "./sendgrid";
import { validateLocalPart, MailboxRequestError } from "./mailboxes";

/**
 * Alta pública (app.minube.biz/registro): una empresa crea su cuenta con su propio dominio.
 * Queda como administradora de ese dominio (nunca superadmin), con su buzón personal, el alta
 * en SendGrid y una prueba de 30 días del plan elegido. No hay cobro: eso llega con la pasarela.
 */

export const PLANES = ["equipo", "empresa", "agencia"] as const;
export type Plan = (typeof PLANES)[number];
export const DIAS_DE_PRUEBA = 30;

/** Dominios que nadie puede dar de alta: el del producto y los de correo gratuito. */
const DOMINIOS_RESERVADOS = [
	"minube.biz", "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
	"yahoo.com", "yahoo.es", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com",
	"zoho.com", "yandex.com", "mail.com", "example.com", "example.org", "example.net",
];

export class RegistroError extends Error {
	constructor(public code: "REGISTRO_CERRADO" | "DOMINIO_INVALIDO" | "DOMINIO_RESERVADO" | "DOMINIO_EN_USO" | "DIRECCION_INVALIDA" | "CLAVE_DEBIL" | "PLAN_INVALIDO", public status: number, message: string) {
		super(message);
	}
}

export type RegistroInput = {
	domain: string;
	localPart: string;
	name: string;
	password: string;
	plan: string;
	billingPeriod?: string;
	company?: string;
	resetEmail?: string;
};

/** El alta pública está cerrada salvo que REGISTRO_PUBLICO=1 (se abre al salir a producción). */
export function isRegistroAbierto(env: CloudflareEnv): boolean {
	const value = (env as unknown as Record<string, unknown>).REGISTRO_PUBLICO ?? process.env.REGISTRO_PUBLICO;
	return value === "1" || value === "true";
}

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function validarDominio(raw: string): string {
	const hostname = normalizeHostname(raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] ?? "");
	if (!HOSTNAME.test(hostname)) throw new RegistroError("DOMINIO_INVALIDO", 422, "Escribe un dominio válido, por ejemplo tuempresa.com.");
	if (DOMINIOS_RESERVADOS.some((reservado) => hostname === reservado || hostname.endsWith(`.${reservado}`))) {
		throw new RegistroError("DOMINIO_RESERVADO", 422, "Ese dominio no se puede usar. Escribe el dominio de tu empresa.");
	}
	return hostname;
}

export function validarPlan(raw: string): Plan {
	const plan = raw.trim().toLowerCase();
	if (!(PLANES as readonly string[]).includes(plan)) throw new RegistroError("PLAN_INVALIDO", 422, "Elige Equipo, Empresa o Agencia.");
	return plan as Plan;
}

export function validarClave(password: string): void {
	if (password.length < 10 || password.length > 128 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
		throw new RegistroError("CLAVE_DEBIL", 422, "La contraseña necesita al menos 10 caracteres, con letras y números.");
	}
}

export async function registrarEmpresa(env: CloudflareEnv, input: RegistroInput) {
	const db = getDb(env);
	const hostname = validarDominio(input.domain);
	const plan = validarPlan(input.plan);
	const billingPeriod = input.billingPeriod === "anual" ? "anual" : "mensual";
	validarClave(input.password);
	let localPart: string;
	try {
		localPart = validateLocalPart(input.localPart);
	} catch (error) {
		if (error instanceof MailboxRequestError) throw new RegistroError("DIRECCION_INVALIDA", 422, error.message);
		throw error;
	}
	if ((RESERVED_LOCAL_PARTS as readonly string[]).includes(localPart)) {
		throw new RegistroError("DIRECCION_INVALIDA", 422, `${localPart}@ está reservado. Elige otra dirección.`);
	}
	const email = `${localPart}@${hostname}`;
	const name = input.name.trim().slice(0, 120) || localPart;

	const [taken] = await db.select({ id: domains.id }).from(domains).where(eq(domains.hostname, hostname)).limit(1);
	if (taken) throw new RegistroError("DOMINIO_EN_USO", 409, `${hostname} ya tiene una cuenta en minube.biz. Si es tuyo, escríbenos y lo revisamos.`);

	const userId = newId("usr");
	const deshacer: Array<() => Promise<unknown>> = [];
	try {
		try {
			await db.insert(users).values({
				id: userId,
				email,
				resetEmail: input.resetEmail?.trim() || null,
				passwordHash: passwordHashFor(env, input.password),
				name,
				// Administra su dominio por membresía; el rol "admin" es solo el superadmin de la plataforma.
				role: "user",
				remoteContentMode: "ask",
			});
		} catch (error) {
			if (isUniqueConstraintError(error)) throw new RegistroError("DOMINIO_EN_USO", 409, `${email} ya tiene una cuenta.`);
			throw error;
		}
		deshacer.push(() => db.delete(users).where(eq(users.id, userId)));
		await syncSupabaseIdentity(env, userId, input.password);
		deshacer.push(async () => {
			const [row] = await db.select({ authUserId: users.authUserId }).from(users).where(eq(users.id, userId)).limit(1);
			if (row?.authUserId) await deleteSupabaseIdentity(env, row.authUserId);
		});

		let domain: typeof domains.$inferSelect;
		try {
			({ domain } = await addDomainForUser(env, userId, hostname, {
				skipDns: true, enableRouting: true, enableSending: true, receivingProvider: "none", sendingProvider: "none",
			}));
		} catch (error) {
			if (isUniqueConstraintError(error) || (error instanceof Error && /already registered/i.test(error.message))) {
				throw new RegistroError("DOMINIO_EN_USO", 409, `${hostname} ya tiene una cuenta en minube.biz.`);
			}
			throw error;
		}
		deshacer.push(() => db.delete(domains).where(eq(domains.id, domain.id)));

		await db.update(users).set({ homeDomainId: domain.id }).where(eq(users.id, userId));
		await addMembership(env, { id: newId("mem"), userId, domainId: domain.id, role: "admin", createdByUserId: userId });
		await db.insert(mailboxes).values({ id: newId("mbx"), userId, domainId: domain.id, localPart, displayName: name, type: "personal", useAllDomains: false });
		await ensureBookingUsername(env, userId, email);

		const now = Math.floor(Date.now() / 1000);
		const trialEndsAt = now + DIAS_DE_PRUEBA * 24 * 60 * 60;
		await db.insert(domainSubscriptions).values({ domainId: domain.id, plan, billingPeriod, status: "prueba", trialEndsAt, signupUserId: userId });

		const sendgrid = await provisionSendgridDomain(env, domain);
		await createAuditLog(env, {
			actorUserId: userId,
			domainId: domain.id,
			action: "domain.created",
			metadata: { hostname, via: "registro", plan, billingPeriod, company: input.company?.trim().slice(0, 120) || undefined },
		});
		return {
			userId,
			email,
			domain: { id: domain.id, hostname },
			plan,
			billingPeriod,
			trialEndsAt,
			dnsRecords: JSON.parse(sendgrid.dnsRecords) as DnsRecord[],
		};
	} catch (error) {
		for (const paso of deshacer.reverse()) await paso().catch((undoError) => console.error("No se pudo deshacer un paso del registro", undoError));
		throw error;
	}
}
