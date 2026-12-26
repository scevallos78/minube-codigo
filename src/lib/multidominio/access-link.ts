import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, mailboxes, passwordResetTokens, users } from "@/db/schema";
import { trustedResetOrigin } from "@/lib/auth/password-reset-utils";
import { hashSessionToken } from "@/lib/auth/session";
import { getBranding } from "@/lib/branding/service";
import { sendSystemEmail } from "@/lib/email/system-mail";
import { newId } from "@/lib/ids";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { buildAccessEmail, buildAccessMessage, buildPasswordMessage, canIssueAccessLink, INVITE_DAYS, maskEmail, RESET_HOURS } from "./access-link-utils";
import type { DomainScope } from "./scope";

/** Lo que ve el admin tras crear una cuenta o pedir un enlace nuevo. */
export type AccessDelivery = {
	email: string;
	/** Mensaje listo para copiar; incluye el enlace. */
	message: string;
	/** Dirección (parcialmente oculta) a la que salió el correo; null si no se envió. */
	sentTo: string | null;
	/** Se pidió enviar el correo y no se pudo. */
	sendFailed: boolean;
};

type AccessUser = { id: string; name: string; email: string; lastSignInAt: Date | null };

/**
 * Genera un enlace de un solo uso para elegir contraseña, anula los anteriores y, si hay a dónde, lo
 * envía. Devuelve null sin APP_URL: un enlace así nunca se arma con la cabecera Host.
 */
export async function deliverAccess(
	env: CloudflareEnv,
	actorId: string,
	domainId: string,
	user: AccessUser,
	sendTo: string | null,
	requestUrl: string,
): Promise<AccessDelivery | null> {
	const origin = trustedResetOrigin(env, requestUrl);
	if (!origin) return null;
	const db = getDb(env);
	const firstTime = !user.lastSignInAt;
	const token = newId("prt");
	await db.update(passwordResetTokens).set({ usedAt: new Date() }).where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
	await db.insert(passwordResetTokens).values({
		id: newId(),
		userId: user.id,
		tokenHash: await hashSessionToken(token),
		expiresAt: new Date(Date.now() + (firstTime ? INVITE_DAYS * 24 : RESET_HOURS) * 60 * 60 * 1000),
	});

	const { appName } = await getBranding(env);
	const input = { name: user.name, email: user.email, link: `${origin}/activar?token=${encodeURIComponent(token)}`, loginUrl: `${origin}/login`, appName, firstTime };
	let sent = false;
	if (sendTo) {
		try {
			sent = await sendSystemEmail(env, { to: sendTo, ...buildAccessEmail(input) });
		} catch (error) {
			console.error("No se pudo enviar el acceso de una cuenta", error);
		}
	}
	await createAuditLog(env, { actorUserId: actorId, targetUserId: user.id, domainId, action: "account.access_link", metadata: { firstTime, sent } });
	return { email: user.email, message: buildAccessMessage(input), sentTo: sent && sendTo ? maskEmail(sendTo) : null, sendFailed: !!sendTo && !sent };
}

/** Cuenta creada con una contraseña que puso el admin: datos para pasárselos a la persona, sin la contraseña. */
export function describePasswordAccess(env: CloudflareEnv, user: { name: string; email: string }, requestUrl: string): AccessDelivery | null {
	const origin = trustedResetOrigin(env, requestUrl);
	if (!origin) return null;
	return { email: user.email, message: buildPasswordMessage({ ...user, loginUrl: `${origin}/login` }), sentTo: null, sendFailed: false };
}

