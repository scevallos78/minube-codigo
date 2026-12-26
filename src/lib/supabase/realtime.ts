/**
 * minube.biz: correo nuevo en vivo por Supabase Realtime (Broadcast). Reemplaza al RealtimeHub de
 * Cloudflare en Vercel: la app sigue llamando REALTIME.getByName(userId).fetch("/notify", { body }) y
 * aquí eso se convierte en un mensaje privado al tema `user:<userId>`, que solo ese usuario puede leer
 * (política realtime_tema_propio de la migración 0046).
 */
import { getSupabaseConfig } from "./config";

type Namespace = { getByName(userId: string): { fetch(url: string, init?: RequestInit): Promise<Response> } };

export function realtimeTopic(userId: string): string {
	return `user:${userId}`;
}

export async function broadcastToUser(env: unknown, userId: string, payload: unknown): Promise<void> {
	const config = getSupabaseConfig(env);
	if (!config) return;
	const response = await fetch(`${config.url}/realtime/v1/api/broadcast`, {
		method: "POST",
		headers: { apikey: config.serviceKey, Authorization: `Bearer ${config.serviceKey}`, "Content-Type": "application/json" },
		body: JSON.stringify({ messages: [{ topic: realtimeTopic(userId), event: "notify", payload, private: true }] }),
		signal: AbortSignal.timeout(5_000),
	});
	if (!response.ok) throw new Error(`Supabase Realtime respondió ${response.status}`);
}

/** El sustituto de env.REALTIME cuando Supabase está configurado. */
export function supabaseRealtimeNamespace(env: unknown): Namespace {
	return {
		getByName: (userId) => ({
			fetch: async (_url, init) => {
				const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
				if (body) await broadcastToUser(env, userId, body);
				return new Response(null, { status: 204 });
			},
		}),
	};
}

const base64url = (bytes: Uint8Array | string) =>
	Buffer.from(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).toString("base64url");

/**
 * JWT HS256 de Supabase (secreto del proyecto) para que el navegador se una a su canal privado. Corto
 * (1 h) y solo con lo que Realtime necesita: sub = auth_user_id, role = authenticated.
 */
export async function signRealtimeToken(secret: string, authUserId: string, now = Math.floor(Date.now() / 1000), ttlSeconds = 3600): Promise<string> {
	const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
	const claims = base64url(JSON.stringify({ sub: authUserId, role: "authenticated", aud: "authenticated", iat: now, exp: now + ttlSeconds }));
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${claims}`)));
	return `${header}.${claims}.${base64url(signature)}`;
}
