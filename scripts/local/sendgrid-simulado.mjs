#!/usr/bin/env node
// SendGrid simulado para desarrollo local: acepta POST /v3/mail/send con 202 y guarda cada envío en
// /tmp/sendgrid-simulado.jsonl. Nunca habla con SendGrid real. Uso: node scripts/local/sendgrid-simulado.mjs [puerto]
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4010);
const log = process.env.SENDGRID_SIMULADO_LOG ?? "/tmp/sendgrid-simulado.jsonl";
createServer((request, response) => {
	let body = "";
	request.on("data", (chunk) => { body += chunk; });
	request.on("end", () => {
		if (request.method !== "POST" || request.url !== "/v3/mail/send") { response.writeHead(404).end(); return; }
		if (!/^Bearer \S+/.test(request.headers.authorization ?? "")) { response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ errors: [{ message: "Falta la clave" }] })); return; }
		appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), body: JSON.parse(body) }) + "\n");
		response.writeHead(202, { "x-message-id": `simulado-${Date.now()}` }).end();
	});
}).listen(port, "127.0.0.1", () => console.log(`SendGrid simulado en http://127.0.0.1:${port}`));
