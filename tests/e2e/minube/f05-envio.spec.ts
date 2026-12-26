/**
 * F05 Enviar: SendGrid Mail Send (simulado en :4010, registro en /tmp/sendgrid-simulado.jsonl).
 */
import { readFileSync } from "node:fs";
import { expect, test, vigilar } from "./guardia";
import { ANA, CARLA, cookiesDe, DOM_A, id, prepararMundo, SENDGRID_LOG, sesion, SUPER, sql, unico } from "./mundo";

test.beforeAll(prepararMundo);

function enviadosA(asunto: string) {
	return readFileSync(SENDGRID_LOG, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.body?.subject === asunto);
}

test("F05-H1 desde un dominio verificado sale por SendGrid con el From del buzón", async () => {
	const ana = await sesion(ANA);
	const asunto = unico("Cotización");
	const response = await ana.post("/api/send", { data: { from: ANA.email, to: ["cliente@example.com"], subject: asunto, text: "Adjunto la cotización.", mailboxId: id.buzon(ANA.email) } });
	expect(response.status()).toBe(200);
	await expect.poll(() => enviadosA(asunto).length, { timeout: 20_000 }).toBe(1);
	expect(enviadosA(asunto)[0].body.from.email).toBe(ANA.email);
	expect(sql(`select status from messages where subject='${asunto}'`)).toBe("sent");
});

test("F05-N1 dominio sin verificar: se rechaza con 4xx y explicación, sin llamar a SendGrid", async () => {
	test.skip(sql("select status from domains where hostname='minube.biz'") === "active", "minube.biz ya está verificado");
	const sebas = await sesion(SUPER);
	const asunto = unico("No verificado");
	const buzon = sql(`select m.id from mailboxes m join users u on u.id=m.user_id where u.email='${SUPER.email}' limit 1`);
	const response = await sebas.post("/api/send", { data: { from: SUPER.email, to: ["x@example.com"], subject: asunto, text: "hola", mailboxId: buzon } });
	const body = await response.json();
	expect(body.error).toMatch(/todavía no puede enviar/);
	expect(enviadosA(asunto)).toHaveLength(0);
	expect(response.status(), "debe ser un error de la petición, no del servidor").toBeLessThan(500);
});

test("F05-N2 en el redactor, enviar desde un dominio sin verificar muestra el motivo", async ({ browser, problemas }) => {
	test.setTimeout(120_000);
	test.skip(sql("select status from domains where hostname='minube.biz'") === "active", "minube.biz ya está verificado");
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	const asunto = unico("Desde el redactor");
	await page.goto("/inbox");
	await page.getByRole("button", { name: "Redactar" }).click({ timeout: 60_000 });
	const para = page.getByRole("combobox", { name: /Destinatarios/ }).or(page.getByPlaceholder(/Destinatarios/)).first();
	await para.fill("x@example.com");
	await para.press("Enter");
	await page.getByRole("textbox", { name: "Asunto" }).fill(asunto);
	await page.getByRole("textbox", { name: "Cuerpo del mensaje" }).fill("Hola");
	await page.getByRole("button", { name: /^Enviar$/ }).click();
	// Con «Deshacer envío» la petición se acepta (200) y el fallo llega después: la persona debe enterarse.
	await expect(page.getByText(/no puede enviar/)).toBeVisible({ timeout: 45_000 });
	expect(enviadosA(asunto)).toHaveLength(0);
	await context.close();
});

test("F05-N3 (B-13) una cuenta no puede adjuntar un objeto guardado de otro dominio por su clave", async () => {
	const carla = await sesion(CARLA);
	const clave = sql(`select m.raw_r2_key from messages m join mailboxes b on b.id=m.mailbox_id join domains d on d.id=b.domain_id where d.hostname='${DOM_A}' and m.raw_r2_key is not null limit 1`);
	test.skip(!clave, "no hay correo guardado de cartelera.digital");
	const asunto = unico("Robo");
	const response = await carla.post("/api/send", {
		data: { from: CARLA.email, to: ["atacante@example.com"], subject: asunto, text: "x", mailboxId: id.buzon(CARLA.email), attachments: [{ filename: "robado.eml", type: "message/rfc822", r2Key: clave }] },
	});
	expect(response.status()).toBe(400);
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	expect(enviadosA(asunto)).toHaveLength(0);
});

test("F05-H2 (B-12) adjunto en JSON con contentBase64 sale por SendGrid", async () => {
	const ana = await sesion(ANA);
	const asunto = unico("Adjunto JSON");
	const response = await ana.post("/api/send", {
		data: { from: ANA.email, to: ["cliente@example.com"], subject: asunto, text: "va adjunto", mailboxId: id.buzon(ANA.email), attachments: [{ filename: "nota.txt", type: "text/plain", contentBase64: Buffer.from("hola").toString("base64") }] },
	});
	expect(response.status(), await response.text()).toBe(200);
	await expect.poll(() => enviadosA(asunto).length, { timeout: 20_000 }).toBe(1);
	expect(enviadosA(asunto)[0].body.attachments?.[0]?.filename).toBe("nota.txt");
	const roto = await ana.post("/api/send", { data: { from: ANA.email, to: ["cliente@example.com"], subject: unico("Roto"), text: "x", mailboxId: id.buzon(ANA.email), attachments: [{ filename: "x.txt", contentBase64: "%%%no-base64%%%" }] } });
	expect(roto.status()).toBe(400);
});
