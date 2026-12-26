import { formatEmailAddress, parseEmailAddressParts } from "@/lib/email/address";
import { getOutboundProviderConfig, sendThroughProvider } from "@/lib/email/outbound-provider";
import type { OutboundProviderAttachment, OutboundProviderMessage } from "@/lib/email/outbound-provider-types";
import { parseRawMime, type ParsedEmail } from "@/lib/email/parse";

/**
 * minube.biz: el correo que entra por SendGrid ya no está «vivo» (no hay `message.forward()` como en
 * Cloudflare), así que una regla de reenvío se cumple enviando una copia por el proveedor de salida
 * del dominio que recibió. Se envía desde la dirección que recibió el correo (dominio autenticado:
 * otro remitente no pasaría SPF/DKIM/DMARC) con el nombre del remitente original, y Reply-To al
 * remitente original para que responder le llegue a él.
 */
export function buildForwardMessage(
	parsed: ParsedEmail,
	input: { recipient: string; destination: string; envelopeFrom: string; headers: Record<string, string> },
): OutboundProviderMessage {
	const original = parseEmailAddressParts(parsed.fromAddr || input.envelopeFrom);
	const senderLabel = original.name || original.address || input.envelopeFrom;
	const replyTo = parsed.replyTo || parsed.fromAddr || input.envelopeFrom;
	const attachments: OutboundProviderAttachment[] = parsed.attachments
		.filter((attachment) => attachment.content)
		.map((attachment) => ({
			filename: attachment.filename,
			type: attachment.type || "application/octet-stream",
			content: attachment.content as ArrayBuffer,
			disposition: attachment.disposition === "inline" && attachment.contentId ? "inline" : "attachment",
			contentId: attachment.contentId ?? null,
		}));
	return {
		from: formatEmailAddress(input.recipient, `${senderLabel} vía ${input.recipient}`),
		to: [input.destination],
		subject: parsed.subject ?? "",
		...(parsed.html ? { html: parsed.html } : {}),
		...(parsed.text ? { text: parsed.text } : {}),
		headers: {
			...input.headers,
			...(replyTo ? { "Reply-To": replyTo } : {}),
			"X-Forwarded-For": input.recipient,
			"X-Forwarded-To": input.destination,
		},
		...(attachments.length ? { attachments } : {}),
	};
}

/** Reenvía un correo recibido por un proveedor. Devuelve si salió, para que «guardar copia» decida. */
export async function forwardProviderMail(
	env: CloudflareEnv,
	input: { raw: ArrayBuffer; recipient: string; destination: string; envelopeFrom: string; headers: Record<string, string> },
): Promise<boolean> {
	try {
		const parsed = await parseRawMime(input.raw);
		const message = buildForwardMessage(parsed, input);
		const config = await getOutboundProviderConfig(env, input.recipient);
		await sendThroughProvider(env, config, message);
		return true;
	} catch (error) {
		console.error(`Forwarding failed for ${input.recipient} -> ${input.destination}`, error);
		return false;
	}
}
