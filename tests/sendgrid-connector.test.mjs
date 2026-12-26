// minube.biz: conector de envío SendGrid y Event Webhook firmado.
import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import { bundle } from "./helpers/plugin-bundle.mjs";

const { connector, sendgridPayload, sendWithSendgrid, SendgridSendError, processSendgridEvents, mapSendgridEvents } = await bundle("sendgrid", `
	export { default as connector } from "./packages/plugin-email-sendgrid/src/mail.ts";
	export { sendgridPayload, sendWithSendgrid, SendgridSendError } from "./packages/plugin-email-sendgrid/src/send.ts";
	export { processSendgridEvents } from "./packages/plugin-email-sendgrid/src/events.ts";
	export { mapSendgridEvents } from "./src/lib/deliverability/suppression-utils.ts";
`);

const message = {
	from: "Ventas <ventas@cartelera.digital>",
	to: ["Cliente <cliente@example.com>"],
	cc: ["otro@example.com"],
	subject: "Pedido 1042",
	text: "Hola",
	html: "<p>Hola</p>",
	headers: { "Reply-To": "soporte@cartelera.digital", "In-Reply-To": "<a@b>", "Message-ID": "<fijo@cartelera.digital>", Subject: "x" },
	attachments: [{ filename: "a.txt", type: "text/plain", content: new TextEncoder().encode("hola").buffer, disposition: "attachment" }],
};

test("el payload sigue la Mail Send API v3", () => {
	const body = sendgridPayload(message, "<fijo@cartelera.digital>");
	assert.deepEqual(body.from, { email: "ventas@cartelera.digital", name: "Ventas" });
	assert.deepEqual(body.personalizations[0].to, [{ email: "cliente@example.com", name: "Cliente" }]);
	assert.deepEqual(body.personalizations[0].cc, [{ email: "otro@example.com" }]);
	assert.deepEqual(body.reply_to, { email: "soporte@cartelera.digital" });
	assert.deepEqual(body.content.map((c) => c.type), ["text/plain", "text/html"]);
	assert.equal(body.headers["Message-ID"], "<fijo@cartelera.digital>");
	assert.equal(body.headers["In-Reply-To"], "<a@b>");
	assert.equal("Subject" in body.headers, false, "los encabezados reservados no van en headers");
	assert.equal(body.custom_args.minube_from, "ventas@cartelera.digital");
	assert.equal(body.attachments[0].content, "aG9sYQ==");
});

function fakeFetch(statuses) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		calls.push({ url, init });
		const status = statuses.shift();
		return new Response(status === 202 ? null : JSON.stringify({ errors: [{ message: `falló ${status}` }] }), { status, headers: status === 429 ? { "retry-after": "1" } : {} });
	};
	return calls;
}

test("envía con la clave y devuelve el Message-ID propio", async () => {
	const calls = fakeFetch([202]);
	const result = await sendWithSendgrid({ apiKey: "SG.prueba", baseUrl: "http://sg.local" }, message);
	assert.equal(result.messageId, "<fijo@cartelera.digital>");
	assert.equal(calls[0].url, "http://sg.local/v3/mail/send");
	assert.equal(calls[0].init.headers.Authorization, "Bearer SG.prueba");
});

test("reintenta 429 y 5xx, y falla enseguida ante 4xx", async () => {
	const waits = [];
	let calls = fakeFetch([429, 503, 202]);
	await sendWithSendgrid({ apiKey: "k", baseUrl: "http://sg.local" }, message, { wait: async (ms) => waits.push(ms) });
	assert.equal(calls.length, 3);
	assert.equal(waits[0], 1000, "respeta Retry-After");
	calls = fakeFetch([400]);
	await assert.rejects(sendWithSendgrid({ apiKey: "k", baseUrl: "http://sg.local" }, message, { wait: async () => {} }), (error) => error instanceof SendgridSendError && error.status === 400 && /falló 400/.test(error.message));
	assert.equal(calls.length, 1);
	calls = fakeFetch([500, 500, 500]);
	await assert.rejects(sendWithSendgrid({ apiKey: "k", baseUrl: "http://sg.local" }, message, { wait: async () => {} }), /falló 500/);
	assert.equal(calls.length, 3);
});

test("sin SENDGRID_API_KEY no se configura", async () => {
	await assert.rejects(connector.configure({ env: {} }), /SENDGRID_API_KEY/);
	assert.deepEqual(await connector.configure({ env: { SENDGRID_API_KEY: "k", SENDGRID_BASE_URL: "http://sg.local/" } }), { apiKey: "k", baseUrl: "http://sg.local" });
});

test("los eventos cuentan rebotes definitivos y quejas, por remitente", () => {
	const events = mapSendgridEvents([
		{ event: "bounce", type: "bounce", email: "Mala@Example.com", reason: "550 no existe", minube_from: "ventas@cartelera.digital" },
		{ event: "bounce", type: "blocked", email: "temporal@example.com", minube_from: "ventas@cartelera.digital" },
		{ event: "spamreport", email: "queja@example.com", minube_from: "info@minube.biz" },
		{ event: "delivered", email: "ok@example.com", minube_from: "info@minube.biz" },
		{ event: "bounce", email: "sin-remitente@example.com" },
	]);
	assert.deepEqual(events, [
		{ sender: "ventas@cartelera.digital", entries: [{ email: "mala@example.com", reason: "hard_bounce", detail: "550 no existe" }] },
		{ sender: "info@minube.biz", entries: [{ email: "queja@example.com", reason: "complaint" }] },
	]);
});

async function signer() {
	const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
	const publicKey = Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64");
	const sign = async (timestamp, body) => {
		const raw = new Uint8Array(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, Buffer.concat([Buffer.from(timestamp), Buffer.from(body)])));
		const int = (bytes) => { let b = [...bytes]; while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b.shift(); if (b[0] & 0x80) b.unshift(0); return [0x02, b.length, ...b]; };
		const seq = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
		return Buffer.from([0x30, seq.length, ...seq]).toString("base64");
	};
	return { publicKey, sign };
}

test("el Event Webhook exige firma válida y registra en la lista de supresión", async () => {
	const { publicKey, sign } = await signer();
	const recorded = [];
	const host = { env: { SENDGRID_EVENT_PUBLIC_KEY: publicKey }, suppressions: { mode: async () => "enforce", record: async (input) => { recorded.push(input); return input.entries.length; } } };
	const body = JSON.stringify([{ event: "bounce", type: "bounce", email: "mala@example.com", minube_from: "ventas@cartelera.digital" }]);
	const now = 1_800_000_000;
	const timestamp = String(now);
	const ok = await processSendgridEvents(host, { body: new TextEncoder().encode(body), timestamp, signature: await sign(timestamp, body) }, now);
	assert.deepEqual(ok, { status: 200, body: { recorded: 1 } });
	assert.equal(recorded[0].source, "sendgrid");
	const tampered = await processSendgridEvents(host, { body: new TextEncoder().encode(body.replace("mala", "otra")), timestamp, signature: await sign(timestamp, body) }, now);
	assert.equal(tampered.status, 401);
	const old = await processSendgridEvents(host, { body: new TextEncoder().encode(body), timestamp, signature: await sign(timestamp, body) }, now + 3600);
	assert.equal(old.status, 401, "fuera de la ventana de 5 minutos");
	assert.equal((await processSendgridEvents({ env: {}, suppressions: host.suppressions }, { body: new Uint8Array(), timestamp, signature: "x" })).status, 503);
	assert.equal(recorded.length, 1);
});
