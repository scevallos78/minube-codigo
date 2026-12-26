import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getEmailAddress } from "@/lib/email/address";
import { findMailConnector, mailConnector, MissingConnectorError } from "@/lib/mail-connectors/registry";
import type { OutboundProviderConfig, OutboundProviderMessage } from "@/lib/email/outbound-provider-types";

/**
 * Each domain picks its own sender: a provider connector (Cloudflare Email Sending, Resend, Amazon SES), or none
 * (receive-only).
 */
/** El dominio del remitente no puede enviar todavía. Es un error de la petición (409), no del servidor. */
export class SendingNotReadyError extends Error {
	readonly status = 409;
	readonly code = "DOMINIO_SIN_ENVIO";
}

function sendgridNotReady(hostname: string | undefined) {
	return new SendingNotReadyError(`${hostname} todavía no puede enviar: verifica sus registros DNS de SendGrid (SPF y DKIM) en la consola.`);
}

/**
 * minube.biz (B-05): sendEmail la llama antes de guardar o programar nada, para que un envío con
 * «Deshacer» desde un dominio de SendGrid sin SPF/DKIM verificados se rechace al momento y no se
 * acepte para fallar en silencio al vencer la espera.
 */
export async function assertSendgridDomainReady(env: CloudflareEnv, fromAddress: string): Promise<void> {
	const hostname = getEmailAddress(fromAddress).split("@")[1]?.toLowerCase();
	if (!hostname) return;
	const [domain] = await getDb(env).select({ provider: domains.sendingProvider, sendingEnabled: domains.sendingEnabled }).from(domains).where(eq(domains.hostname, hostname)).limit(1);
	// «none» es un dominio que aún no pasó por la consola (el de la instalación): también se resuelve ahí.
	if (domain && (domain.provider === "none" || (domain.provider === "sendgrid" && !domain.sendingEnabled))) throw sendgridNotReady(hostname);
}

export async function getOutboundProviderConfig(env: CloudflareEnv, fromAddress: string): Promise<OutboundProviderConfig> {
	const hostname = getEmailAddress(fromAddress).split("@")[1]?.toLowerCase();
	const [domain] = hostname
		? await getDb(env).select({ provider: domains.sendingProvider, sendingEnabled: domains.sendingEnabled }).from(domains).where(eq(domains.hostname, hostname)).limit(1)
		: [];
	if (!domain) throw new Error(`Sending is not set up for ${hostname ?? "this domain"}.`);
	if (domain.provider === "none") throw sendgridNotReady(hostname);
	// minube.biz: SendGrid solo envía desde un dominio con la autenticación (SPF/DKIM) verificada.
	if (domain.provider === "sendgrid" && !domain.sendingEnabled) {
		throw sendgridNotReady(hostname);
	}
	const { connector, host } = mailConnector(env, domain.provider);
	return { provider: domain.provider, config: await connector.configure(host) };
}

export async function sendThroughProvider(
	_env: CloudflareEnv,
	config: OutboundProviderConfig,
	message: OutboundProviderMessage,
	idempotencyKey?: string,
): Promise<{ messageId: string }> {
	const connector = findMailConnector(config.provider);
	if (!connector) throw new MissingConnectorError(config.provider);
	return connector.send(config.config, message, idempotencyKey);
}
