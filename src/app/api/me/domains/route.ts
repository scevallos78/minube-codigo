import { NextResponse } from "next/server";
import { canManageDomains, isPrimaryAdmin } from "@/lib/auth/admin";
import { listPendingDeletions } from "@/lib/domains/deletion";
import { getStoredPrimaryDomainId } from "@/lib/domains/primary";
import { orderByPrimary } from "@/lib/domains/primary-utils";
import { listScopedDomains } from "@/lib/multidominio/scope";
import { requireDomainScope } from "@/lib/multidominio/route";

/** Dominios y rol de la cuenta, para el selector de dominio (S41). */
export async function GET(request: Request) {
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const rows = await listScopedDomains(ctx.env, ctx.scope);
	const [pending, storedPrimaryId] = await Promise.all([listPendingDeletions(ctx.env), getStoredPrimaryDomainId(ctx.env)]);
	const primaryId = orderByPrimary(rows.map((row) => row.domain), storedPrimaryId, isPrimaryAdmin(ctx.user)).find((domain) => domain.isPrimary)?.id;
	return NextResponse.json({
		superadmin: ctx.scope.superadmin,
		canManageDomains: canManageDomains(ctx.user),
		canSetPrimary: isPrimaryAdmin(ctx.user),
		domains: rows.map(({ domain, role }) => ({
			id: domain.id, hostname: domain.hostname, status: domain.status, role,
			isPrimary: domain.id === primaryId,
			pendingDeletion: role === "usuario" ? null : pending.get(domain.id) ?? null,
		})),
	}, { headers: { "Cache-Control": "no-store" } });
}
