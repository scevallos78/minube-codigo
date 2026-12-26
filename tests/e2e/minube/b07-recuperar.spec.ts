/**
 * B-07: una cuenta creada en la consola con correo de recuperación recibe el enlace de
 * «Olvidé mi contraseña» en esa dirección. Necesita APP_URL en .env.local.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { BETO, DOM_B, id, prepararMundo, SENDGRID_LOG, sesion } from "./mundo";

test.beforeAll(prepararMundo);

function enviadosA(email: string): number {
	if (!existsSync(SENDGRID_LOG)) return 0;
	return readFileSync(SENDGRID_LOG, "utf8").split("\n").filter((line) => line.includes(`"email":"${email}"`)).length;
}

test("B07-H1 la cuenta nueva recibe el enlace en su correo de recuperación", async ({ request }) => {
	const beto = await sesion(BETO);
	const sufijo = randomUUID().slice(0, 6);
	const recuperacion = `persona-${sufijo}@example.com`;
	const creado = await beto.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, {
		data: { localPart: `rec-${sufijo}`, type: "personal", account: { name: "Persona Nueva", password: "Clave-Nueva-2026", resetEmail: recuperacion } },
	});
	expect(creado.status(), await creado.text()).toBe(201);

	const pedido = await request.post("/api/auth/password-reset/request", { data: { email: `rec-${sufijo}@${DOM_B}` }, headers: { Origin: "http://localhost:3000" } });
	expect(pedido.status(), await pedido.text()).toBe(200);
	await expect.poll(() => enviadosA(recuperacion), { timeout: 20_000 }).toBe(1);
	const linea = readFileSync(SENDGRID_LOG, "utf8").split("\n").find((line) => line.includes(`"email":"${recuperacion}"`))!;
	expect(linea).toContain("/reset-password?token=");
});

test("B07-N1 el correo de recuperación no puede ser el mismo buzón", async () => {
	const beto = await sesion(BETO);
	const sufijo = randomUUID().slice(0, 6);
	const respuesta = await beto.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, {
		data: { localPart: `mismo-${sufijo}`, type: "personal", account: { name: "Mismo", password: "Clave-Nueva-2026", resetEmail: `mismo-${sufijo}@${DOM_B}` } },
	});
	expect(respuesta.status()).toBe(422);
	expect((await respuesta.json()).code).toBe("RECUPERACION_IGUAL");
});
