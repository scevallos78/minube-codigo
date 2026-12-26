import { cookies } from "next/headers";
import { SESSION_COOKIE, getUserFromSession } from "@/lib/auth/session";
import { hasValidSessionMutationOrigin } from "./origin";
import { UnauthorizedError } from "./unauthorized";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getSupabaseUserIdFromJwt, looksLikeJwt } from "@/lib/supabase/auth";

/** App móvil (Capacitor): sesión de Supabase Auth enviada como Bearer. */
async function getUserFromSupabaseJwt(env: CloudflareEnv, token: string) {
	const authUserId = await getSupabaseUserIdFromJwt(env, token);
	if (!authUserId) return null;
	const db = getDb({ DB: env.DB_PRIMARY ?? env.DB });
	const [user] = await db.select().from(users).where(eq(users.authUserId, authUserId)).limit(1);
	return user ?? null;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function getBearerToken(request?: Request): string | undefined {
	const authorization = request?.headers.get("Authorization");
	if (!authorization?.startsWith("Bearer ")) return undefined;
	const token = authorization.slice(7).trim();
	return token || undefined;
}

export async function getCurrentUser(env: CloudflareEnv, request?: Request) {
	const bearerToken = getBearerToken(request);
	if (bearerToken) {
		const user = looksLikeJwt(bearerToken)
			? await getUserFromSupabaseJwt(env, bearerToken)
			: await getUserFromSession(env, bearerToken);
		return user?.disabled || user?.deletedAt ? null : user;
	}

	// Every handler that authenticates by cookie resolves the user here, so this is the one place that
	// stops a cross-site or same-site-sibling page from riding the cookie on a state-changing request.
	// Bearer tokens (handled above) are not sent automatically by browsers and are exempt.
	if (request && MUTATING_METHODS.has(request.method.toUpperCase()) && !hasValidSessionMutationOrigin(request)) return null;

	const jar = await cookies();
	const token = jar.get(SESSION_COOKIE)?.value;
	const user = await getUserFromSession(env, token);
	return user?.disabled || user?.deletedAt ? null : user;
}

export async function requireUser(env: CloudflareEnv, request?: Request) {
	const user = await getCurrentUser(env, request);
	if (!user) throw new UnauthorizedError();
	return user;
}
