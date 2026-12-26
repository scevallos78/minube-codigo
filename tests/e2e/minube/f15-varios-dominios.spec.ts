/**
 * F15: una misma cuenta en varios dominios. El superadmin suma a una persona de spacio.lat
 * a cartelera.digital como usuaria y le crea ahí un buzón personal con la MISMA cuenta.
 * Aislamiento: un admin de dominio no suma cuentas ni da buzón a quien no es de su dominio.
 */
import { randomUUID } from "node:crypto";
import { expect, revisarA11y, test, vigilar } from "./guardia";
import { ANA, BETO, CARLA, cookiesDe, DOM_A, DOM_B, id, prepararMundo, sesion, SUPER, sql } from "./mundo";

test.beforeAll(prepararMundo);

/** Una persona nueva en spacio.lat (cuenta propia), creada por el superadmin. */
async function personaDeB() {
	const local = `multi${randomUUID().slice(0, 6)}`;
	const cuenta = { email: `${local}@${DOM_B}`, password: "Clave-Multi-2026", local };
	const sebas = await sesion(SUPER);
	const creada = await sebas.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, {
		data: { localPart: local, type: "personal", account: { name: `Persona ${local}`, password: cuenta.password } },
	});
	expect(creada.status(), await creada.text()).toBe(201);
	return { ...cuenta, userId: id.cuenta(cuenta.email) };
}

test("F15-H1 una cuenta de spacio.lat recibe un buzón en cartelera.digital y entra a los dos con un solo login", async () => {
	const persona = await personaDeB();
	const sebas = await sesion(SUPER);
	const dominioA = id.dominio(DOM_A);
	const cuentasAntes = sql("select count(*) from users");

	const sumada = await sebas.post(`/api/domains/${dominioA}/members`, { data: { email: persona.email.toUpperCase() } });
	expect(sumada.status(), await sumada.text()).toBe(201);
	expect((await sumada.json()).member.role).toBe("usuario");
	const otraVez = await sebas.post(`/api/domains/${dominioA}/members`, { data: { email: persona.email } });
	expect((await otraVez.json()).alreadyMember).toBe(true);

	const buzon = await sebas.post(`/api/domains/${dominioA}/mailboxes`, { data: { localPart: persona.local, type: "personal", ownerUserId: persona.userId } });
	expect(buzon.status(), await buzon.text()).toBe(201);
	expect(sql("select count(*) from users")).toBe(cuentasAntes);
	expect(sql(`select user_id from mailboxes where id='${id.buzon(`${persona.local}@${DOM_A}`)}'`)).toBe(persona.userId);

	const yo = await sesion(persona);
	for (const direccion of [`${persona.local}@${DOM_B}`, `${persona.local}@${DOM_A}`]) {
		const lista = await yo.get(`/api/messages?mailboxId=${id.buzon(direccion)}`);
		expect(lista.status(), `${direccion}: ${await lista.text()}`).toBe(200);
	}
	const buzones = (await (await yo.get("/api/mailboxes")).json()).mailboxes.map((m: { localPart: string; hostname: string }) => `${m.localPart}@${m.hostname}`).sort();
	expect(buzones).toEqual([`${persona.local}@${DOM_A}`, `${persona.local}@${DOM_B}`]);
	// Es usuaria en cartelera.digital: no administra ese dominio.
	expect([403, 404]).toContain((await yo.get(`/api/domains/${dominioA}/mailboxes`)).status());
});

test("F15-N1 un admin de dominio no suma cuentas de otro dominio", async () => {
	const ana = await sesion(ANA);
	const respuesta = await ana.post(`/api/domains/${id.dominio(DOM_A)}/members`, { data: { email: CARLA.email } });
	expect(respuesta.status()).toBe(403);
	expect(sql(`select count(*) from domain_memberships where user_id='${id.cuenta(CARLA.email)}' and domain_id='${id.dominio(DOM_A)}'`)).toBe("0");
});

test("F15-N2 no se crea un buzón para alguien que no es miembro del dominio", async () => {
	const ana = await sesion(ANA);
	const local = `intruso${randomUUID().slice(0, 4)}`;
	const respuesta = await ana.post(`/api/domains/${id.dominio(DOM_A)}/mailboxes`, { data: { localPart: local, type: "personal", ownerUserId: id.cuenta(CARLA.email) } });
	expect(respuesta.status()).toBe(404);
	expect((await respuesta.json()).code).toBe("PERSONA_FUERA_DEL_DOMINIO");
	expect(sql(`select count(*) from mailboxes where local_part='${local}'`)).toBe("0");
	// Tampoco el superadmin salta esa regla, ni un admin de otro dominio entra a A.
	const sebas = await sesion(SUPER);
	expect((await sebas.post(`/api/domains/${id.dominio(DOM_A)}/mailboxes`, { data: { localPart: local, type: "personal", ownerUserId: id.cuenta(CARLA.email) } })).status()).toBe(404);
	const beto = await sesion(BETO);
	expect((await beto.post(`/api/domains/${id.dominio(DOM_A)}/mailboxes`, { data: { localPart: local, type: "personal", ownerUserId: id.cuenta(BETO.email) } })).status()).toBe(404);
});

test("F15-E1 sumar a quien ya es admin no le quita el rol; correo inexistente da 404", async () => {
	const sebas = await sesion(SUPER);
	const dominioA = id.dominio(DOM_A);
	const ana = await sebas.post(`/api/domains/${dominioA}/members`, { data: { email: ANA.email } });
	expect((await ana.json()).alreadyMember).toBe(true);
	expect(sql(`select role from domain_memberships where user_id='${id.cuenta(ANA.email)}' and domain_id='${dominioA}'`)).toBe("admin");
	expect((await sebas.post(`/api/domains/${dominioA}/members`, { data: { email: "nadie@ejemplo.invalid" } })).status()).toBe(404);
	expect((await sebas.post(`/api/domains/${dominioA}/mailboxes`, { data: { localPart: "x1", type: "personal", ownerUserId: id.cuenta(ANA.email), account: { name: "X", password: "Clave-Larga-2026" } } })).status()).toBe(400);
});

test("F15-H2 desde la consola: sumar la cuenta y crearle el buzón eligiéndola", async ({ browser, problemas }) => {
	test.setTimeout(180_000);
	const persona = await personaDeB();
	const context = await browser.newContext({ storageState: await cookiesDe(SUPER), locale: "es-ES", viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	vigilar(page, problemas);
	await page.goto(`/consola?d=${DOM_A}`);
	await expect(page.getByRole("heading", { name: `Registros DNS de ${DOM_A}` })).toBeVisible({ timeout: 120_000 });

	await page.getByLabel("Sumar una cuenta existente").fill(persona.email);
	await page.getByRole("button", { name: "Sumar como usuaria" }).click();
	await expect(page.getByText(persona.email, { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Nuevo buzón" }).click();
	await page.getByLabel("Dirección").fill(persona.local);
	await page.getByRole("combobox", { name: "Cuenta" }).click();
	await page.getByRole("option", { name: new RegExp(persona.email) }).click();
	await expect(page.getByLabel("Contraseña inicial")).toHaveCount(0);
	await revisarA11y(page);
	await page.getByRole("button", { name: "Crear buzón" }).click();
	await expect(page.getByText(`${persona.local}@${DOM_A}`).first()).toBeVisible();
	expect(sql(`select user_id from mailboxes where id='${id.buzon(`${persona.local}@${DOM_A}`)}'`)).toBe(persona.userId);
	await context.close();
});
