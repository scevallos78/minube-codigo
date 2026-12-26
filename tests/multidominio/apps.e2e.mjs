// minube.biz: las apps de calendario, Drive y reservas abren sin errores para un usuario de dominio,
// y lo que crea queda con el domain_id de su dominio. Uso (tras rebanada.e2e.mjs): node tests/multidominio/apps.e2e.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.APP_URL ?? "http://localhost:3000";
const OUT = "/tmp/capturas-apps";
mkdirSync(OUT, { recursive: true });
const sql = (query) => execFileSync("psql", [process.env.DATABASE_URL, "-Atc", query], { encoding: "utf8" }).trim();

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome" });
const context = await browser.newContext({ locale: "es-ES" });
const login = await context.request.post(`${BASE}/api/auth/login`, { data: { email: "ventas@cartelera.digital", password: "Otra-Clave-2026" }, headers: { Origin: BASE } });
assert.equal(login.status(), 200);
const { token } = await login.json();
await context.addInitScript((value) => localStorage.setItem("mailflare-session-token", value), token);

// 1. Calendario: crear un evento por la API de la app (con la sesión del navegador).
const start = new Date(Date.now() + 86_400_000); start.setUTCHours(15, 0, 0, 0);
const created = await context.request.post(`${BASE}/api/calendar/events`, {
	headers: { Origin: BASE },
	data: { title: "Reunión de cartelera", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString(), timeZone: "America/Guayaquil" },
});
assert.ok(created.ok(), `crear evento: ${created.status()} ${await created.text()}`);
assert.equal(sql("select d.hostname from calendar_events e join domains d on d.id = e.domain_id where e.title = 'Reunión de cartelera'"), "cartelera.digital");

// 2. Cada pantalla abre sin errores de servidor ni de consola.
const page = await context.newPage();
const problems = [];
page.on("response", (response) => { if (response.url().includes("/api/") && response.status() >= 500) problems.push(`${response.status()} ${response.url()}`); });
page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
for (const [path, text] of [["/calendar", "Reunión de cartelera"], ["/drive", null], ["/booking", null]]) {
	await page.goto(`${BASE}${path}`, { timeout: 120_000 });
	await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => {});
	if (text) await page.getByText(text).first().waitFor({ timeout: 60_000 });
	await page.screenshot({ path: `${OUT}${path}.png`, fullPage: true });
	console.log(`${path} abierto`);
}
assert.deepEqual(problems, [], problems.join("\n"));
await browser.close();
console.log(`Apps OK. Capturas en ${OUT}`);
