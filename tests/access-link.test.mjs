import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["src/lib/multidominio/access-link-utils.ts"], bundle: true, write: false, format: "esm", platform: "node", tsconfig: "tsconfig.json" });
const { buildAccessEmail, buildAccessMessage, buildPasswordMessage, canIssueAccessLink, maskEmail } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const input = { name: "Ana <b>", email: "ana@spacio.lat", link: "https://app.example/activar?token=prt_1", loginUrl: "https://app.example/login", appName: "minube.biz", firstTime: true };

test("el mensaje lleva la dirección, el enlace y dónde entrar", () => {
	const text = buildAccessMessage(input);
	for (const part of [input.email, input.link, input.loginUrl, "7 días"]) assert.ok(text.includes(part), part);
	assert.ok(buildAccessMessage({ ...input, firstTime: false }).includes("24 horas"));
});

test("el correo escapa el nombre", () => {
	const { html } = buildAccessEmail(input);
	assert.ok(html.includes("Ana &lt;b&gt;"));
	assert.ok(!html.includes("Ana <b>"));
});

test("con contraseña puesta por el admin el mensaje no lleva enlace", () => {
	assert.ok(!buildPasswordMessage(input).includes("token="));
});

test("la dirección de envío sale oculta", () => {
	assert.equal(maskEmail("ana@gmail.com"), "a•••@gmail.com");
	assert.equal(maskEmail("mal"), "•••");
});

test("quién puede generar el enlace de otra cuenta", () => {
	const superadmin = { superadmin: true, adminOf: [] };
	const adminA = { superadmin: false, adminOf: ["A"] };
	const deA = { role: "user", homeDomainId: "A", domainIds: ["A"] };
	assert.equal(canIssueAccessLink(adminA, "A", deA), true);
	assert.equal(canIssueAccessLink(superadmin, "A", deA), true);
	// También es miembro de B: el admin de A entraría a datos de B.
	assert.equal(canIssueAccessLink(adminA, "A", { ...deA, domainIds: ["A", "B"] }), false);
	assert.equal(canIssueAccessLink({ superadmin: false, adminOf: ["A", "B"] }, "A", { ...deA, domainIds: ["A", "B"] }), true);
	// Nació en B y la sumaron a A.
	assert.equal(canIssueAccessLink(adminA, "A", { role: "user", homeDomainId: "B", domainIds: ["A"] }), false);
	// No es miembro del dominio, o es superadmin.
	assert.equal(canIssueAccessLink(superadmin, "A", { ...deA, domainIds: ["B"] }), false);
	assert.equal(canIssueAccessLink(superadmin, "A", { ...deA, role: "admin" }), false);
});
