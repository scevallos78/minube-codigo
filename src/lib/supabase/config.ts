/**
 * Configuración de Supabase para el servidor. Se lee de process.env (Node y Vercel) y, si no está,
 * del objeto env de la plataforma. Las claves de servicio nunca salen del servidor.
 */
export type SupabaseConfig = {
	/** https://<ref>.supabase.co o http://127.0.0.1:54321 en local */
	url: string;
	/** Clave pública (anon o publishable): la usa el navegador y el login por contraseña. */
	anonKey: string;
	/** Clave de servicio (service_role o secret): solo en el servidor, omite RLS. */
	serviceKey: string;
};

function read(name: string, env?: Record<string, unknown>): string | undefined {
	const fromEnv = env?.[name];
	if (typeof fromEnv === "string" && fromEnv.trim()) return fromEnv.trim();
	const fromProcess = typeof process !== "undefined" ? process.env?.[name] : undefined;
	return fromProcess?.trim() || undefined;
}

export function getSupabaseConfig(env?: unknown): SupabaseConfig | null {
	const source = (env ?? undefined) as Record<string, unknown> | undefined;
	const url = read("SUPABASE_URL", source) ?? read("NEXT_PUBLIC_SUPABASE_URL", source);
	const anonKey = read("SUPABASE_ANON_KEY", source) ?? read("SUPABASE_PUBLISHABLE_KEY", source) ?? read("NEXT_PUBLIC_SUPABASE_ANON_KEY", source);
	const serviceKey = read("SUPABASE_SERVICE_ROLE_KEY", source) ?? read("SUPABASE_SECRET_KEY", source);
	if (!url || !anonKey || !serviceKey) return null;
	return { url: url.replace(/\/+$/, ""), anonKey, serviceKey };
}

export function isSupabaseAuthEnabled(env?: unknown): boolean {
	return getSupabaseConfig(env) !== null;
}
