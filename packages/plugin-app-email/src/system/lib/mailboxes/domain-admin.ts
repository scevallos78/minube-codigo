import { and, eq } from "drizzle-orm";
import type { getDb } from "@mailflare/plugin-sdk/host/db";
import { domainMemberships } from "@mailflare/plugin-sdk/host/db/schema";

/**
 * minube.biz: ¿administra esta cuenta el dominio? El superadmin (users.role = admin)
 * administra todos; un admin de dominio tiene users.role = user y una membresía
 * con rol admin en ese dominio. Es la misma regla que canAdminDomain del núcleo
 * (src/lib/multidominio/scope.ts), repetida aquí para no ampliar el SDK (B-04).
 */
export async function administersDomain(
	db: ReturnType<typeof getDb>,
	user: { id: string; role: string },
	domainId: string | null | undefined,
): Promise<boolean> {
	if (!domainId) return false;
	if (user.role === "admin") return true;
	const [row] = await db
		.select({ id: domainMemberships.id })
		.from(domainMemberships)
		.where(and(eq(domainMemberships.userId, user.id), eq(domainMemberships.domainId, domainId), eq(domainMemberships.role, "admin")))
		.limit(1);
	return !!row;
}
