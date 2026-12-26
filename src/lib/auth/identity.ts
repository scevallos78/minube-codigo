import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { isSupabaseAuthEnabled } from "@/lib/supabase/config";
import { upsertSupabaseIdentity, verifySupabasePassword } from "@/lib/supabase/auth";
import * as passwords from "@/lib/auth/password";
import { SUPABASE_PASSWORD_HASH } from "@/lib/auth/password-sentinel";

/**
 * Se llama en cada sitio donde Mailflare fija una contraseña (alta inicial, cuentas, cambio y
 * recuperación): la contraseña vive en Supabase Auth y la cuenta queda enlazada por auth_user_id.
 * Sin Supabase configurado no hace nada (pruebas sin red).
 */
export async function syncSupabaseIdentity(env: CloudflareEnv, userId: string, password?: string): Promise<void> {
	if (!isSupabaseAuthEnabled(env)) return;
	const db = getDb(env);
	const [user] = await db.select({ id: users.id, email: users.email, authUserId: users.authUserId }).from(users).where(eq(users.id, userId)).limit(1);
	if (!user) return;
	const authUserId = await upsertSupabaseIdentity(env, { authUserId: user.authUserId, email: user.email, password, mailflareUserId: user.id });
	if (authUserId !== user.authUserId) await db.update(users).set({ authUserId }).where(eq(users.id, user.id));
}

/** Valor de users.password_hash al fijar una contraseña: la marca de Supabase o, sin Supabase, bcrypt. */
export function passwordHashFor(env: CloudflareEnv, password: string): string {
	return isSupabaseAuthEnabled(env) ? SUPABASE_PASSWORD_HASH : passwords.hashPassword(password);
}

/**
 * Comprueba la contraseña de una cuenta. Con Supabase pregunta a Supabase Auth y exige que la
 * identidad sea la enlazada a esta cuenta; sin Supabase usa el bcrypt de Mailflare.
 * Lanza SupabaseAuthUnavailableError si Supabase no responde (la ruta responde 503, no 401).
 */
export async function checkAccountPassword(
	env: CloudflareEnv,
	user: { id?: string; email?: string; passwordHash: string | null; authUserId?: string | null } | null | undefined,
	password: string,
): Promise<boolean> {
	if (!user) return false;
	if (user.passwordHash !== SUPABASE_PASSWORD_HASH) return passwords.verifyPassword(password, user.passwordHash);
	if (!isSupabaseAuthEnabled(env)) return false;
	let { email, authUserId } = user;
	if ((!email || authUserId === undefined) && user.id) {
		const [row] = await getDb(env).select({ email: users.email, authUserId: users.authUserId }).from(users).where(eq(users.id, user.id)).limit(1);
		email = row?.email; authUserId = row?.authUserId;
	}
	if (!email || !authUserId) return false;
	const verified = await verifySupabasePassword(env, email, password);
	return !!verified && verified === authUserId;
}
