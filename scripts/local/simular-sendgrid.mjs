#!/usr/bin/env node
// Simula un POST de SendGrid Inbound Parse (modo raw) contra la Edge Function local `entrada`.
// Uso: node scripts/local/simular-sendgrid.mjs --to ventas@spacio.lat [--from cliente@example.com]
//      [--subject "Hola"] [--token token-local] [--url http://127.0.0.1:54321/functions/v1/entrada]
//      [--message-id <id>] [--bytes N]   (N agrega un adjunto de N bytes)
import { randomUUID } from "node:crypto";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
	if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]?.startsWith("--") ? "1" : all[index + 1]]);
	return pairs;
}, []));
const to = args.to ?? "ventas@spacio.lat";
const from = args.from ?? "cliente@example.com";
const subject = args.subject ?? "Consulta de precios";
const url = `${args.url ?? "http://127.0.0.1:54321/functions/v1/entrada"}/${args.token ?? "token-local"}`;
const messageId = args["message-id"] ?? `<${randomUUID()}@example.com>`;
const extra = Number(args.bytes ?? 0);

const mimeBoundary = `mime-${randomUUID()}`;
const lines = [
	`From: Cliente <${from}>`,
	`To: <${to}>`,
	`Subject: ${subject}`,
	`Message-ID: ${messageId}`,
	`Date: ${new Date().toUTCString()}`,
	"MIME-Version: 1.0",
	extra ? `Content-Type: multipart/mixed; boundary="${mimeBoundary}"` : "Content-Type: text/plain; charset=utf-8",
	"",
];
if (extra) {
	lines.push(`--${mimeBoundary}`, "Content-Type: text/plain; charset=utf-8", "", "Hola, adjunto el archivo.", `--${mimeBoundary}`,
		"Content-Type: application/octet-stream", 'Content-Disposition: attachment; filename="datos.bin"', "Content-Transfer-Encoding: base64", "",
		Buffer.alloc(extra, 7).toString("base64").replace(/.{76}/g, "$&\r\n"), `--${mimeBoundary}--`);
} else {
	lines.push("Hola, ¿me pasan la lista de precios? Gracias.");
}
const mime = lines.join("\r\n");

const form = new FormData();
form.set("envelope", JSON.stringify({ to: [to], from }));
form.set("email", mime);
form.set("to", to);
form.set("from", from);
form.set("subject", subject);
form.set("charsets", JSON.stringify({ to: "UTF-8", from: "UTF-8", subject: "UTF-8" }));
const response = await fetch(url, { method: "POST", body: form });
console.log(response.status, await response.text());
