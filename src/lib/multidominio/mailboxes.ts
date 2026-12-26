import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, domains, mailboxes, users } from "@/db/schema";
import { isUniqueConstraintError } from "@/lib/database-errors";
import { newId } from "@/lib/ids";
import { passwordHashFor, syncSupabaseIdentity } from "@/lib/auth/identity";
import { PASSWORDLESS_PASSWORD_HASH } from "@/lib/auth/password";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { ensureBookingUsername } from "@/lib/booking/username";
import { deleteSupabaseIdentity } from "@/lib/supabase/auth";
import { addMembership } from "./scope";
import { RESERVED_LOCAL_PARTS } from "./sendgrid";

export class MailboxRequestError extends Error {
	constructor(public code: "DIRECCION_EN_USO" | "DIRECCION_RESERVADA" | "DIRECCION_INVALIDA" | "DOMINIO_NO_ENCONTRADO" | "CUENTA_REQUERIDA" | "RECUPERACION_IGUAL" | "PERSONA_FUERA_DEL_DOMINIO", public status: number, message: string) {
		super(message);
	}
}

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

export function validateLocalPart(raw: string): string {
	const localPart = raw.trim().toLowerCase();
	if (!LOCAL_PART.test(localPart) || localPart.includes("..")) {
		throw new MailboxRequestError("DIRECCION_INVALIDA", 422, "Usa letras, números, punto, guion o guion bajo (hasta 64).");
	}
	if ((RESERVED_LOCAL_PARTS as readonly string[]).includes(localPart)) {
		throw new MailboxRequestError("DIRECCION_RESERVADA", 422, `${localPart}@ está reservado: SendGrid no entrega esa dirección.`);
	}
	return localPart;
}

export type CreateDomainMailboxInput = {
	domainId: string;
	localPart: string;
	type: "personal" | "shared";
	displayName?: string;
	/** Para un buzón personal: la cuenta nueva de la persona (correo = el del buzón). */
	account?: { name: string; /** Sin contraseña la persona la elige con un enlace (access-link.ts). */ password?: string; role?: "admin" | "usuario"; /** Dirección de recuperación, fuera de este buzón (B-07). */ resetEmail?: string };
	/** O una cuenta que ya es miembro del dominio. */
	ownerUserId?: string;
};

/**
 * Crea un buzón en un dominio que el actor administra (la ruta ya comprobó el alcance).
 * La base garantiza que la dirección no exista como buzón ni alias (mail_addresses).
 */
