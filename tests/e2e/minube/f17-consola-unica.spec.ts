/**
 * F17: un solo lugar para dar de alta y administrar dominios. La página heredada lleva a la consola,
 * los menús enlazan a ella y las acciones que solo estaban en la heredada (principal, eliminar) siguen.
 */
import type { Browser } from "@playwright/test";
import { expect, revisarA11y, test, vigilar } from "./guardia";
import { ANA, CARLA, cookiesDe, DOM_A, id, prepararMundo, sesion, SUPER, sql } from "./mundo";

const TEMPORAL = `quitar${Date.now().toString(36)}.lat`;

test.beforeAll(async () => {
	await prepararMundo();
	const sebas = await sesion(SUPER);
	expect((await sebas.post("/api/domains", { data: { hostname: TEMPORAL } })).status()).toBe(200);
	await sebas.dispose();
});

test.afterAll(() => {
	sql(`delete from domain_deletions where domain_id in (select id from domains where hostname='${TEMPORAL}')`);
	sql(`delete from primary_domain`);
});

/** Los clics fallan pronto en vez de agotar el tiempo de la prueba. */
test.use({ actionTimeout: 15_000 });

async function abrir(browser: Browser, cuenta: { email: string; password: string }, viewport = { width: 1280, height: 900 }) {
	const context = await browser.newContext({ storageState: await cookiesDe(cuenta), locale: "es-ES", viewport });
	return { context, page: await context.newPage() };
}

test("F17-H1 la página heredada de dominios lleva a la consola, y el menú de administración también", async ({ browser, problemas }) => {
	test.setTimeout(120_000);
	const { context, page } = await abrir(browser, SUPER);
	vigilar(page, problemas);
	await page.goto("/domains");
	await expect(page).toHaveURL(/\/consola/);
	await expect(page.getByRole("heading", { name: /^Registros DNS de / })).toBeVisible();
	await page.getByRole("link", { name: "Administración" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.getByRole("navigation").getByRole("link", { name: "Dominios" }).first().click();
	await expect(page).toHaveURL(/\/consola/);
	await context.close();
});

test("F17-H2 la consola está en el menú de la cuenta de quien administra un dominio, y solo de esa persona", async ({ browser, problemas }) => {
	test.setTimeout(120_000);
	for (const [cuenta, visible] of [[ANA, true], [SUPER, true], [CARLA, false]] as const) {
		const { context, page } = await abrir(browser, cuenta);
		vigilar(page, problemas);
		await page.goto("/inbox");
		await page.getByRole("button", { name: "Abrir menú de la cuenta" }).click();
		await expect(page.getByRole("button", { name: "Cerrar sesión" }).last()).toBeVisible();
		const enlace = page.getByRole("link", { name: "Consola de dominios" });
		await expect(enlace).toHaveCount(visible ? 1 : 0);
		if (visible) {
			await enlace.click();
			await expect(page.getByRole("heading", { name: /^Registros DNS de / })).toBeVisible();
		}
		await context.close();
	}
});

test("F17-H3 eliminar un dominio lo programa y se puede conservar", async ({ browser, problemas }) => {
	const { context, page } = await abrir(browser, SUPER);
	vigilar(page, problemas);
	await page.goto(`/consola?d=${TEMPORAL}`);
	await page.getByRole("button", { name: `Acciones de ${TEMPORAL}` }).click();
	await page.screenshot({ path: test.info().outputPath("acciones.png") });
	await page.getByRole("menuitem", { name: "Quitar dominio" }).click();
	await page.locator("#remove-confirm").fill(TEMPORAL);
	await page.screenshot({ path: test.info().outputPath("eliminar.png") });
	await page.getByRole("dialog").getByRole("button", { name: "Programar eliminación" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	const conservar = page.getByRole("button", { name: "Conservar dominio" });
	await expect(conservar).toBeVisible();
	expect(sql(`select count(*) from domain_deletions where domain_id='${id.dominio(TEMPORAL)}'`)).toBe("1");
	await conservar.click();
	await expect(conservar).toHaveCount(0);
	expect(sql(`select count(*) from domain_deletions where domain_id='${id.dominio(TEMPORAL)}'`)).toBe("0");
	await context.close();
});

test("F17-H4 elegir el dominio principal", async ({ browser, problemas }) => {
	const { context, page } = await abrir(browser, SUPER);
	vigilar(page, problemas);
	await page.goto(`/consola?d=${DOM_A}`);
	await page.getByRole("button", { name: `Acciones de ${DOM_A}` }).click();
	await page.getByRole("menuitem", { name: "Usar como dominio principal" }).click();
	// Sin tocar el correo de acceso.
	await page.getByRole("dialog").getByRole("button").filter({ hasNotText: /Cancelar|Cerrar/ }).first().click();
	await expect.poll(() => sql(`select domain_id from primary_domain`)).toBe(id.dominio(DOM_A));
	await context.close();
});

test("F17-E1 si SendGrid no terminó el alta, se avisa y no se muestran registros de ejemplo", async ({ browser, problemas }) => {
	const { context, page } = await abrir(browser, SUPER);
	vigilar(page, problemas);
	await page.route("**/api/domains/*/sendgrid", async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		Object.assign(body.sendgrid, { mode: "api", sgDomainAuthId: null, parseConfigured: false, lastError: "SendGrid respondió 403" });
		await route.fulfill({ response, json: body });
	});
	await page.goto(`/consola?d=${TEMPORAL}`);
	await expect(page.getByText(/SendGrid no terminó de dar de alta/)).toBeVisible();
	await expect(page.getByText("SendGrid respondió 403")).toBeVisible();
	await expect(page.getByText("mx.sendgrid.net").first()).toBeVisible();
	await expect(page.getByText("CLAVE-PUBLICA")).toHaveCount(0);
	expect(await revisarA11y(page, "/consola (alta incompleta)")).toEqual([]);
	await page.screenshot({ path: test.info().outputPath("incompleta.png") });
	await context.close();
});

test("F17-E2 si falla la carga del dominio, se dice y se puede reintentar", async ({ browser }) => {
	const { context, page } = await abrir(browser, SUPER);
	let fallar = true;
	await page.route("**/api/domains/*/mailboxes", (route) => fallar ? route.fulfill({ status: 500, json: { error: "Falla de prueba" } }) : route.continue());
	await page.goto(`/consola?d=${DOM_A}`);
	await expect(page.getByRole("alert").filter({ hasText: "Falla de prueba" })).toBeVisible();
	fallar = false;
	await page.getByRole("button", { name: "Reintentar" }).click();
	await expect(page.getByText(ANA.email).first()).toBeVisible();
	await context.close();
});

test("F17-N1 el admin de un dominio no ve eliminar ni principal", async ({ browser, problemas }) => {
	const { context, page } = await abrir(browser, ANA);
	vigilar(page, problemas);
	await page.goto("/consola");
	await expect(page.getByRole("heading", { name: `Registros DNS de ${DOM_A}` })).toBeVisible();
	await expect(page.getByRole("button", { name: /^Acciones de / })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Administración" })).toHaveCount(0);
	await context.close();
});

test("F17-M1 la consola en el teléfono no se desborda", async ({ browser, problemas }) => {
	const { context, page } = await abrir(browser, SUPER, { width: 390, height: 844 });
	vigilar(page, problemas);
	await page.goto(`/consola?d=${DOM_A}`);
	await expect(page.getByText(ANA.email).first()).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await page.screenshot({ path: test.info().outputPath("movil.png") });
	await context.close();
});
