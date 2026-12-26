import { getEmailAddress, type OutboundProviderMessage } from "@mailflare/plugin-sdk/mail";

export type SendgridSendConfig = { apiKey: string; baseUrl: string };

/** Argumento propio que SendGrid devuelve en cada evento: el Event Webhook no trae el remitente. */
export const SENDER_ARG = "minube_from";
/** Encabezados que SendGrid rechaza en `headers` (los pone él o van en otros campos). */
const RESERVED = new Set(["to", "from", "subject", "reply-to", "cc", "bcc", "content-type", "content-transfer-encoding", "received", "dkim-signature", "x-sg-id", "x-sg-eid"]);

/** Error de envío que dice si conviene reintentar (429 y 5xx) o no (4xx). */
export class SendgridSendError extends Error {
	constructor(message: string, readonly status: number, readonly retryable: boolean, readonly retryAfterSeconds: number | null = null) {
		super(message);
		this.name = "SendgridSendError";
	}
}

function toBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
	return btoa(binary);
}

/** "Ana <ana@x.com>" → { email, name }. */
export function toAddress(value: string): { email: string; name?: string } {
	const email = getEmailAddress(value);
	const match = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(value);
	const name = match?.[1]?.trim();
	return name ? { email, name } : { email };
}

function mintMessageId(from: string): string {
	const domain = getEmailAddress(from).split("@")[1] || "minube.biz";
	return `<${crypto.randomUUID()}@${domain}>`;
}

export function sendgridPayload(message: OutboundProviderMessage, messageId: string) {
	const headers: Record<string, string> = {};
	let replyTo: { email: string; name?: string } | undefined;
	for (const [name, value] of Object.entries(message.headers ?? {})) {
		const lower = name.toLowerCase();
		if (lower === "reply-to") replyTo = toAddress(value);
		else if (lower !== "message-id" && !RESERVED.has(lower)) headers[name] = value;
	}
	headers["Message-ID"] = messageId;
	const content = [
		...(message.text ? [{ type: "text/plain", value: message.text }] : []),
		...(message.html ? [{ type: "text/html", value: message.html }] : []),
	];
	const from = toAddress(message.from);
	return {
		personalizations: [{
			to: message.to.map(toAddress),
			...(message.cc?.length ? { cc: message.cc.map(toAddress) } : {}),
			...(message.bcc?.length ? { bcc: message.bcc.map(toAddress) } : {}),
		}],
		from,
		...(replyTo ? { reply_to: replyTo } : {}),
		subject: message.subject,
		// SendGrid exige al menos un contenido.
		content: content.length ? content : [{ type: "text/plain", value: " " }],
		headers,
		custom_args: { [SENDER_ARG]: from.email },
		...(message.attachments?.length ? {
			attachments: message.attachments.map((attachment) => ({
				content: toBase64(attachment.content),
				filename: attachment.filename,
				type: attachment.type,
				disposition: attachment.disposition,
				...(attachment.disposition === "inline" && attachment.contentId ? { content_id: attachment.contentId } : {}),
			})),
		} : {}),
	};
}

const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 10_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function postOnce(config: SendgridSendConfig, payload: string): Promise<void> {
	const response = await fetch(`${config.baseUrl}/v3/mail/send`, {
		method: "POST",
		headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
		body: payload,
	});
	if (response.ok) return;
	const body = (await response.json().catch(() => null)) as { errors?: { message?: string }[] } | null;
	const detail = body?.errors?.map((error) => error.message).filter(Boolean).join("; ") || `HTTP ${response.status}`;
	const retryable = response.status === 429 || response.status >= 500;
	const retryAfter = Number(response.headers.get("retry-after"));
	throw new SendgridSendError(`SendGrid: ${detail}`, response.status, retryable, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null);
}

/**
 * POST /v3/mail/send. SendGrid responde 202 sin cuerpo; el Message-ID lo fijamos nosotros para que las
 * respuestas se enhebren. Ante 429 o 5xx reintenta hasta 3 veces (respeta Retry-After, máx. 10 s); un 4xx
 * falla enseguida. SendGrid no tiene clave de idempotencia, así que tras un 202 nunca se reintenta.
 */
export async function sendWithSendgrid(config: SendgridSendConfig, message: OutboundProviderMessage, options: { wait?: (ms: number) => Promise<unknown> } = {}): Promise<{ messageId: string }> {
	const messageId = message.headers?.["Message-ID"] ?? mintMessageId(message.from);
	const payload = JSON.stringify(sendgridPayload(message, messageId));
	const wait = options.wait ?? sleep;
	for (let attempt = 1; ; attempt++) {
		try {
			await postOnce(config, payload);
			return { messageId };
		} catch (error) {
			if (!(error instanceof SendgridSendError) || !error.retryable || attempt >= MAX_ATTEMPTS) throw error;
			await wait(Math.min(MAX_WAIT_MS, error.retryAfterSeconds ? error.retryAfterSeconds * 1000 : 500 * 2 ** attempt));
		}
	}
}
