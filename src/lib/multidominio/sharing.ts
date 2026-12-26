import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, mailboxes, users } from "@/db/schema";
import { canAdminDomain, getDomainScope, type ScopeUser } from "./scope";

/**
 * Buzones compartidos por dominio (F08). Quien administra el dominio del buzón
 * (superadmin o admin de ese dominio) decide quién lo ve, y solo puede darlo a
 * personas de ese mismo dominio (F08-N1). Un buzón de otro dominio responde
 * como inexistente para no revelarlo.
 */
export async function getSharedMailboxInScope(env: CloudflareEnv, user: ScopeUser, mailboxId: string) {
	const db = getDb(env);
	const [mailbox] = await db
		.select({ id: mailboxes.id, domainId: mailboxes.domainId })
		.from(mailboxes)
		.where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, "shared")))
		.limit(1);
	if (!mailbox?.domainId) return null;
	const scope = await getDomainScope(env, user);
	if (!canAdminDomain(scope, mailbox.domainId)) return null;
	return { id: mailbox.id, domainId: mailbox.domainId };
}

/** Cuentas activas de un dominio: las únicas con las que se puede compartir un buzón suyo. */
export async function listDomainAccounts(env: CloudflareEnv, domainId: string) {
	const db = getDb(env);
	return db
		.selectDistinct({ id: users.id, email: users.email, name: users.name, role: users.role })
		.from(domainMemberships)
		.innerJoin(users, eq(users.id, domainMemberships.userId))
		.where(and(eq(domainMemberships.domainId, domainId), eq(users.disabled, false), isNull(users.deletedAt)))
		.orderBy(users.email);
}

export async function findDomainAccount(env: CloudflareEnv, domainId: string, userId: string) {
	const db = getDb(env);
	const [row] = await db
		.select({ id: users.id })
		.from(domainMemberships)
		.innerJoin(users, eq(users.id, domainMemberships.userId))
		.where(and(eq(domainMemberships.domainId, domainId), eq(domainMemberships.userId, userId), eq(users.disabled, false), isNull(users.deletedAt)))
		.limit(1);
	return row ?? null;
}