export async function createDomainMailbox(env: CloudflareEnv, actor: { id: string }, input: CreateDomainMailboxInput) {
	const db = getDb(env);
	const [domain] = await db.select().from(domains).where(eq(domains.id, input.domainId)).limit(1);
	if (!domain) throw new MailboxRequestError("DOMINIO_NO_ENCONTRADO", 404, "Dominio no encontrado");
	const localPart = validateLocalPart(input.localPart);
	const address = `${localPart}@${domain.hostname}`;
	let displayName = input.displayName?.trim() || input.account?.name?.trim() || localPart;

	let ownerUserId = actor.id;
	let createdUserId: string | null = null;
	if (input.type === "personal") {
		if (input.account) {
			const resetEmail = input.account.resetEmail?.trim().toLowerCase() || null;
			// El enlace de «Olvidé mi contraseña» no puede ir al mismo buzón que la persona no logra abrir.
			if (resetEmail === address.toLowerCase()) {
				throw new MailboxRequestError("RECUPERACION_IGUAL", 422, "El correo de recuperación tiene que ser otra dirección, fuera de este buzón");
			}
			createdUserId = newId("usr");
			try {
				await db.insert(users).values({
					id: createdUserId,
					email: address,
					passwordHash: input.account.password ? passwordHashFor(env, input.account.password) : PASSWORDLESS_PASSWORD_HASH,
					name: input.account.name.trim() || localPart,
					role: "user",
					createdByUserId: actor.id,
					remoteContentMode: "ask",
					homeDomainId: domain.id,
					resetEmail,
				});
			} catch (error) {
				if (isUniqueConstraintError(error)) throw new MailboxRequestError("DIRECCION_EN_USO", 409, `${address} ya tiene una cuenta`);
				throw error;
			}
			ownerUserId = createdUserId;
		} else if (input.ownerUserId) {
			// Aislamiento: solo se le da buzón a alguien que ya es miembro de ESTE dominio.
			const [member] = await db
				.select({ userId: domainMemberships.userId, name: users.name })
				.from(domainMemberships)
				.innerJoin(users, eq(users.id, domainMemberships.userId))
				.where(and(eq(domainMemberships.domainId, domain.id), eq(domainMemberships.userId, input.ownerUserId)))
				.limit(1);
			if (!member) throw new MailboxRequestError("PERSONA_FUERA_DEL_DOMINIO", 404, "Esa persona no es miembro de este dominio");
			ownerUserId = member.userId;
			if (!input.displayName?.trim() && member.name?.trim()) displayName = member.name.trim();
		} else {
			throw new MailboxRequestError("CUENTA_REQUERIDA", 422, "Un buzón personal necesita una cuenta");
		}
	}

	const id = newId("mbx");
	try {
		await db.insert(mailboxes).values({ id, userId: ownerUserId, domainId: domain.id, localPart, displayName, type: input.type, useAllDomains: false });
	} catch (error) {
		if (createdUserId) await db.delete(users).where(eq(users.id, createdUserId)).catch(() => undefined);
		if (isUniqueConstraintError(error)) throw new MailboxRequestError("DIRECCION_EN_USO", 409, `${address} ya existe como buzón o alias`);
		throw error;
	}

	if (createdUserId) {
		try {
			await syncSupabaseIdentity(env, createdUserId, input.account!.password);
			await addMembership(env, { id: newId("mem"), userId: createdUserId, domainId: domain.id, role: input.account!.role ?? "usuario", createdByUserId: actor.id });
			await ensureBookingUsername(env, createdUserId, address);
		} catch (error) {
			// Sin identidad o sin membresía la cuenta quedaría inservible: se deshace todo.
			const [row] = await db.select({ authUserId: users.authUserId }).from(users).where(eq(users.id, createdUserId)).limit(1);
			await db.delete(mailboxes).where(eq(mailboxes.id, id)).catch(() => undefined);
			await db.delete(users).where(eq(users.id, createdUserId)).catch(() => undefined);
			if (row?.authUserId) await deleteSupabaseIdentity(env, row.authUserId).catch(() => undefined);
			throw error;
		}
	}

	await createAuditLog(env, {
		actorUserId: actor.id,
		targetUserId: createdUserId ?? (input.type === "personal" && ownerUserId !== actor.id ? ownerUserId : undefined),
		mailboxId: id,
		domainId: domain.id,
		action: "mailbox.created",
		metadata: { address, type: input.type },
	});
	return { id, address, type: input.type, ownerUserId, createdUserId };
}

/** Buzones de un dominio con su dueño (para la tabla de la consola). */
export async function listDomainMailboxes(env: CloudflareEnv, domainId: string) {
	const db = getDb(env);
	const rows = await db
		.select({
			id: mailboxes.id,
			localPart: mailboxes.localPart,
			displayName: mailboxes.displayName,
			type: mailboxes.type,
			createdAt: mailboxes.createdAt,
			ownerId: users.id,
			ownerName: users.name,
			ownerEmail: users.email,
			ownerDisabled: users.disabled,
		})
		.from(mailboxes)
		.innerJoin(users, eq(users.id, mailboxes.userId))
		.where(eq(mailboxes.domainId, domainId))
		.orderBy(mailboxes.localPart);
	return rows;
}

export async function findMailboxInDomain(env: CloudflareEnv, domainId: string, mailboxId: string) {
	const db = getDb(env);
	const [row] = await db.select().from(mailboxes).where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.domainId, domainId))).limit(1);
	return row ?? null;
}
