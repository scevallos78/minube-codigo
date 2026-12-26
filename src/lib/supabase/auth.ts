import { getSupabaseConfig, type SupabaseConfig } from "./config";

/**
 * Cliente mínimo de Supabase Auth (GoTrue) por REST, sin dependencias, para que funcione igual en
 * Node, Vercel y pruebas. Supabase guarda la identidad (correo, contraseña, recuperación); Mailflare
 * sigue guardando la autorización (roles, membresías, sesiones, claves de app).
 */
export class SupabaseAuthUnavailableError extends Error {
	constructor(message = "Supabase Auth no responde") {
		super(message);
		this.name = "SupabaseAuthUnavailableError";
	}
}

type AuthUser = { id: string; email?: string };

async function call(config: SupabaseConfig, path: string, init: RequestInit & { service?: boolean; bearer?: string }): Promise<Response> {
	const key = init.service ? config.serviceKey : config.anonKey;
	const headers = new Headers(init.headers);
	headers.set("apikey", key);
	headers.set("Authorization", `Bearer ${init.bearer ?? key}`);
	if (init.body) headers.set("Content-Type", "application/json");
	try {
		return await fetch(`${config.url}/auth/v1${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(10_000) });
	} catch (error) {
		throw new SupabaseAuthUnavailableError(error instanceof Error ? error.message : String(error));
	}
}

function requireConfig(env?: unknown): SupabaseConfig {
	const config = getSupabaseConfig(env);
	if (!config) throw new SupabaseAuthUnavailableError("Faltan SUPABASE_URL, SUPABASE_ANON_KEY o SUPABASE_SERVICE_ROLE_KEY");
	return config;
}

/** Comprueba correo y contraseña en Supabase Auth. Devuelve el id de Supabase o null si no coinciden. */
export async function verifySupabasePassword(env: unknown, email: string, password: string): Promise<string | null> {
	const config = requireConfig(env);
	const response = await call(config, "/token?grant_type=password", {
		method: "POST",
		body: JSON.stringify({ email, password }),
	});
	if (response.status === 400 || response.status === 401 || response.status === 422) return null;
	if (!response.ok) throw new SupabaseAuthUnavailableError(`Supabase Auth respondió ${response.status}`);
	const body = await response.json() as { user?: AuthUser };
	return body.user?.id ?? null;
}

async function findAuthUserByEmail(config: SupabaseConfig, email: string): Promise<AuthUser | null> {
	// La API de administración no filtra por correo: se recorre por páginas (las instalaciones tienen pocos miles).
	for (let page = 1; page <= 50; page += 1) {
		const response = await call(config, `/admin/users?page=${page}&per_page=200`, { method: "GET", service: true });
		if (!response.ok) throw new SupabaseAuthUnavailableError(`Supabase Auth respondió ${response.status}`);
		const body = await response.json() as { users?: AuthUser[] };
		const users = body.users ?? [];
		const match = users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
		if (match) return match;
		if (users.length < 200) return null;
	}
	return null;
}

/**
 * Crea o actualiza la identidad en Supabase Auth con esa contraseña (correo ya confirmado: lo crea un
 * admin). Devuelve el id de Supabase para guardarlo en users.auth_user_id.
 */
export async function upsertSupabaseIdentity(
	env: unknown,
	input: { authUserId?: string | null; email: string; password?: string; mailflareUserId: string },
): Promise<string> {
	const config = requireConfig(env);
	const attributes: Record<string, unknown> = {
		email: input.email,
		email_confirm: true,
		app_metadata: { mailflare_user_id: input.mailflareUserId },
	};
	if (input.password) attributes.password = input.password;

	let authUserId = input.authUserId ?? null;
	if (!authUserId) {
		const created = await call(config, "/admin/users", { method: "POST", service: true, body: JSON.stringify(attributes) });
		if (created.ok) return ((await created.json()) as AuthUser).id;
		// Ya existe una identidad con ese correo (alta previa a medias): se reutiliza.
		if (created.status !== 422 && created.status !== 409 && created.status !== 400) {
			throw new SupabaseAuthUnavailableError(`Supabase Auth respondió ${created.status} al crear la cuenta`);
		}
		const existing = await findAuthUserByEmail(config, input.email);
		if (!existing) throw new SupabaseAuthUnavailableError(`Supabase Auth rechazó la cuenta ${input.email}: ${await created.text()}`);
		authUserId = existing.id;
	}
	const updated = await call(config, `/admin/users/${encodeURIComponent(authUserId)}`, { method: "PUT", service: true, body: JSON.stringify(attributes) });
	if (!updated.ok) throw new SupabaseAuthUnavailableError(`Supabase Auth respondió ${updated.status} al actualizar la cuenta`);
	return authUserId;
}

export async function deleteSupabaseIdentity(env: unknown, authUserId: string): Promise<void> {
	const config = requireConfig(env);
	const response = await call(config, `/admin/users/${encodeURIComponent(authUserId)}`, { method: "DELETE", service: true });
	if (!response.ok && response.status !== 404) throw new SupabaseAuthUnavailableError(`Supabase Auth respondió ${response.status} al borrar la cuenta`);
}

/** Un JWT de Supabase tiene tres partes separadas por punto; las claves de Mailflare no. */
export function looksLikeJwt(token: string): boolean {
	return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

/**
 * Valida un JWT de sesión de Supabase (app móvil Capacitor) preguntando a Supabase Auth, que también
 * rechaza sesiones cerradas. Devuelve el id de Supabase o null.
 */
export async function getSupabaseUserIdFromJwt(env: unknown, token: string): Promise<string | null> {
	const config = getSupabaseConfig(env);
	if (!config || !looksLikeJwt(token)) return null;
	const response = await call(config, "/user", { method: "GET", bearer: token });
	if (!response.ok) return null;
	const body = await response.json() as AuthUser;
	return body.id ?? null;
}
