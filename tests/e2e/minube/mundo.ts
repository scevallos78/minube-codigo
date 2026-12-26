/**
 * Datos de prueba de minube.biz para las specs de Playwright (F06).
 * Contra el entorno local de docs/minube-local.md: Supabase local, SendGrid simulado y la app en :3000.
 * Todo es idempotente: se puede correr la suite varias veces sobre la misma base.
 *
 *   PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test tests/e2e/minube --trace off
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { request, type APIRequestContext, type APIResponse } from "@playwright/test";

export const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
export const DB = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
export const ENTRADA = process.env.ENTRADA_URL ?? "http://127.0.0.1:54321/functions/v1/entrada";
export const TOKEN = process.env.INBOUND_URL_TOKEN ?? "token-local";
export const SENDGRID_LOG = process.env.SENDGRID_LOG ?? "/tmp/sendgrid-simulado.jsonl";

if (!/127\.0\.0\.1|localhost/.test(DB)) throw new Error("Las pruebas solo corren contra una base local");

/** Las personas del mundo de prueba. A = cartelera.digital, B = spacio.lat. */
export const SUPER = { email: "sebas@minube.biz", password: "Clave-Segura-2026" };
export const ANA = { email: "ventas@cartelera.digital", password: "Otra-Clave-2026", localPart: "ventas", name: "Ana Ventas" }; // admin de A
export const BETO = { email: "beto@spacio.lat", password: "Clave-Beto-2026", localPart: "beto", name: "Beto" }; // admin de B
export const CARLA = { email: "carla@spacio.lat", password: "Clave-Carla-2026", localPart: "carla", name: "Carla" }; // usuaria de B
export const DOM_A = "cartelera.digital";
export const DOM_B = "spacio.lat";

export function sql(query: string): string {
	return execFileSync("psql", [DB, "-Atc", query], { encoding: "utf8" }).trim();
}

type Estado = Awaited<ReturnType<APIRequestContext["storageState"]>>;
const SESIONES = "/tmp/minube-e2e-sesiones.json";
const sesiones: Record<string, Estado> = existsSync(SESIONES) ? JSON.parse(readFileSync(SESIONES, "utf8")) : {};

/** Sesión de una cuenta. Se reutiliza entre pruebas: el login tiene límite de intentos (429). */
export async function sesion(cuenta: { email: string; password: string }): Promise<APIRequestContext> {
	const guardada = sesiones[cuenta.email];
	if (guardada) {
		const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE }, storageState: guardada });
		if ((await ctx.get("/api/me/domains")).status() === 200) return ctx;
		await ctx.dispose();
	}
	const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
	const response = await ctx.post("/api/auth/login", { data: { email: cuenta.email, password: cuenta.password } });
	if (response.status() !== 200) throw new Error(`login de ${cuenta.email}: ${response.status()} ${await response.text()}`);
	sesiones[cuenta.email] = await ctx.storageState();
	writeFileSync(SESIONES, JSON.stringify(sesiones));
	return ctx;
}

/** Cookies de sesión para un contexto de navegador. */
export async function cookiesDe(cuenta: { email: string; password: string }) {
	const ctx = await sesion(cuenta);
	const state = await ctx.storageState();
	await ctx.dispose();
	return state;
}

async function ok(response: APIResponse, allowed: number[], label: string) {
	if (!allowed.includes(response.status())) throw new Error(`${label}: ${response.status()} ${await response.text()}`);
}

export const id = {
	dominio: (hostname: string) => sql(`select id from domains where hostname='${hostname}'`),
	cuenta: (email: string) => sql(`select id from users where email='${email}'`),
	buzon: (address: string) => {
		const [local, host] = address.split("@");
		return sql(`select m.id from mailboxes m join domains d on d.id=m.domain_id where m.local_part='${local}' and d.hostname='${host}'`);
	},
};

