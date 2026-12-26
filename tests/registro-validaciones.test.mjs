import assert from "node:assert/strict";
import test from "node:test";
import { bundle } from "./helpers/plugin-bundle.mjs";

// Solo las reglas puras del alta pública (/registro); el flujo completo está en tests/multidominio/registro.e2e.mjs.
const { validarDominio, validarPlan, validarClave, isRegistroAbierto, RegistroError } = await bundle("registro", `
	export { validarDominio, validarPlan, validarClave, isRegistroAbierto, RegistroError } from "./src/lib/multidominio/registro.ts";
`);

const codigo = (fn) => { try { fn(); } catch (error) { assert.ok(error instanceof RegistroError); return error.code; } return null; };

test("el dominio se limpia y se valida", () => {
	assert.equal(validarDominio("https://www.Spacio.LAT/contacto"), "spacio.lat");
	assert.equal(validarDominio("cartelera.digital."), "cartelera.digital");
	for (const malo of ["", "localhost", "sin-punto", "a b.com", "x@y.com", "-mal.com"]) assert.equal(codigo(() => validarDominio(malo)), "DOMINIO_INVALIDO", malo);
});

test("no se pueden dar de alta el dominio del producto ni correos gratuitos", () => {
	for (const reservado of ["minube.biz", "app.minube.biz", "gmail.com", "hotmail.com", "outlook.com", "example.com"]) {
		assert.equal(codigo(() => validarDominio(reservado)), "DOMINIO_RESERVADO", reservado);
	}
});

test("solo los tres planes de la landing", () => {
	assert.equal(validarPlan("Equipo"), "equipo");
	assert.equal(validarPlan("agencia"), "agencia");
	assert.equal(codigo(() => validarPlan("gratis")), "PLAN_INVALIDO");
});

test("la contraseña pide 10 caracteres con letras y números", () => {
	assert.equal(codigo(() => validarClave("Clave-Segura-2026")), null);
	for (const debil of ["corta1", "soloLetrasLargas", "1234567890123"]) assert.equal(codigo(() => validarClave(debil)), "CLAVE_DEBIL", debil);
});

test("el registro está cerrado salvo REGISTRO_PUBLICO=1", () => {
	const previo = process.env.REGISTRO_PUBLICO;
	delete process.env.REGISTRO_PUBLICO;
	try {
		assert.equal(isRegistroAbierto({}), false);
		assert.equal(isRegistroAbierto({ REGISTRO_PUBLICO: "0" }), false);
		assert.equal(isRegistroAbierto({ REGISTRO_PUBLICO: "1" }), true);
	} finally {
		if (previo !== undefined) process.env.REGISTRO_PUBLICO = previo;
	}
});
