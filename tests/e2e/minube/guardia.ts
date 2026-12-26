/**
 * Fixture común: cada página falla la prueba si hay errores de consola o respuestas 5xx,
 * y `revisarA11y` corre axe (WCAG 2 A/AA) y falla con lo serio o crítico.
 */
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

type Problemas = string[];

/** Anota errores de consola, excepciones y respuestas 5xx de una página. */
export function vigilar(page: Page, problemas: Problemas) {
	page.on("console", (message) => {
		if (message.type() !== "error") return;
		const text = message.text();
		if (/favicon|Download the React DevTools/i.test(text)) return;
		// Las respuestas 4xx esperadas (409 de un duplicado) las registra el navegador; los 5xx se vigilan aparte.
		if (/Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
		problemas.push(`consola: ${text}`);
	});
	page.on("pageerror", (error) => problemas.push(`pageerror: ${error.message}`));
	page.on("response", (response) => {
		if (response.status() >= 500) problemas.push(`${response.status()} ${response.request().method()} ${response.url()}`);
	});
}

/** `problemas` falla la prueba al final si alguna página vigilada tuvo errores. */
export const test = base.extend<{ problemas: Problemas }>({
	problemas: async ({}, use) => {
		const problemas: Problemas = [];
		await use(problemas);
		expect(problemas, problemas.join("\n")).toEqual([]);
	},
	page: async ({ page, problemas }, use) => {
		vigilar(page, problemas);
		await use(page);
	},
});

export { expect };

export async function revisarA11y(page: Page, nombre: string) {
	// La pantalla de carga aparece con un fundido de 300 ms: medir el contraste a mitad del fundido
	// da textos «grises» que no existen. Se espera a que termine.
	await page.waitForFunction(() => !document.querySelector("[data-content-hidden]"), undefined, { timeout: 15_000 }).catch(() => {});
	await page.waitForTimeout(400);
	const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
	const graves = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	const resumen = graves.map((v) => `${nombre}: [${v.impact}] ${v.id} (${v.nodes.length}) ${v.help}`);
	return resumen;
}
