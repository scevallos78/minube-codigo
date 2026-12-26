import { readRawBody, RequestBodyTooLargeError, type ConnectorRouteInput, type MailConnector, type MailHost } from "@mailflare/plugin-sdk/mail";
import { MAX_EVENT_BYTES, processSendgridEvents } from "./events";

/** Rebotes y quejas; ruta pública, autenticada por la firma del Event Webhook. */
async function events(host: MailHost, { request }: ConnectorRouteInput) {
	let body: Uint8Array;
	try {
		body = new Uint8Array(await readRawBody(request!, MAX_EVENT_BYTES));
	} catch (error) {
		if (error instanceof RequestBodyTooLargeError) return Response.json({ error: "Body too large" }, { status: 413 });
		throw error;
	}
	const result = await processSendgridEvents(host, {
		body,
		signature: request!.headers.get("x-twilio-email-event-webhook-signature"),
		timestamp: request!.headers.get("x-twilio-email-event-webhook-timestamp"),
	});
	return Response.json(result.body, { status: result.status });
}

export const sendgridRoutes: MailConnector["routes"] = { events };
