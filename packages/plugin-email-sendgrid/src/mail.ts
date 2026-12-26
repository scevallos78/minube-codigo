import { defineMailConnector } from "@mailflare/plugin-sdk/mail";
import { getSendgridEventsKey, processSendgridEvents, type SendgridEventRequest } from "./events";
import { sendgridRoutes } from "./routes";
import { sendWithSendgrid, type SendgridSendConfig } from "./send";

const DEFAULT_BASE_URL = "https://api.sendgrid.com";

/**
 * SendGrid para minube.biz. Envía por la Mail Send API y recibe rebotes y quejas por el Event Webhook.
 * La recepción NO pasa por aquí: Inbound Parse llega a la Edge Function `entrada` de Supabase, y el alta
 * del dominio (autenticación + parse setting) la hace src/lib/multidominio/sendgrid.ts.
 */
export default defineMailConnector<SendgridSendConfig>({
	provider: "sendgrid",
	systemMail: { variable: "SENDGRID_SYSTEM_EMAIL_FROM" },
	name: "SendGrid",
	env: ["SENDGRID_API_KEY", "SENDGRID_BASE_URL", "SENDGRID_EVENT_PUBLIC_KEY"],
	settings: [],
	configure: async (host) => {
		const env = host.env as Record<string, unknown>;
		const apiKey = typeof env.SENDGRID_API_KEY === "string" ? env.SENDGRID_API_KEY.trim() : "";
		if (!apiKey) throw new Error("SendGrid no está configurado: falta SENDGRID_API_KEY.");
		const baseUrl = typeof env.SENDGRID_BASE_URL === "string" && env.SENDGRID_BASE_URL.trim() ? env.SENDGRID_BASE_URL.trim().replace(/\/+$/, "") : DEFAULT_BASE_URL;
		return { apiKey, baseUrl };
	},
	send: (config, message) => sendWithSendgrid(config, message),
	sending: { remove: async () => {} },
	receiving: {
		setup: async () => {},
		view: async () => null,
		presence: async () => null,
		remove: async () => {},
	},
	routes: sendgridRoutes,
	queries: {
		keyStatus: async (host) => {
			const env = host.env as Record<string, unknown>;
			return { configured: typeof env.SENDGRID_API_KEY === "string" && !!env.SENDGRID_API_KEY.trim(), source: "env" };
		},
		eventsConfigured: async (host) => !!getSendgridEventsKey(host),
		processEvent: (host, request: SendgridEventRequest) => processSendgridEvents(host, request),
	},
});
