// minube.biz: SendGrid deja válida una sola autenticación por dominio; no hay que pisar la del cliente.
import assert from "node:assert/strict";
import test from "node:test";
import { bundle } from "./helpers/plugin-bundle.mjs";

const { hasOtherValidAuth } = await bundle("sendgrid-auth-unica", `
	export { hasOtherValidAuth } from "./src/lib/multidominio/sendgrid.ts";
`);

const env = { SENDGRID_API_KEY: "SG.prueba" };

async function withList(list, run) {
	const original = globalThis.fetch;
	const calls = [];
	globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(JSON.stringify(list), { status: 200 }); };
	try { return await run(calls); } finally { globalThis.fetch = original; }
}

test("otra autenticación válida del mismo dominio cuenta; la nuestra o la de otro dominio no", async () => {
	await withList([{ id: 1, domain: "cartelera.digital", valid: true }, { id: 2, domain: "cartelera.digital", valid: false }], async (calls) => {
		assert.equal(await hasOtherValidAuth(env, "cartelera.digital", 2), true);
		assert.match(calls[0], /whitelabel\/domains\?domain=cartelera\.digital/);
	});
	await withList([{ id: 2, domain: "cartelera.digital", valid: true }], async () => {
		assert.equal(await hasOtherValidAuth(env, "cartelera.digital", 2), false);
	});
	await withList([{ id: 1, domain: "otro.com", valid: true }], async () => {
		assert.equal(await hasOtherValidAuth(env, "cartelera.digital", 2), false);
	});
});
