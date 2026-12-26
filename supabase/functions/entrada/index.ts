// Supabase Edge Function «entrada»: recibe SendGrid Inbound Parse (modo raw) y solo hace lo
// imprescindible antes de responder 200: verificar, guardar el cuerpo crudo y encolar.
// El correo se procesa después en Vercel (/api/internal/queue/drain). Ver replica/sendgrid-entrada.md.
//
// Regla de oro: responder 2xx solo después de guardar; ante un error nuestro, 5xx para que
// SendGrid reintente (hasta 3 días). El único 4xx es la firma o el token inválidos.
//
// Sin dependencias externas (arranque rápido, nada que descargar): la base se toca por una sola
// función SQL, api_entrada.registrar_entrada, que solo puede ejecutar service_role.
import { verificarFirma } from "./firma.ts";

const MAX_BYTES = 31 * 1024 * 1024; // SendGrid corta en 30 MB; margen por cabeceras multipart.

function env(name: string): string | undefined {
	const value = Deno.env.get(name);
	return value && value.trim() ? value.trim() : undefined;
}

/** Comparación en tiempo constante del token de la URL. */
function mismoToken(a: string, b: string): boolean {
	const x = new TextEncoder().encode(a);
	const y = new TextEncoder().encode(b);
	let diff = x.length ^ y.length;
	for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
	return diff === 0;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", data);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Registra la entrega y la encola en la misma transacción. Devuelve false si ya existía. */
async function registrar(id: string, hash: string, key: string, size: number): Promise<boolean> {
	const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY")!;
	const response = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/registrar_entrada`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${serviceKey}`,
			apikey: serviceKey,
			"Content-Type": "application/json",
			"Content-Profile": "api_entrada",
		},
		body: JSON.stringify({ p_id: id, p_hash: hash, p_key: key, p_size: size }),
	});
	if (!response.ok) throw new Error(`registrar_entrada respondió ${response.status}: ${await response.text()}`);
	return (await response.json()) === true;
}

// Se sube como octet-stream: Storage trataría multipart/form-data como un formulario de subida.
// El boundary se recupera luego de la primera línea del cuerpo.
async function guardarCrudo(key: string, body: Uint8Array): Promise<void> {
	const url = `${env("SUPABASE_URL")}/storage/v1/object/correo/${key}`;
	const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY")!;
	const response = await fetch(url, {
		method: "POST",
		headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/octet-stream", "x-upsert": "true" },
		body,
	});
	if (!response.ok) throw new Error(`Storage respondió ${response.status}: ${await response.text()}`);
}

function avisarDrain(): void {
	const url = env("DRAIN_URL");
	const secret = env("CRON_SECRET");
	if (!url || !secret) return;
	// Sin esperar: el correo aparece en segundos; si falla, pg_cron lo recoge en el siguiente tick.
	fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}` } }).catch(() => undefined);
}

Deno.serve(async (request) => {
	if (request.method !== "POST") return new Response("Método no permitido", { status: 405 });

	// 1. Token secreto en la URL: /functions/v1/entrada/<INBOUND_URL_TOKEN>
	const esperado = env("INBOUND_URL_TOKEN");
	const token = new URL(request.url).pathname.split("/").filter(Boolean).at(-1) ?? "";
	if (!esperado || !mismoToken(token, esperado)) return new Response("No autorizado", { status: 403 });

	const contentType = request.headers.get("content-type") ?? "";
	if (!contentType.toLowerCase().startsWith("multipart/form-data")) return new Response("Se espera multipart/form-data", { status: 415 });
	const body = new Uint8Array(await request.arrayBuffer());
	if (body.byteLength > MAX_BYTES) return new Response("Correo demasiado grande", { status: 413 });

	// 2. Firma ECDSA de SendGrid sobre timestamp + cuerpo crudo (obligatoria si hay clave pública).
	const clavePublica = env("SENDGRID_PARSE_PUBLIC_KEY");
	if (clavePublica) {
		const valida = await verificarFirma({
			publicKey: clavePublica,
			signature: request.headers.get("x-twilio-email-event-webhook-signature"),
			timestamp: request.headers.get("x-twilio-email-event-webhook-timestamp"),
			body,
		});
		if (!valida) return new Response("Firma no válida", { status: 403 });
	} else if (env("EXIGIR_FIRMA") === "1") {
		return new Response("Firma requerida", { status: 403 });
	}

	try {
		// 3. La clave del objeto es el hash del cuerpo: un reintento de SendGrid sobrescribe el mismo
		//    objeto (sin huérfanos) y la base lo reconoce por body_sha256 único.
		const hash = await sha256Hex(body);
		const id = `ent_${hash.slice(0, 32)}`;
		const key = `_entrada/${hash}`;

		// 4. Guardar el crudo antes de registrar (si falla, 500 y SendGrid reintenta).
		await guardarCrudo(key, body);

		// 5. Registrar y encolar (una transacción, dentro de la función SQL).
		const encolado = await registrar(id, hash, key, body.byteLength);
		if (encolado) avisarDrain();
		return new Response("ok", { status: 200 });
	} catch (error) {
		console.error("entrada: error al guardar", error);
		return new Response("Error temporal", { status: 500 });
	}
});
