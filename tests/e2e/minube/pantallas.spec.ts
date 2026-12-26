/**
 * Recorrido de pantallas: cada una abre sin errores de consola ni 5xx, a ancho de escritorio y de móvil,
 * y se registra el resultado de axe (WCAG 2 AA, serio o crítico).
 */
import { expect, revisarA11y, test, vigilar } from "./guardia";
import { ANA, cookiesDe, prepararMundo, SUPER } from "./mundo";

test.beforeAll(prepararMundo);

const PANTALLAS: Array<[string, string]> = [
	["/inbox", "Bandeja"], ["/sent", "Enviados"], ["/spam", "Spam"], ["/trash", "Papelera"], ["/drafts", "Borradores"],
	["/calendar", "Calendario"], ["/drive", "Drive"], ["/booking", "Reservas"], ["/settings", "Ajustes"], ["/consola", "Consola"],
];

for (const [ancho, viewport] of [["escritorio", { width: 1280, height: 900 }], ["móvil", { width: 390, height: 844 }]] as const) {
	for (const [path, nombre] of PANTALLAS) {
		test(`${nombre} (${ancho}) abre sin errores`, async ({ browser, problemas }) => {
			test.setTimeout(150_000);
			const context = await browser.newContext({ storageState: await cookiesDe(ANA), locale: "es-ES", viewport });
			const page = await context.newPage();
			vigilar(page, problemas);
			await page.goto(path, { timeout: 120_000 });
			await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
			await page.screenshot({ path: test.info().outputPath(`${path.slice(1)}-${ancho}.png`), fullPage: true });
			const sinScrollHorizontal = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
			expect.soft(sinScrollHorizontal, "no debe haber scroll horizontal").toBe(true);
			if (ancho === "escritorio") {
				const a11y = await revisarA11y(page, path);
				test.info().annotations.push({ type: "axe", description: a11y.join("\n") || "sin violaciones graves" });
				expect.soft(a11y, a11y.join("\n")).toEqual([]);
			}
			await context.close();
		});
	}
}

test("Admin del superadmin: /admin abre sin errores", async ({ browser, problemas }) => {
	test.setTimeout(150_000);
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto("/admin", { timeout: 120_000 });
	await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
	await context.close();
});