/** Dominios a los que llega cada cuenta: por membresía o por tener un buzón propio (cuentas creadas sin membresía). */
async function listAccountDomains(env: CloudflareEnv, userIds: string[]): Promise<Map<string, string[]>> {
	const result = new Map<string, string[]>();
	if (userIds.length === 0) return result;
	const db = getDb(env);
	const [byMembership, byMailbox] = await Promise.all([
		db.select({ userId: domainMemberships.userId, domainId: domainMemberships.domainId }).from(domainMemberships).where(inArray(domainMemberships.userId, userIds)),
		db.select({ userId: mailboxes.userId, domainId: mailboxes.domainId }).from(mailboxes).where(inArray(mailboxes.userId, userIds)),
	]);
	for (const row of [...byMembership, ...byMailbox]) result.set(row.userId, [...new Set([...(result.get(row.userId) ?? []), row.domainId])]);
	return result;
}

/**
 * Cuentas del dominio con lo que la consola necesita para ofrecer «Enviar acceso»: sus miembros y también
 * los dueños de buzones que no son miembros (`role: null`), como las cuentas creadas fuera de la consola.
 */
export async function listAccountsWithAccess(env: CloudflareEnv, scope: DomainScope, domainId: string) {
	const db = getDb(env);
	const [members, owners] = await Promise.all([
		db.select({ userId: domainMemberships.userId, role: domainMemberships.role }).from(domainMemberships).where(eq(domainMemberships.domainId, domainId)),
		db.select({ userId: mailboxes.userId }).from(mailboxes).where(eq(mailboxes.domainId, domainId)),
	]);
	const roles = new Map(members.map((row) => [row.userId, row.role]));
	const userIds = [...new Set([...roles.keys(), ...owners.map((row) => row.userId)])];
	if (userIds.length === 0) return [];
	const [rows, accountDomains] = await Promise.all([
		db.select({
			userId: users.id, name: users.name, email: users.email, accountRole: users.role,
			homeDomainId: users.homeDomainId, lastSignInAt: users.lastSignInAt, resetEmail: users.resetEmail, disabled: users.disabled,
		}).from(users).where(inArray(users.id, userIds)).orderBy(users.email),
		listAccountDomains(env, userIds),
	]);
	const actor = { superadmin: scope.superadmin, adminOf: scope.superadmin ? [] : scope.adminOf };
	return rows.map((row) => {
		const allowed = !row.disabled && canIssueAccessLink(actor, domainId, { role: row.accountRole, homeDomainId: row.homeDomainId, domainIds: accountDomains.get(row.userId) ?? [] });
		return {
			userId: row.userId, name: row.name, email: row.email, role: roles.get(row.userId) ?? null,
			neverSignedIn: !row.lastSignInAt,
			canSendAccess: allowed,
			recoveryHint: allowed && row.resetEmail ? maskEmail(row.resetEmail) : null,
		};
	});
}

/** La cuenta, si el actor puede generarle un enlace desde este dominio; null en otro caso. */
export async function findAccessTarget(env: CloudflareEnv, scope: DomainScope, domainId: string, userId: string) {
	const db = getDb(env);
	const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
	if (!user || user.disabled || user.deletedAt) return null;
	const domainIds = (await listAccountDomains(env, [userId])).get(userId) ?? [];
	const actor = { superadmin: scope.superadmin, adminOf: scope.superadmin ? [] : scope.adminOf };
	return canIssueAccessLink(actor, domainId, { role: user.role, homeDomainId: user.homeDomainId, domainIds }) ? user : null;
}

/** Para la página /activar: de quién es el enlace, sin gastarlo. null si ya se usó o venció. */
export async function readAccessToken(env: CloudflareEnv, token: string): Promise<{ email: string; name: string; firstTime: boolean } | null> {
	if (!token || token.length > 200) return null;
	const [row] = await getDb(env)
		.select({ email: users.email, name: users.name, lastSignInAt: users.lastSignInAt })
		.from(passwordResetTokens)
		.innerJoin(users, eq(users.id, passwordResetTokens.userId))
		.where(and(eq(passwordResetTokens.tokenHash, await hashSessionToken(token)), gt(passwordResetTokens.expiresAt, new Date()), isNull(passwordResetTokens.usedAt), eq(users.disabled, false)))
		.limit(1);
	return row ? { email: row.email, name: row.name, firstTime: !row.lastSignInAt } : null;
}
