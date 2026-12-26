/**
 * F18: el admin crea una cuenta, la persona recibe su acceso, elige su contraseña y entra.
 * Necesita APP_URL en .env.local y el SendGrid simulado.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, revisarA11y, test, vigilar } from "./guardia";
import { ANA, BETO, CARLA, cookiesDe, DOM_A, DOM_B, id, prepararMundo, SENDGRID_LOG, sesion, sql, SUPER } from "./mundo";

test.beforeAll(prepararMundo);

function enviosA(email: string): string[] {
	if (!existsSync(SENDGRID_LOG)) return [];
	return readFileSync(SENDGRID_LOG, "utf8").split("\n").filter((line) => line.includes(`"email":"${email}"`));
}

const enlaceDe = (texto: string) => texto.match(/http:\/\/localhost:3000(\/activar\?token=[\w-]+)/)![1];

test("F18-H1 invitación: la cuenta se crea, llega el correo y la persona entra a su bandeja", async ({ browser, problemas }) => {
	test.setTimeout(180_000);
	const sufijo = randomUUID().slice(0, 6);
	const direccion = `ana-${sufijo}@${DOM_B}`;
	const personal = `ana-${sufijo}@example.com`;

	const admin = await browser.newContext({ storageState: await cookiesDe(BETO), locale: "es-ES", viewport: { width: 1280, height: 900 } });
	const consola = await admin.newPage();
	vigilar(consola, problemas);
	await consola.goto("/consola");
	await consola.getByRole("button", { name: "Nuevo buzón" }).click({ timeout: 120_000 });
	await consola.getByLabel("Dirección").fill(`ana-${sufijo}`);
	await consola.getByLabel("Nombre de la persona").fill("Ana Nueva");
	await consola.getByLabel("Correo personal (opcional)").fill(personal);
	await expect(consola.getByLabel("Contraseña inicial")).toHaveCount(0);
	if (process.env.CAPTURAS) await consola.screenshot({ path: `${process.env.CAPTURAS}/01-crear.png` });
	await consola.getByRole("button", { name: "Crear buzón" }).click();
	const dialogo = consola.getByRole("dialog", { name: "Cuenta creada" });
	await expect(dialogo).toContainText("Le enviamos los datos de acceso a a•••@example.com");
	const mensaje = await dialogo.getByTestId("mensaje-acceso").innerText();
	expect(mensaje).toContain(direccion);
	await expect(dialogo.getByRole("link", { name: "Enviar por WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
	expect(await revisarA11y(consola, "cuenta creada")).toEqual([]);
	if (process.env.CAPTURAS) await consola.screenshot({ path: `${process.env.CAPTURAS}/02-creada.png` });
	await dialogo.getByRole("button", { name: "Listo" }).click();
	await expect(consola.getByRole("row", { name: new RegExp(direccion) })).toContainText("Aún no ha entrado");
	if (process.env.CAPTURAS) await consola.screenshot({ path: `${process.env.CAPTURAS}/03-tabla.png`, fullPage: true });

	await expect.poll(() => enviosA(personal).length, { timeout: 20_000 }).toBe(1);
	expect(enviosA(personal)[0]).toContain("/activar?token=");

	const persona = await browser.newContext({ locale: "es-ES", viewport: { width: 390, height: 844 } });
	const pagina = await persona.newPage();
	vigilar(pagina, problemas);
	await pagina.goto(enlaceDe(mensaje));
	await expect(pagina.getByRole("heading", { name: "Hola, Ana Nueva" })).toBeVisible({ timeout: 60_000 });
	await expect(pagina.getByText(direccion)).toBeVisible();
	expect(await revisarA11y(pagina, "/activar")).toEqual([]);
	if (process.env.CAPTURAS) await pagina.screenshot({ path: `${process.env.CAPTURAS}/04-activar.png` });
	await pagina.getByLabel("Contraseña", { exact: true }).fill("Clave-De-Ana-1");
	await pagina.getByLabel("Repite la contraseña").fill("Clave-De-Ana-1");
	await pagina.getByRole("button", { name: "Guardar y entrar" }).click();
	await expect(pagina).toHaveURL(/\/inbox/, { timeout: 90_000 });
	if (process.env.CAPTURAS) { await pagina.waitForTimeout(4000); await pagina.screenshot({ path: `${process.env.CAPTURAS}/05-bandeja.png` }); }
	expect(sql(`select last_sign_in_at is not null from users where email='${direccion}'`)).toBe("t");

	// El enlace sirve una sola vez.
	const otra = await browser.newContext({ locale: "es-ES" });
	const repetida = await otra.newPage();
	await repetida.goto(enlaceDe(mensaje));
	await expect(repetida.getByRole("heading", { name: "Este enlace ya no sirve" })).toBeVisible({ timeout: 60_000 });
	await Promise.all([admin.close(), persona.close(), otra.close()]);
});

test("F18-H2 reenviar el acceso anula el enlace anterior", async ({ request }) => {
	const beto = await sesion(BETO);
	const sufijo = randomUUID().slice(0, 6);
	const creado = await beto.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, { data: { localPart: `re-${sufijo}`, type: "personal", account: { name: "Rosa" } } });
	expect(creado.status(), await creado.text()).toBe(201);
	const primero = (await creado.json()).access;
	expect(primero.sentTo).toBeNull();
	const ruta = `/api/domains/${id.dominio(DOM_B)}/members/${id.cuenta(`re-${sufijo}@${DOM_B}`)}/access`;
	const sinCorreo = await beto.post(ruta, { data: { send: true } });
	expect(sinCorreo.status()).toBe(422);
	const segundo = await beto.post(ruta, { data: { send: true, email: `rosa-${sufijo}@example.com` } });
	expect(segundo.status(), await segundo.text()).toBe(200);
	expect(enviosA(`rosa-${sufijo}@example.com`)).toHaveLength(1);
	const confirmar = (texto: string) => request.post("/api/auth/password-reset/confirm", { data: { token: enlaceDe(texto).split("token=")[1], password: "Clave-De-Rosa-1" } });
	expect((await confirmar(primero.message)).status()).toBe(400);
	expect((await confirmar((await segundo.json()).access.message)).status()).toBe(200);
});

test("F18-N1 nadie genera el acceso de una cuenta que no le toca", async () => {
	const ana = await sesion(ANA);
	const beto = await sesion(BETO);
	const carla = await sesion(CARLA);
	const sebas = await sesion(SUPER);
	const pedir = async (ctx: typeof ana, dominio: string, email: string) => (await ctx.post(`/api/domains/${id.dominio(dominio)}/members/${id.cuenta(email)}/access`, { data: { send: false } })).status();
	expect(await pedir(ana, DOM_B, CARLA.email)).toBe(404); // otro dominio
	expect(await pedir(ana, DOM_A, CARLA.email)).toBe(404); // cuenta de otro dominio desde el suyo
	expect(await pedir(carla, DOM_B, BETO.email)).toBe(404); // usuaria sin rol de admin
	expect(await pedir(sebas, DOM_B, SUPER.email)).toBe(404); // nunca a un superadmin
	// Una cuenta de B que además está en A: el admin de B solo ya no puede.
	const sufijo = randomUUID().slice(0, 6);
	const email = `dos-${sufijo}@${DOM_B}`;
	await beto.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, { data: { localPart: `dos-${sufijo}`, type: "personal", account: { name: "Dos" } } });
	expect(await pedir(beto, DOM_B, email)).toBe(200);
	expect((await sebas.post(`/api/domains/${id.dominio(DOM_A)}/members`, { data: { email } })).status()).toBeLessThan(300);
	expect(await pedir(beto, DOM_B, email)).toBe(404);
	expect(await pedir(ana, DOM_A, email)).toBe(404);
	expect(await pedir(sebas, DOM_B, email)).toBe(200);
});

test("F18-E1 una cuenta con buzón pero sin membresía: el superadmin le envía el acceso, el admin del dominio no", async ({ browser, problemas }) => {
	const beto = await sesion(BETO);
	const sebas = await sesion(SUPER);
	const sufijo = randomUUID().slice(0, 6);
	const email = `vieja-${sufijo}@${DOM_B}`;
	await beto.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, { data: { localPart: `vieja-${sufijo}`, type: "personal", account: { name: "Cuenta Vieja" } } });
	const cuenta = id.cuenta(email);
	sql(`delete from domain_memberships where user_id='${cuenta}'`);
	sql(`update users set home_domain_id=null where id='${cuenta}'`);
	const ruta = `/api/domains/${id.dominio(DOM_B)}/members/${cuenta}/access`;
	expect((await beto.post(ruta, { data: { send: false } })).status()).toBe(404);
	expect((await sebas.post(ruta, { data: { send: false } })).status()).toBe(200);
	// No es miembro: no sale en «Personas», pero sí tiene el botón en su buzón.
	const { members } = await (await sebas.get(`/api/domains/${id.dominio(DOM_B)}/admins`)).json();
	expect(members.some((member: { userId: string }) => member.userId === cuenta)).toBe(false);
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES" });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto(`/consola?d=${DOM_B}`);
	await page.getByRole("button", { name: `Enviar acceso a ${email}` }).click({ timeout: 60_000 });
	await page.getByRole("button", { name: "Solo generar el mensaje" }).click();
	await expect(page.getByTestId("mensaje-acceso")).toContainText(email);
	await context.close();
});