/** Superadmin + dos dominios verificados, cada uno con su admin, una usuaria en B y un buzón compartido en B. */
export async function prepararMundo() {
	const setup = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
	await ok(await setup.post("/api/auth/register", {
		data: { domain: "minube.biz", username: "sebas", password: SUPER.password, name: "Sebas", skipDns: true, resetEmail: "r@example.com" },
	}), [200, 403], "instalación");
	await setup.dispose();

	const sebas = await sesion(SUPER);
	for (const hostname of [DOM_A, DOM_B]) {
		if (!id.dominio(hostname)) await ok(await sebas.post("/api/domains", { data: { hostname } }), [200], `agregar ${hostname}`);
		await ok(await sebas.post(`/api/domains/${id.dominio(hostname)}/verify`), [200], `verificar ${hostname}`);
	}
	for (const [dom, persona] of [[DOM_A, ANA], [DOM_B, BETO], [DOM_B, CARLA]] as const) {
		if (!id.buzon(persona.email)) {
			await ok(await sebas.post(`/api/domains/${id.dominio(dom)}/mailboxes`, {
				data: { localPart: persona.localPart, type: "personal", account: { name: persona.name, password: persona.password } },
			}), [201], `buzón ${persona.email}`);
		}
	}
	if (!id.buzon(`soporte@${DOM_B}`)) {
		await ok(await sebas.post(`/api/domains/${id.dominio(DOM_B)}/mailboxes`, { data: { localPart: "soporte", type: "shared" } }), [201], "buzón soporte");
	}
	await ok(await sebas.post(`/api/domains/${id.dominio(DOM_A)}/admins`, { data: { userId: id.cuenta(ANA.email) } }), [200], "admin A");
	await ok(await sebas.post(`/api/domains/${id.dominio(DOM_B)}/admins`, { data: { userId: id.cuenta(BETO.email) } }), [200], "admin B");
	await sebas.dispose();
}

/** Un POST como el de SendGrid Inbound Parse (modo raw) a la Edge Function `entrada`. */
export async function entrante(input: {
	to: string;
	subject?: string;
	from?: string;
	fromName?: string;
	messageId?: string;
	date?: string;
	html?: string;
	text?: string;
	adjuntoBytes?: number;
	extraHeaders?: string[];
	token?: string;
}): Promise<{ status: number; body: string; messageId: string }> {
	const from = input.from ?? "cliente@example.com";
	const messageId = input.messageId ?? `<${randomUUID()}@example.com>`;
	const boundary = `mime-${randomUUID()}`;
	const lines = [
		`From: ${input.fromName ?? "Cliente"} <${from}>`,
		`To: <${input.to}>`,
		`Subject: ${input.subject ?? "Consulta"}`,
		`Message-ID: ${messageId}`,
		`Date: ${input.date ?? new Date().toUTCString()}`,
		...(input.extraHeaders ?? []),
		"MIME-Version: 1.0",
	];
	if (input.adjuntoBytes) {
		lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`, "Content-Type: text/plain; charset=utf-8", "",
			input.text ?? "Adjunto el archivo.", `--${boundary}`, "Content-Type: application/octet-stream",
			'Content-Disposition: attachment; filename="datos.bin"', "Content-Transfer-Encoding: base64", "",
			Buffer.alloc(input.adjuntoBytes, 7).toString("base64").replace(/.{76}/g, "$&\r\n"), `--${boundary}--`);
	} else if (input.html) {
		lines.push("Content-Type: text/html; charset=utf-8", "", input.html);
	} else {
		lines.push("Content-Type: text/plain; charset=utf-8", "", input.text ?? "Hola, ¿me pasan la lista de precios?");
	}
	const form = new FormData();
	form.set("envelope", JSON.stringify({ to: [input.to], from }));
	form.set("email", lines.join("\r\n"));
	const response = await fetch(`${ENTRADA}/${input.token ?? TOKEN}`, { method: "POST", body: form });
	return { status: response.status, body: await response.text(), messageId };
}

/** Espera a que una condición SQL devuelva algo (la cola se vacía en segundo plano). */
export async function esperarSql(query: string, timeoutMs = 30_000): Promise<string> {
	const start = Date.now();
	for (;;) {
		const value = sql(query);
		if (value && value !== "0") return value;
		if (Date.now() - start > timeoutMs) return value;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}

export const unico = (prefijo: string) => `${prefijo} ${randomUUID().slice(0, 8)}`;
