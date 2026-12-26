/**
 * F08 Compartir un buzón: el superadmin (o el admin del dominio) da acceso a soporte@spacio.lat.
 * Borde: una cuenta de otro dominio no puede recibir acceso.
 */
import { expect, test } from "@playwright/test";
import { ANA, BETO, CARLA, cookiesDe, DOM_B, id, prepararMundo, sesion, sql } from "./mundo";

test.beforeAll(prepararMundo);

test("F08-H1 el superadmin comparte soporte@ con una persona del mismo dominio", async () => {
	const sebas = await sesion({ email: "sebas@minube.biz", password: "Clave-Segura-2026" });
	const response = await sebas.post(`/api/mailboxes/${id.buzon(`soporte@${DOM_B}`)}/access`, { data: { userId: id.cuenta(CARLA.email), permission: "read_only" } });
	expect(response.status(), await response.text()).toBe(200);
	const carla = await sesion(CARLA);
	expect((await carla.get(`/api/messages?mailboxId=${id.buzon(`soporte@${DOM_B}`)}`)).status()).toBe(200);
});

test("F08-H2 el admin del dominio comparte un buzón de su dominio", async () => {
	const beto = await sesion(BETO);
	const response = await beto.post(`/api/mailboxes/${id.buzon(`soporte@${DOM_B}`)}/access`, { data: { userId: id.cuenta(CARLA.email), permission: "read_only" } });
	expect(response.status(), await response.text()).toBe(200);
});

test("F08-N1 no se puede compartir con una cuenta de otro dominio", async () => {
	const sebas = await sesion({ email: "sebas@minube.biz", password: "Clave-Segura-2026" });
	const soporte = id.buzon(`soporte@${DOM_B}`);
	const response = await sebas.post(`/api/mailboxes/${soporte}/access`, { data: { userId: id.cuenta(ANA.email), permission: "read_only" } });
	expect(response.status()).toBeGreaterThanOrEqual(400);
	expect(sql(`select count(*) from mailbox_access where mailbox_id='${soporte}' and user_id='${id.cuenta(ANA.email)}'`)).toBe("0");
	const ana = await sesion(ANA);
	expect((await ana.get(`/api/messages?mailboxId=${soporte}`)).status()).toBe(404);
});

test("F08-N2 la lista para compartir solo trae personas del dominio del buzón", async () => {
	const sebas = await sesion({ email: "sebas@minube.biz", password: "Clave-Segura-2026" });
	const response = await sebas.get(`/api/mailboxes/${id.buzon(`soporte@${DOM_B}`)}/access`);
	expect(response.status(), await response.text()).toBe(200);
	const emails = ((await response.json()).availableUsers as { email: string }[]).map((user) => user.email);
	expect(emails).toContain(CARLA.email);
	expect(emails.every((email) => email.endsWith(`@${DOM_B}`))).toBe(true);
});

test("F08-N3 el admin de otro dominio no ve ni cambia el acceso a soporte@", async () => {
	const ana = await sesion(ANA);
	const soporte = id.buzon(`soporte@${DOM_B}`);
	expect((await ana.get(`/api/mailboxes/${soporte}/access`)).status()).toBe(404);
	expect((await ana.post(`/api/mailboxes/${soporte}/access`, { data: { userId: id.cuenta(ANA.email), permission: "read_only" } })).status()).toBe(404);
	expect((await ana.delete(`/api/mailboxes/${soporte}/access?userId=${id.cuenta(CARLA.email)}`)).status()).toBe(404);
});

test("F08-N4 la barra no ofrece «Mejorar plan» (sin licencias Paymug)", async () => {
	const sebas = await sesion({ email: "sebas@minube.biz", password: "Clave-Segura-2026" });
	const license = await (await sebas.get("/api/licenses")).json();
	expect(license.license.active).toBe(true);
});

test("F08-H3 el admin del dominio da acceso a soporte@ desde la consola", async ({ browser }) => {
	const soporte = id.buzon(`soporte@${DOM_B}`);
	const beto = await sesion(BETO);
	await beto.delete(`/api/mailboxes/${soporte}/access?userId=${id.cuenta(CARLA.email)}`);
	const context = await browser.newContext({ storageState: await cookiesDe(BETO), locale: "es-ES", viewport: { width: 390, height: 844 } });
	const page = await context.newPage();
	await page.goto("/consola");
	await page.getByRole("row", { name: new RegExp(`soporte@${DOM_B}`) }).getByRole("button", { name: "Acceso" }).click();
	const dialogo = page.getByRole("dialog", { name: `Acceso a soporte@${DOM_B}` });
	await expect(dialogo.getByText("Nadie más ve este buzón todavía.")).toBeVisible();
	await dialogo.getByRole("combobox", { name: "Persona" }).click();
	await expect(page.getByRole("option", { name: new RegExp(ANA.email) })).toHaveCount(0);
	await page.getByRole("option", { name: new RegExp(CARLA.email) }).click();
	await dialogo.getByRole("button", { name: "Dar acceso" }).click();
	await expect(dialogo.getByRole("button", { name: `Quitar acceso a ${CARLA.email}` })).toBeVisible();
	expect(sql(`select permission from mailbox_access where mailbox_id='${soporte}' and user_id='${id.cuenta(CARLA.email)}'`)).toBe("read_only");
	await context.close();
});
