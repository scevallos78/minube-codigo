// minube.biz: reenvío de correo recibido por SendGrid (regla de reenvío de un buzón).
import assert from "node:assert/strict";
import test from "node:test";
import { bundle } from "./helpers/plugin-bundle.mjs";

const { buildForwardMessage, parseRawMime, sendgridPayload } = await bundle("sendgrid-forward", `
	export { buildForwardMessage } from "./src/lib/multidominio/forward.ts";
	export { parseRawMime } from "./src/lib/email/parse.ts";
	export { sendgridPayload } from "./packages/plugin-email-sendgrid/src/send.ts";
`);

const raw = new TextEncoder().encode([
	"From: Ana Pérez <ana@example.com>",
	"To: avisos@cartelera.digital",
	"Subject: Hola",
	"Message-ID: <orig@example.com>",
	"MIME-Version: 1.0",
	"Content-Type: multipart/mixed; boundary=b",
	"",
	"--b",
	"Content-Type: text/plain; charset=utf-8",
	"",
	"Cuerpo",
	"--b",
	"Content-Type: text/plain; name=nota.txt",
	"Content-Disposition: attachment; filename=nota.txt",
	"",
	"adjunto",
	"--b--",
	"",
].join("\r\n")).buffer;

test("el reenvío sale desde la dirección que recibió, con Reply-To al remitente original", async () => {
	const parsed = await parseRawMime(raw);
	const message = buildForwardMessage(parsed, {
		recipient: "avisos@cartelera.digital",
		destination: "otra@smart.example",
		envelopeFrom: "bounce@example.com",
		headers: { "X-Mailflare-Forwarded": "marca" },
	});
	assert.equal(message.from, "\"Ana Pérez vía avisos@cartelera.digital\" <avisos@cartelera.digital>");
	assert.deepEqual(message.to, ["otra@smart.example"]);
	assert.equal(message.subject, "Hola");
	assert.match(message.text, /Cuerpo/);
	assert.match(message.headers["Reply-To"], /<ana@example\.com>$/);
	assert.equal(message.headers["X-Mailflare-Forwarded"], "marca", "la marca evita bucles de reenvío");
	assert.equal(message.attachments.length, 1);
	assert.equal(message.attachments[0].filename, "nota.txt");

	const payload = sendgridPayload(message, "<id@cartelera.digital>");
	assert.deepEqual(payload.from, { email: "avisos@cartelera.digital", name: "Ana Pérez vía avisos@cartelera.digital" });
	assert.equal(payload.reply_to.email, "ana@example.com");
	assert.equal(payload.headers["X-Mailflare-Forwarded"], "marca");
});
