import bcrypt from "bcryptjs";

/**
 * Accounts that sign in only with passkeys still need a non-null column value:
 * SQLite cannot drop `NOT NULL` without rebuilding a heavily referenced table.
 * The sentinel can never be produced by hashPassword and every verification
 * path rejects it, so it behaves like a missing password.
 */
export const PASSWORDLESS_PASSWORD_HASH = "!passkey-only";

/**
 * Multidominio: la contraseña vive en Supabase Auth y aquí solo queda esta marca. Cuenta como
 * «tiene contraseña» (hasPasswordHash) pero verifyPassword la rechaza: se comprueba con
 * checkAccountPassword (src/lib/auth/identity.ts), que pregunta a Supabase.
 */
import { SUPABASE_PASSWORD_HASH } from "@/lib/auth/password-sentinel";
export { SUPABASE_PASSWORD_HASH };

export function hashPassword(password: string): string {
	return bcrypt.hashSync(password, 12);
}

export function hasPasswordHash(hash: string | null | undefined): hash is string {
	return !!hash && hash !== PASSWORDLESS_PASSWORD_HASH && (hash.startsWith("$2") || hash === SUPABASE_PASSWORD_HASH);
}

export function verifyPassword(password: string, hash: string | null | undefined): boolean {
	if (!hasPasswordHash(hash) || hash === SUPABASE_PASSWORD_HASH) return false;
	return bcrypt.compareSync(password, hash);
}
