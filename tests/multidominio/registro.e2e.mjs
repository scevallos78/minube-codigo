#!/usr/bin/env node
// Alta pública en /registro: una empresa nueva crea su cuenta con su dominio y el plan de la landing.
// Comprueba: plan desde ?plan=, cuenta con sesión, DNS a copiar, prueba de 30 días guardada, rol no
// superadmin, aislamiento (solo ve su dominio) y rechazos (dominio en uso, dominio gratuito, clave débil).
// Requiere Supabase local, scripts/local/dev.sh y REGISTRO_PUBLICO=1. Se puede repetir: usa un dominio nuevo cada vez.
// Uso: node tests/multidominio/registro.e2e.mjs [--chrome /usr/bin/google-chrome] [--out /tmp/capturas-registro]
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const DB = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const OUT = opt("out", "/tmp/capturas-registro");
mkdirSync(OUT, { recursive: true });
const sql = (query) => execFileSync("psql", [DB, "-Atc", query], { encoding: "utf8" }).trim();

const dominio = `spacio${Date.now().toString(36)}.lat`;
await fetch(`${BASE}/registro`, { signal: AbortSignal.timeout(300_000) }).catch(() => {});

const browser = await chromium.launch({ executablePath: opt("chrome", "/usr/bin/google-chrome"), args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: "es-ES" });
const page = await context.newPage();
const errores = [];
page.on("pageerror", (error) => errores.push(error.message));

// 1. Llega desde el botón «Equipo» de la landing.
await page.goto(`${BASE}/registro?plan=equipo`);
await page.getByRole("heading", { name: "Prueba minube.biz 30 días gratis" }).waitFor({ timeout: 120_000 });
assert.ok(await page.getByRole("radio", { name: /Equipo/ }).isChecked(), "el plan Equipo viene marcado desde ?plan=");
// La página ya hidrató cuando el botón se habilita (consulta si el registro está abierto).
await page.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("Empezar mi prueba")); return b && !b.disabled; }, null, { timeout: 120_000 });
await page.screenshot({ path: `${OUT}/01-formulario.png`, fullPage: true });

// 2. Errores en español: dominio gratuito y clave débil.
const rechazo = async (data) => {
	const res = await context.request.post(`${BASE}/api/registro`, { headers: { Origin: BASE }, data: { domain: dominio, localPart: "lucia", name: "Lucía", password: "Clave-Segura-2026", plan: "empresa", acceptTerms: true, ...data } });
	return { status: res.status(), body: await res.json() };
};
let r = await rechazo({ domain: "gmail.com" });
assert.equal(r.status, 422); assert.equal(r.body.code, "DOMINIO_RESERVADO");
r = await rechazo({ password: "corta" });
assert.equal(r.status, 422); assert.equal(r.body.code, "CLAVE_DEBIL");
r = await rechazo({ acceptTerms: false });
assert.equal(r.status, 400);
r = await rechazo({ domain: "cartelera.digital" });
if (sql("select count(*) from domains where hostname = 'cartelera.digital'") === "1") { assert.equal(r.status, 409); assert.equal(r.body.code, "DOMINIO_EN_USO"); }

// 3. Alta completa en el navegador.
await page.getByLabel("Dominio de tu empresa").fill(`https://www.${dominio}/`);
await page.getByLabel("Tu nombre").fill("Lucía Paredes");
await page.getByLabel("Tu correo").fill("lucia");
const sufijo = await page.locator("span", { hasText: /^@/ }).first().textContent();
assert.equal(sufijo, `@${dominio}`, "muestra la dirección con el dominio limpio");
await page.getByLabel("Contraseña").fill("Clave-Segura-2026");
await page.getByRole("checkbox").check();
await page.getByRole("button", { name: "Empezar mi prueba gratis" }).click();
await page.getByRole("heading", { name: "Tu cuenta está lista" }).waitFor({ timeout: 60_000 });
assert.ok(await page.getByText(`lucia@${dominio}`).first().isVisible());
assert.ok((await page.getByRole("list", { name: "Registros DNS" }).getByRole("listitem").count()) >= 3, "muestra los registros DNS");
await page.screenshot({ path: `${OUT}/02-dns.png`, fullPage: true });

// 4. Base: plan, prueba, rol y membresía.
const fila = sql(`select s.plan, s.status, (s.trial_ends_at - extract(epoch from now())::bigint) / 86400, u.role, m.role
	from domain_subscriptions s join domains d on d.id = s.domain_id join users u on u.id = s.signup_user_id
	join domain_memberships m on m.user_id = u.id and m.domain_id = d.id where d.hostname = '${dominio}'`);
const [plan, estado, dias, rolUsuario, rolDominio] = fila.split("|");
assert.equal(plan, "equipo"); assert.equal(estado, "prueba"); assert.ok(Number(dias) >= 29, `prueba de 30 días (${dias})`);
assert.equal(rolUsuario, "user", "nunca superadmin"); assert.equal(rolDominio, "admin");
assert.equal(sql(`select count(*) from mailboxes m join domains d on d.id = m.domain_id where d.hostname = '${dominio}' and m.local_part = 'lucia'`), "1");

// 5. Consola: solo ve su dominio.
await page.getByRole("button", { name: "Ir a mi consola" }).click();
await page.waitForURL(/\/consola/, { timeout: 120_000 });
await page.getByText(`1 buzón en ${dominio}`).waitFor({ timeout: 120_000 });
const html = await page.content();
assert.ok(!html.includes("cartelera.digital"), "no ve dominios de otros clientes");
const dominios = await context.request.get(`${BASE}/api/domains`);
const lista = (await dominios.json()).domains?.map((d) => d.hostname) ?? [];
assert.deepEqual(lista, [dominio], `la API solo lista su dominio: ${lista}`);
await page.screenshot({ path: `${OUT}/03-consola.png`, fullPage: true });

// 6. El mismo dominio otra vez: rechazado.
r = await rechazo({ localPart: "otra" });
assert.equal(r.status, 409); assert.equal(r.body.code, "DOMINIO_EN_USO");

assert.deepEqual(errores, [], `errores de página: ${errores.join(" | ")}`);
await browser.close();
console.log(`Registro OK (${dominio}). Capturas en ${OUT}`);
