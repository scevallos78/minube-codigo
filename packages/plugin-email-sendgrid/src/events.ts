import { mapSendgridEvents, type MailHost } from "@mailflare/plugin-sdk/mail";
import { verificarFirma } from "./firma";

/** Un lote de eventos de SendGrid pesa pocos KB por evento; SendGrid manda lotes de hasta ~1 MB. */
export const MAX_EVENT_BYTES = 2 * 1024 * 1024;

export type SendgridEventRequest = { body: Uint8Array; signature: string | null; timestamp: string | null };
export type EventResult = { status: number; body: Record<string, unknown> };

/** Clave pública de la "Signed Event Webhook" de SendGrid (base64 DER), en SENDGRID_EVENT_PUBLIC_KEY. */
export function getSendgridEventsKey(host: MailHost): string | null {
	const value = (host.env as Record<string, unknown>).SENDGRID_EVENT_PUBLIC_KEY;
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Event Webhook firmado: verifica ECDSA sobre timestamp + cuerpo (ventana de 5 min), luego registra rebotes
 * definitivos y quejas en la lista de supresión del dominio remitente. Con el modo "off" responde 200 sin
 * registrar, para que SendGrid no reintente. Un lote repetido no duplica: record() ignora lo ya guardado.
 */
export async function processSendgridEvents(host: MailHost, request: SendgridEventRequest, now?: number): Promise<EventResult> {
	const key = getSendgridEventsKey(host);
	if (!key) return { status: 503, body: { error: "El Event Webhook de SendGrid no está configurado" } };
	if (request.body.byteLength > MAX_EVENT_BYTES) return { status: 413, body: { error: "Body too large" } };
	if (!await verificarFirma({ publicKey: key, signature: request.signature, timestamp: request.timestamp, body: request.body, ahora: now })) {
		return { status: 401, body: { error: "Invalid signature" } };
	}
	if (await host.suppressions.mode() === "off") return { status: 200, body: { recorded: 0 } };
	let parsed: unknown;
	try { parsed = JSON.parse(new TextDecoder().decode(request.body)); } catch { return { status: 400, body: { error: "Invalid body" } }; }
	let recorded = 0;
	for (const event of mapSendgridEvents(parsed)) {
		recorded += await host.suppressions.record({ sender: event.sender, source: "sendgrid", entries: event.entries });
	}
	return { status: 200, body: { recorded } };
}
