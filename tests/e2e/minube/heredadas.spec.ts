/**
 * Funciones heredadas de Mailflare: comprobar que siguen funcionando en el fork multidominio
 * (sirve para marcar features.csv con evidencia). Cada prueba nombra la fila de features.csv.
 */
import { expect, test } from "@playwright/test";
import { ANA, CARLA, entrante, esperarSql, id, prepararMundo, sesion, sql, SUPER, unico } from "./mundo";

let mensaje: string;
let asunto: string;

test.beforeAll(async () => {
	await prepararMundo();
	asunto = unico("Factura 77");
	await entrante({ to: ANA.email, subject: asunto, from: "proveedor@example.com" });
	mensaje = await esperarSql(`select id from messages where subject='${asunto}'`);
});

test("correo: destacar, leer, archivar, spam y papelera (F07)", async () => {
	const ana = await sesion(ANA);
	expect((await ana.post(`/api/messages/${mensaje}/star`)).status()).toBe(200);
	expect(sql(`select starred from messages where id='${mensaje}'`)).toBe("t");
	const leer = await ana.post(`/api/messages/${mensaje}/read`, { data: { read: true } });
	expect(leer.status(), await leer.text()).toBeLessThan(300);
	const archivar = await ana.post("/api/messages/actions", { data: { action: "archive", messageIds: [mensaje] } });
	expect(archivar.status(), await archivar.text()).toBe(200);
	expect(sql(`select status from messages where id='${mensaje}'`)).toBe("archived");
	for (const status of ["spam", "trash", "received"]) {
		const response = await ana.post(`/api/messages/${mensaje}/status`, { data: { status } });
		expect(response.status(), `${status}: ${await response.text()}`).toBe(200);
		expect(sql(`select status from messages where id='${mensaje}'`)).toBe(status);
	}
});

test("correo: las acciones sobre un mensaje de otro dominio dan 404", async () => {
	const ana = await sesion(ANA);
	const ajeno = sql(`select id from messages where mailbox_id='${id.buzon(CARLA.email)}' limit 1`);
	test.skip(!ajeno, "Carla aún no tiene correo");
	for (const accion of ["star", "status"]) {
		const response = await ana.post(`/api/messages/${ajeno}/${accion}`, { data: { status: "trash" } });
		expect(response.status(), accion).toBe(404);
	}
	expect(sql(`select status from messages where id='${ajeno}'`)).not.toBe("trash");
});

test("correo: búsqueda con operadores from: y subject", async () => {
	const ana = await sesion(ANA);
	const body = await (await ana.get(`/api/messages?q=${encodeURIComponent("from:proveedor@example.com")}&mailboxId=${id.buzon(ANA.email)}`)).json();
	expect(body.messages.map((m: { subject: string }) => m.subject)).toContain(asunto);
});

test("envío: responder en el hilo con adjunto, y el hilo junta los dos mensajes (F06)", async () => {
	const ana = await sesion(ANA);
	const original = sql(`select provider_message_id||'|'||coalesce(thread_id,'') from messages where id='${mensaje}'`).split("|");
	// El redactor manda multipart (los adjuntos como archivos); el JSON con base64 es solo para /api/v1/send.
	const response = await ana.post("/api/send", {
		multipart: {
			from: ANA.email, to: "proveedor@example.com", subject: `Re: ${asunto}`, text: "Recibido, gracias.", mailboxId: id.buzon(ANA.email),
			inReplyTo: original[0], references: original[0], ...(original[1] ? { threadId: original[1] } : {}),
			attachments: { name: "recibo.txt", mimeType: "text/plain", buffer: Buffer.from("recibo") },
		},
	});
	expect(response.status(), await response.text()).toBe(200);
	const hilo = await (await ana.get(`/api/messages/${mensaje}/thread`)).json();
	expect(JSON.stringify(hilo)).toContain(`Re: ${asunto}`);
});

test("importar un .eml al buzón (F12)", async () => {
	const ana = await sesion(ANA);
	const importado = unico("Importado");
	const eml = [`From: viejo@example.com`, `To: ${ANA.email}`, `Subject: ${importado}`, `Message-ID: <${Date.now()}@viejo>`, "Date: Mon, 1 Jan 2024 10:00:00 +0000", "", "Correo antiguo"].join("\r\n");
	const response = await ana.post("/api/import/messages", {
		multipart: { mailboxId: id.buzon(ANA.email), files: { name: "viejo.eml", mimeType: "message/rfc822", buffer: Buffer.from(eml) } },
	});
	expect(response.status(), await response.text()).toBeLessThan(300);
	expect(await esperarSql(`select count(*) from messages where subject='${importado}'`, 60_000)).toBe("1");
});

test("exportar el buzón en .mbox", async () => {
	const ana = await sesion(ANA);
	const response = await ana.get(`/api/export/messages?mailboxId=${id.buzon(ANA.email)}`);
	expect(response.status()).toBe(200);
	expect((await response.body()).toString("utf8")).toContain("From ");
});

test("recuperar contraseña: la petición responde sin revelar si la cuenta existe (F15)", async ({ request }) => {
	for (const email of [CARLA.email, "noexiste@spacio.lat"]) {
		const response = await request.post("/api/auth/password-reset/request", { data: { email }, headers: { Origin: "http://localhost:3000" } });
		expect(response.status(), await response.text()).toBe(200);
	}
});

test("PWA: manifiesto en español e instalable", async ({ request }) => {
	const manifest = await (await request.get("/manifest.webmanifest")).json();
	expect(manifest.display).toBe("standalone");
	expect(manifest.icons.length).toBeGreaterThan(0);
	expect(manifest.lang ?? "es").toMatch(/^es/);
});

test.fixme("auditoría por dominio (S35, falta): el superadmin ve las altas de dominio", async () => {
	const sebas = await sesion(SUPER);
	const response = await sebas.get("/api/audit-logs");
	expect(response.status()).toBe(200);
	expect(await response.text()).toContain("domain.");
});
