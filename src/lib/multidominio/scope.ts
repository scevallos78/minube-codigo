import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, domains } from "@/db/schema";

/**
 * Alcance de dominio de una cuenta: la barrera principal del aislamiento entre dominios
 * (architecture.md §5). Toda ruta que lee o cambia datos de un dominio pasa por aquí.
 *
 * - Superadmin (users.role = 'admin'): todos los dominios.
 * - Admin de dominio: membresía con rol 'admin' en ese dominio.
 * - Usuario: membresía con rol 'usuario' (usa el dominio, no lo administra).
 */
export type DomainScope =
	| { userId: string; superadmin: true }
	| { userId: string; superadmin: false; memberOf: string[]; adminOf: string[] };

export type ScopeUser = { id: string; role: string };

export function isSuperadmin(user: { role: string }): boolean {
	return user.role === "admin";
}

export async function getDomainScope(env: CloudflareEnv, user: ScopeUser): Promise<DomainScope> {
	if (isSuperadmin(user)) return { userId: user.id, superadmin: true };
	const db = getDb(env);
	const rows = await db
		.select({ domainId: domainMemberships.domainId, role: domainMemberships.role })
		.from(domainMemberships)
		.where(eq(domainMemberships.userId, user.id));
	return {
		userId: user.id,
		superadmin: false,
		memberOf: rows.map((row) => row.domainId),
		adminOf: rows.filter((row) => row.role === "admin").map((row) => row.domainId),
	};
}

export function canAdminDomain(scope: DomainScope, domainId: string): boolean {
	return scope.superadmin || scope.adminOf.includes(domainId);
}

export function canUseDomain(scope: DomainScope, domainId: string): boolean {
	return scope.superadmin || scope.memberOf.includes(domainId);
}

/** ¿Administra al menos un dominio? (para mostrar la consola) */
export function administersAnyDomain(scope: DomainScope): boolean {
	return scope.superadmin || scope.adminOf.length > 0;
}

/** Dominios que la cuenta puede ver, con su rol en cada uno. */
export async function listScopedDomains(env: CloudflareEnv, scope: DomainScope, options: { adminOnly?: boolean } = {}) {
	const db = getDb(env);
	if (scope.superadmin) {
		const rows = await db.select().from(domains).orderBy(domains.hostname);
		return rows.map((domain) => ({ domain, role: "superadmin" as const }));
	}
	const ids = options.adminOnly ? scope.adminOf : scope.memberOf;
	if (ids.length === 0) return [];
	const rows = await db.select().from(domains).where(inArray(domains.id, ids)).orderBy(domains.hostname);
	return rows.map((domain) => ({ domain, role: scope.adminOf.includes(domain.id) ? ("admin" as const) : ("usuario" as const) }));
}

/**
 * El dominio si la cuenta lo administra; null en otro caso. Las rutas responden 404 (no 403)
 * para no revelar que existe un dominio ajeno.
 */
export async function getAdministeredDomain(env: CloudflareEnv, user: ScopeUser, domainId: string) {
	const scope = await getDomainScope(env, user);
	if (!canAdminDomain(scope, domainId)) return null;
	const db = getDb(env);
	const [domain] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
	return domain ?? null;
}

export async function addMembership(
	env: CloudflareEnv,
	input: { userId: string; domainId: string; role: "admin" | "usuario"; createdByUserId?: string | null; id: string },
) {
	const db = getDb(env);
	await db
		.insert(domainMemberships)
		.values({ id: input.id, userId: input.userId, domainId: input.domainId, role: input.role, createdByUserId: input.createdByUserId ?? null })
		.onConflictDoUpdate({ target: [domainMemberships.userId, domainMemberships.domainId], set: { role: input.role } });
}

export async function removeMembershipRole(env: CloudflareEnv, userId: string, domainId: string, role: "admin" | "usuario") {
	const db = getDb(env);
	if (role === "admin") {
		// Quitar el rol de admin deja a la persona como usuaria del dominio (sigue teniendo su buzón).
		await db.update(domainMemberships).set({ role: "usuario" }).where(and(eq(domainMemberships.userId, userId), eq(domainMemberships.domainId, domainId)));
		return;
	}
	await db.delete(domainMemberships).where(and(eq(domainMemberships.userId, userId), eq(domainMemberships.domainId, domainId)));
}
