// minube.biz: aviso de correo nuevo por Supabase Realtime (Broadcast privado).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { bundle } from "./helpers/plugin-bundle.mjs";

const { signRealtimeToken, supabaseRealtimeNamespace, realtimeTopic } = await bundle("supabase-realtime", `
	export { signRealtimeToken, supabaseRealtimeNamespace, realtimeTopic } from "./src/lib/supabase/realtime.ts";
`);

test("el token es un JWT HS256 válido para el canal del usuario", async () => {
	const token = await signRealtimeToken("secreto-de-prueba-con-32-caracteres!!", "auth-123", 1_000, 3600);
	const [header, claims, signature] = token.split(".");
	const expected = createHmac("sha256", "secreto-de-prueba-con-32-caracteres!!").update(`${header}.${claims}`).digest("base64url");
	assert.equal(signature, expected);
	assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url").toString()), { sub: "auth-123", role: "authenticated", aud: "authenticated", iat: 1_000, exp: 4_600 });
});

test("REALTIME.getByName(id).fetch se convierte en un Broadcast privado a user:<id>", async () => {
	const calls = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: 202 }); };
	try {
		const env = { SUPABASE_URL: "http://sb.local", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
		const response = await supabaseRealtimeNamespace(env).getByName("usr_1").fetch("https://mailflare-realtime/notify", { method: "POST", body: JSON.stringify({ type: "new_message", subject: "Hola" }) });
		assert.equal(response.status, 204);
		assert.equal(calls[0].url, "http://sb.local/realtime/v1/api/broadcast");
		assert.equal(calls[0].init.headers.Authorization, "Bearer service");
		assert.deepEqual(JSON.parse(calls[0].init.body), { messages: [{ topic: realtimeTopic("usr_1"), event: "notify", payload: { type: "new_message", subject: "Hola" }, private: true }] });
	} finally {
		globalThis.fetch = realFetch;
	}
});
