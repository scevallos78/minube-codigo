/**
 * F14 y F03: el admin del dominio A (Ana, cartelera.digital) no ve ni toca nada del dominio B (spacio.lat).
 * Las rutas de dominio responden 404 (no 403) para no revelar que B existe.
 */
import { expect, test } from "@playwright/test";
import { ANA, BETO, CARLA, DOM_A, DOM_B, entrante, esperarSql, id, prepararMundo, sesion, sql, unico } from "./mundo";

let secreto: string;

test.beforeAll(async () => {
	await prepararMundo();
	secreto = unico("Secreto de spacio");
	await entrante({ to: CARLA.email, subject: secreto });
	expect(await esperarSql(`select id from messages where subject='${secreto}'`)).not.toBe("");
});

test("F14-N1 rutas del dominio B responden 404 al admin de A", async () => {
	const ana = await sesion(ANA);
	const B = id.dominio(DOM_B);
	for (const path of [`/api/domains/${B}`, `/api/domains/${B}/admins`, `/api/domains/${B}/mailboxes`, `/api/domains/${B}/sendgrid`, `/api/domains/${B}/dns`]) {
		const response = await ana.get(path);
		expect(response.status(), path).toBe(404);
	}
	expect((await ana.post(`/api/domains/${B}/mailboxes`, { data: { localPart: "intruso", type: "shared" } })).status()).toBe(404);
	expect((await ana.post(`/api/domains/${B}/verify`)).status()).toBe(404);
	expect(sql(`select count(*) from mailboxes where local_part='intruso'`)).toBe("0");
});

test("F14-N2 el correo de B no aparece para el admin de A (lista, lectura, hilo, búsqueda)", async () => {
	const ana = await sesion(ANA);
	const buzonCarla = id.buzon(CARLA.email);
	const mensaje = sql(`select id from messages where subject='${secreto}'`);
	expect((await ana.get(`/api/messages?mailboxId=${buzonCarla}`)).status()).toBe(404);
	expect((await ana.get(`/api/messages/${mensaje}`)).status()).toBe(404);
	expect((await ana.get(`/api/messages/${mensaje}/thread`)).status()).toBe(404);
	for (const q of ["q", "search"]) {
		const body = await (await ana.get(`/api/messages?${q}=${encodeURIComponent(secreto)}`)).json();
		expect(JSON.stringify(body)).not.toContain(secreto);
	}
	expect((await ana.get(`/api/mailboxes/${buzonCarla}`)).status()).toBe(404);
});

test("F14-N3 los listados de A no mencionan el dominio B", async () => {
	const ana = await sesion(ANA);
	for (const path of ["/api/me/domains", "/api/domains", "/api/mailboxes", `/api/mailboxes/${id.buzon(ANA.email)}/aliases`]) {
		const text = await (await ana.get(path)).text();
		expect(text, path).not.toContain(DOM_B);
		expect(text, path).not.toContain(id.dominio(DOM_B));
	}
});

test("F14-N4 el admin de A no puede crear un alias en el dominio B", async () => {
	const ana = await sesion(ANA);
	const response = await ana.post(`/api/mailboxes/${id.buzon(ANA.email)}/aliases`, { data: { localPart: "pagos", domainId: id.dominio(DOM_B) } });
	expect(response.status()).toBe(404);
	expect(sql(`select count(*) from mailbox_aliases where local_part='pagos'`)).toBe("0");
});

test("F14-N5 no puede enviar desde un buzón de B ni suplantar su dirección", async () => {
	const ana = await sesion(ANA);
	const base = { to: ["cliente@example.com"], subject: "Suplantación", text: "hola" };
	expect((await ana.post("/api/send", { data: { ...base, from: CARLA.email, mailboxId: id.buzon(ANA.email) } })).status()).toBe(403);
	expect((await ana.post("/api/send", { data: { ...base, from: CARLA.email, mailboxId: id.buzon(CARLA.email) } })).status()).toBe(403);
});

test("F03-N1 solo el superadmin nombra admins; el admin de dominio no", async () => {
	const ana = await sesion(ANA);
	const beto = await sesion(BETO);
	expect((await ana.post(`/api/domains/${id.dominio(DOM_A)}/admins`, { data: { userId: id.cuenta(CARLA.email) } })).status()).toBe(403);
	expect((await beto.post(`/api/domains/${id.dominio(DOM_B)}/admins`, { data: { userId: id.cuenta(CARLA.email) } })).status()).toBe(403);
	expect(sql(`select role from domain_memberships where user_id='${id.cuenta(CARLA.email)}'`)).toBe("usuario");
});

test("F03-H1 el admin de dominio ve las personas de su dominio y nada más", async () => {
	const beto = await sesion(BETO);
	const body = await (await beto.get(`/api/domains/${id.dominio(DOM_B)}/admins`)).json();
	const correos = body.members.map((m: { email: string }) => m.email);
	expect(correos).toContain(CARLA.email);
	expect(correos.some((correo: string) => correo.endsWith(`@${DOM_A}`))).toBe(false);
	expect(body.canEdit).toBe(false);
});

test("F14-N6 las cuentas y la auditoría globales están cerradas al admin de dominio", async () => {
	const ana = await sesion(ANA);
	for (const path of ["/api/accounts", `/api/accounts/${id.cuenta(CARLA.email)}`, "/api/audit-logs"]) {
		expect((await ana.get(path)).status(), path).toBe(403);
	}
});

test("F14-N7 sin sesión las rutas de dominio responden 401", async ({ request }) => {
	for (const path of ["/api/me/domains", "/api/domains", `/api/domains/${id.dominio(DOM_A)}/mailboxes`]) {
		expect((await request.get(path)).status(), path).toBe(401);
	}
});
