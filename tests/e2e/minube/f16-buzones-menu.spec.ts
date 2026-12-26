/**
 * F16: el menú izquierdo lista todos los buzones de la cuenta (propios y compartidos, de
 * cualquier dominio) para cambiar de buzón con un clic, sin el menú del avatar.
 */
import { randomUUID } from "node:crypto";
import { expect, test, vigilar } from "./guardia";
import { cookiesDe, DOM_A, DOM_B, entrante, esperarSql, id, prepararMundo, sesion, SUPER } from "./mundo";

test.beforeAll(prepararMundo);

/** Una persona nueva de spacio.lat con su buzón personal. */
async function personaNueva() {
	const local = `menu${randomUUID().slice(0, 6)}`;
	const cuenta = { email: `${local}@${DOM_B}`, password: "Clave-Menu-2026" };
	const sebas = await sesion(SUPER);
	const creada = await sebas.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, {
		data: { localPart: local, type: "personal", account: { name: `Persona ${local}`, password: cuenta.password } },
	});
	expect(creada.status(), await creada.text()).toBe(201);
	return { ...cuenta, local, userId: id.cuenta(cuenta.email) };
}

test("F16-H1 una cuenta con buzones en dos dominios los ve en el menú y cambia con un clic", async ({ browser, problemas }) => {
	const persona = await personaNueva();
	const sebas = await sesion(SUPER);
	// La persona se suma a cartelera.digital (solo así se le puede dar un buzón de ese dominio).
	const sumada = await sebas.post(`/api/domains/${id.dominio(DOM_A)}/members`, { data: { email: persona.email } });
	expect(sumada.status(), await sumada.text()).toBe(201);
	// Un buzón compartido en el otro dominio, con acceso para la persona y un correo sin leer.
	const compartido = `menu${randomUUID().slice(0, 6)}`;
	const creado = await sebas.post(`/api/domains/${id.dominio(DOM_A)}/mailboxes`, { data: { localPart: compartido, type: "shared" } });
	expect(creado.status(), await creado.text()).toBe(201);
	const buzonCompartido = (await creado.json()).mailbox.id as string;
	const acceso = await sebas.post(`/api/mailboxes/${buzonCompartido}/access`, { data: { userId: persona.userId, permission: "full_access" } });
	expect(acceso.status(), await acceso.text()).toBe(200);
	const asunto = `Aviso ${randomUUID().slice(0, 8)}`;
	expect((await entrante({ to: `${compartido}@${DOM_A}`, subject: asunto })).status).toBe(200);
	await esperarSql(`select id from messages where mailbox_id='${buzonCompartido}' and subject='${asunto}'`);

	const context = await browser.newContext({ storageState: await cookiesDe(persona), locale: "es-ES", viewport: { width: 1280, height: 860 } });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/inbox");

	const menu = page.getByRole("navigation", { name: "Buzones" });
	const propio = menu.getByRole("button", { name: `${persona.local}@${DOM_B}` });
	const otro = menu.getByRole("button", { name: new RegExp(`^${compartido}@${DOM_A}, Bandeja compartida, 1$`) });
	await expect(propio).toHaveAttribute("aria-current", "true", { timeout: 120_000 });
	await expect(otro).toBeVisible();

	await otro.click();
	await expect(otro).toHaveAttribute("aria-current", "true");
	await expect(propio).not.toHaveAttribute("aria-current", "true");
	await expect(page.getByText(asunto).first()).toBeVisible();
	await context.close();
});

test("F16-H2 con un solo buzón no aparece la sección", async ({ browser, problemas }) => {
	const persona = await personaNueva();
	const context = await browser.newContext({ storageState: await cookiesDe(persona), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/inbox");
	await expect(page.getByRole("link", { name: /Recibidos/ }).first()).toBeVisible({ timeout: 120_000 });
	await expect(page.getByRole("navigation", { name: "Buzones" })).toHaveCount(0);
	await context.close();
});
