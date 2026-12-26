import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { canAdminDomain, getDomainScope, type DomainScope } from "./scope";
import { MailboxRequestError } from "./mailboxes";

type Ctx = { env: CloudflareEnv; user: NonNullable<Awaited<ReturnType<typeof requireSessionUser>>["user"]>; scope: DomainScope };

/**
 * Punto único de entrada de las rutas multidominio: sesión, origen en escrituras y alcance.
 * La prueba tests/multidominio-route-scope.test.mjs exige que las rutas de administración de
 * dominio lo usen (requireDomainScope).
 */
export async function requireDomainScope(request: Request): Promise<{ ctx: Ctx; error: null } | { ctx: null; error: NextResponse }> {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return { ctx: null, error };
	if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) {
		return { ctx: null, error: NextResponse.json({ error: "Origen no válido" }, { status: 403 }) };
	}
	const scope = await getDomainScope(env, user!);
	return { ctx: { env, user: user!, scope }, error: null };
}

/** 404 y no 403: un admin de otro dominio no debe saber si el dominio existe. */
export function domainNotFound() {
	return NextResponse.json({ error: "Dominio no encontrado", code: "DOMINIO_NO_ENCONTRADO" }, { status: 404 });
}

export function forbidden(message = "Solo el superadmin puede hacer esto") {
	return NextResponse.json({ error: message, code: "SOLO_SUPERADMIN" }, { status: 403 });
}

export function requireAdminOf(ctx: Ctx, domainId: string) {
	return canAdminDomain(ctx.scope, domainId) ? null : domainNotFound();
}

export function mailboxErrorResponse(error: unknown) {
	if (error instanceof MailboxRequestError) {
		return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
	}
	throw error;
}
