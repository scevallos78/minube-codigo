/**
 * F02 en el navegador: el superadmin agrega un dominio desde la consola, ve los registros DNS,
 * verifica, crea un buzón y prueba el duplicado. F14 en la interfaz: el admin de A solo ve A.
 */
import { expect, revisarA11y, test, vigilar } from "./guardia";
import { ANA, cookiesDe, DOM_A, DOM_B, prepararMundo, SUPER, sql } from "./mundo";

const NUEVO = `qa${Date.now().toString(36)}.lat`;

test.beforeAll(prepararMundo);

/** «Tipo» es el Select del sistema de diseño (Radix), no un <select> nativo. */
async function elegirTipoCompartido(page: import("@playwright/test").Page) {
	await page.getByRole("combobox", { name: "Tipo" }).click();
	await page.getByRole("option", { name: "Compartido" }).click();
}

// Si B-01 está abierto, F02-E1 deja cartelera.digital sin recibir ni enviar: se repara para no tumbar las otras specs.
test.afterAll(() => {
	sql(`update domains set status='active', receiving_provider='sendgrid', sending_provider='sendgrid', sending_enabled=true, routing_enabled=true, routing_status='sendgrid' where hostname='${DOM_A}'`);
});

test("F02-H1 agregar dominio, copiar DNS, verificar y crear buzón", async ({ browser, problemas }) => {
	test.setTimeout(180_000);
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES", viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/consola");
	await page.getByRole("combobox").click({ timeout: 120_000 });
	await page.getByRole("button", { name: "Agregar dominio" }).click();
	await page.getByLabel("Dominio", { exact: true }).fill(NUEVO);
	await page.getByRole("button", { name: "Agregar dominio" }).last().click();
	await expect(page.getByRole("heading", { name: `Registros DNS de ${NUEVO}` })).toBeVisible();
	for (const valor of ["mx.sendgrid.net", "v=DMARC1"]) await expect(page.getByText(valor).first()).toBeVisible();
	await expect(page.getByRole("button", { name: /^Copiar / }).first()).toBeVisible();
	await page.getByRole("button", { name: "Verificar" }).click();
	await expect(page.getByText("Verificado", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Nuevo buzón" }).click();
	await page.getByLabel("Dirección").fill("ventas");
	await elegirTipoCompartido(page);
	await page.getByRole("button", { name: "Crear buzón" }).click();
	await expect(page.getByText(`ventas@${NUEVO}`).first()).toBeVisible();
	await page.getByRole("button", { name: "Nuevo buzón" }).click();
	await page.getByLabel("Dirección").fill("ventas");
	await elegirTipoCompartido(page);
	await page.getByRole("button", { name: "Crear buzón" }).click();
	await expect(page.getByRole("alert").filter({ hasText: "ya existe" })).toBeVisible();
	expect(sql(`select count(*) from mailboxes m join domains d on d.id=m.domain_id where d.hostname='${NUEVO}' and m.local_part='ventas'`)).toBe("1");
	await context.close();
});

test("F02-E1 dominio ya registrado: mensaje claro, sin duplicar", async ({ browser, problemas }) => {
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/consola");
	await page.getByRole("combobox").click({ timeout: 120_000 });
	await page.getByRole("button", { name: "Agregar dominio" }).click();
	await page.getByLabel("Dominio", { exact: true }).fill(DOM_A);
	await page.getByRole("button", { name: "Agregar dominio" }).last().click();
	await expect(page.getByRole("alert")).toBeVisible();
	expect(sql(`select count(*) from domains where hostname='${DOM_A}'`)).toBe("1");
	// Bug B-01: el reintento no debe tocar el dominio que ya existe (seguía recibiendo y enviando).
	expect(sql(`select status||'|'||receiving_provider||'|'||sending_enabled from domains where hostname='${DOM_A}'`)).toBe("active|sendgrid|true");
	await context.close();
});

test("F02-E2 dirección no válida o reservada: el formulario lo explica", async ({ browser, problemas }) => {
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/consola");
	await page.getByRole("combobox").click({ timeout: 120_000 });
	await page.getByRole("option", { name: new RegExp(DOM_A.replace(".", "\\.")) }).click();
	await page.getByRole("button", { name: "Nuevo buzón" }).click();
	const casos: Array<[string, RegExp]> = [["postmaster", /está reservado/], ["ñandú", /Usa letras, números/], ["a..b@", /Usa letras, números/]];
	for (const [malo, ayuda] of casos) {
		await page.getByLabel("Dirección").fill(malo);
		await elegirTipoCompartido(page);
		await expect(page.locator("#ayuda-direccion")).toHaveText(ayuda);
		await expect(page.getByRole("button", { name: "Crear buzón" })).toBeDisabled();
	}
	await context.close();
});

test("F14-H1 el admin de A solo ve su dominio en el selector y la consola pasa axe", async ({ browser, problemas }) => {
	const context = await browser.newContext({ storageState: await cookiesDe(ANA), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/consola");
	// Con un solo dominio el selector es una etiqueta fija (sin lista que abrir).
	await expect(page.getByRole("heading", { name: `Registros DNS de ${DOM_A}` })).toBeVisible({ timeout: 120_000 });
	await expect(page.getByText(DOM_B)).toHaveCount(0);
	await expect(page.getByRole("combobox")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Agregar dominio" })).toHaveCount(0);
	const a11y = await revisarA11y(page, "/consola (admin de A)");
	test.info().annotations.push({ type: "axe", description: a11y.join("\n") || "sin violaciones graves" });
	expect(a11y).toEqual([]);
	await context.close();
});
