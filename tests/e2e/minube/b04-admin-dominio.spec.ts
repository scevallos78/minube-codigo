/**
 * B-04: el admin de dominio gestiona los buzones de su dominio (alias y ajustes)
 * y no los de otro dominio. Una usuaria sin rol de admin no crea direcciones nuevas.
 */
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { ANA, BETO, CARLA, DOM_A, DOM_B, id, prepararMundo, sesion, sql } from "./mundo";

test.beforeAll(prepararMundo);

const local = () => `alias-${randomUUID().slice(0, 6)}`;

test("B04-H1 la admin de cartelera.digital crea y borra un alias de su buzón", async () => {
	const ana = await sesion(ANA);
	const buzon = id.buzon(ANA.email);
	const lista = await ana.get(`/api/mailboxes/${buzon}/aliases`);
	expect(lista.status(), await lista.text()).toBe(200);
	expect((await lista.json()).availableDomains.map((d: { hostname: string }) => d.hostname)).toEqual([DOM_A]);
	const creado = await ana.post(`/api/mailboxes/${buzon}/aliases`, { data: { localPart: local(), domainId: id.dominio(DOM_A) } });
	expect(creado.status(), await creado.text()).toBe(200);
	const [alias] = (await creado.json()).aliases;
	expect((await ana.delete(`/api/mailboxes/${buzon}/aliases?aliasId=${alias.id}`)).status()).toBe(200);
});

test("B04-H2 el admin de spacio.lat configura el buzón compartido soporte@", async () => {
	const beto = await sesion(BETO);
	const soporte = id.buzon(`soporte@${DOM_B}`);
	const nombre = `Soporte ${randomUUID().slice(0, 4)}`;
	const respuesta = await beto.patch(`/api/mailboxes/${soporte}`, { data: { displayName: nombre } });
	expect(respuesta.status(), await respuesta.text()).toBe(200);
	expect(sql(`select display_name from mailboxes where id='${soporte}'`)).toBe(nombre);
	const alias = await beto.post(`/api/mailboxes/${soporte}/aliases`, { data: { localPart: local(), domainId: id.dominio(DOM_B) } });
	expect(alias.status(), await alias.text()).toBe(200);
});

test("B04-N1 el admin de otro dominio no toca soporte@spacio.lat", async () => {
	const ana = await sesion(ANA);
	const soporte = id.buzon(`soporte@${DOM_B}`);
	expect((await ana.get(`/api/mailboxes/${soporte}/aliases`)).status()).toBe(404);
	expect((await ana.post(`/api/mailboxes/${soporte}/aliases`, { data: { localPart: local(), domainId: id.dominio(DOM_B) } })).status()).toBe(404);
	expect((await ana.patch(`/api/mailboxes/${soporte}`, { data: { displayName: "Intruso" } })).status()).toBeGreaterThanOrEqual(400);
	expect(sql(`select display_name from mailboxes where id='${soporte}'`)).not.toBe("Intruso");
});

test("B04-N2 una usuaria sin rol de admin no crea direcciones nuevas", async () => {
	const carla = await sesion(CARLA);
	const respuesta = await carla.post(`/api/mailboxes/${id.buzon(CARLA.email)}/aliases`, { data: { localPart: local(), domainId: id.dominio(DOM_B) } });
	expect(respuesta.status()).toBe(404);
});
