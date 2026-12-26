#!/usr/bin/env node
// Rebanada vertical en el navegador (hito 1): el superadmin agrega cartelera.digital, ve los DNS, verifica,
// crea ventas@cartelera.digital con su cuenta; llega un correo por la Edge Function de Supabase y la
// persona lo ve en su bandeja. Requiere Supabase local y scripts/local/dev.sh --reset.
// Uso: node tests/multidominio/rebanada.e2e.mjs [--chrome /usr/bin/google-chrome] [--out /tmp/capturas]
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const OUT = opt("out", "/tmp/capturas-rebanada");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: opt("chrome", "/usr/bin/google-chrome"), args: ["--no-sandbox"] });
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

async function login(context, email, password) {
	const response = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password }, headers: { Origin: BASE } });
	assert.equal(response.status(), 200, `login de ${email}: ${await response.text()}`);
}

// Calentar: en desarrollo, Next compila cada página la primera vez (puede tardar minutos).
for (const path of ["/consola", "/inbox", "/login"]) await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(300_000) }).catch(() => {});

// 0. Instalación: la cuenta del superadmin (el asistente /setup lo hace igual).
const setup = await browser.newContext();
const register = await setup.request.post(`${BASE}/api/auth/register`, {
	headers: { Origin: BASE },
	data: { domain: "minube.biz", username: "sebas", password: "Clave-Segura-2026", name: "Sebas", skipDns: true, resetEmail: "r@example.com" },
});
assert.ok([200, 403].includes(register.status()), await register.text());
await setup.close();

// 1. Superadmin: agrega cartelera.digital desde el selector de dominio.
const admin = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-ES" });
await login(admin, "sebas@minube.biz", "Clave-Segura-2026");
const page = await admin.newPage();
await page.goto(`${BASE}/consola`);
await page.getByRole("combobox").waitFor({ timeout: 120_000 }); // primera compilación en dev
await shot(page, "01-consola-superadmin");
await page.getByRole("combobox").click();
await page.getByRole("button", { name: "Agregar dominio" }).click();
await page.getByLabel("Dominio", { exact: true }).fill("cartelera.digital");
await page.getByRole("button", { name: "Agregar dominio" }).last().click();
await page.getByRole("heading", { name: "Registros DNS de cartelera.digital" }).waitFor();
await page.getByText("mx.sendgrid.net").first().waitFor();
await shot(page, "02-dns-cartelera");

// 2. Verificar (en local, con MULTIDOMINIO_DNS_SIMULADO=1, los registros se dan por publicados).
await page.getByRole("button", { name: "Verificar" }).click();
await page.getByText("Verificado", { exact: true }).waitFor();
await shot(page, "03-verificado");

// 3. Crear ventas@cartelera.digital con la cuenta de Ana; luego intentar repetirlo.
await page.getByRole("button", { name: "Nuevo buzón" }).click();
await page.getByLabel("Dirección").fill("ventas");
await page.getByLabel("Nombre de la persona").fill("Ana Ventas");
await page.getByLabel("Contraseña inicial").fill("Otra-Clave-2026");
await page.getByRole("button", { name: "Crear buzón" }).click();
await page.getByText("ventas@cartelera.digital").first().waitFor();
await page.getByRole("button", { name: "Nuevo buzón" }).click();
await page.getByLabel("Dirección").fill("ventas");
await page.getByLabel("Tipo").selectOption("shared");
await page.getByRole("button", { name: "Crear buzón" }).click();
await page.getByRole("alert").filter({ hasText: "ya existe" }).waitFor();
await shot(page, "04-buzon-creado-y-duplicado");

// 4. Llega un correo por SendGrid → Edge Function `entrada` → pgmq → drain.
execFileSync("node", ["scripts/local/simular-sendgrid.mjs", "--to", "ventas@cartelera.digital", "--subject", "Pedido 1042"], { stdio: "inherit" });

// 5. Ana entra y lo ve en su bandeja.
const ana = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-ES" });
await login(ana, "ventas@cartelera.digital", "Otra-Clave-2026");
const inbox = await ana.newPage();
await inbox.goto(`${BASE}/inbox`);
await inbox.waitForLoadState("networkidle");
await inbox.getByText("Pedido 1042").first().waitFor({ state: "visible", timeout: 60_000 });
await inbox.waitForTimeout(1500);
await shot(inbox, "05-bandeja-ana");

// 6. Ana no es admin: la consola no le muestra dominios.
await inbox.goto(`${BASE}/consola`);
await inbox.getByText("No administras ningún dominio").waitFor();
await shot(inbox, "06-consola-usuaria");

await browser.close();
console.log(`Rebanada OK. Capturas en ${OUT}`);
