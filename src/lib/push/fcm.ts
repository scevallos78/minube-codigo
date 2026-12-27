import type { NewMessageNotification } from "@/lib/realtime/types";
import { fromBase64, toBase64 } from "./native-crypto";

/**
 * Avisos para Android por Firebase Cloud Messaging (HTTP v1). `FCM_SERVICE_ACCOUNT` es el JSON de una cuenta de
 * servicio de Firebase con permiso para enviar mensajes; sin él no se envía nada.
 */
export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };

export function fcmConfig(env: Pick<CloudflareEnv, "FCM_SERVICE_ACCOUNT">): FcmConfig | null {
	const raw = env.FCM_SERVICE_ACCOUNT?.trim();
	if (!raw) return null;
	try {
		const account = JSON.parse(raw) as { project_id?: string; client_email?: string; private_key?: string };
		if (!account.project_id || !account.client_email || !account.private_key) return null;
		return { projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key };
	} catch {
		return null;
	}
}

const base64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

/** El JWT RS256 que Google cambia por un token de acceso. */
export async function signFcmAssertion(config: FcmConfig, issuedAt = Math.floor(Date.now() / 1000)): Promise<string> {
	const pem = config.privateKey.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\\n/g, "").replace(/\s+/g, "");
	const key = await crypto.subtle.importKey("pkcs8", new Uint8Array(fromBase64(pem)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
	const encode = (value: unknown) => base64Url(new TextEncoder().encode(JSON.stringify(value)));
	const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
		iss: config.clientEmail,
		scope: "https://www.googleapis.com/auth/firebase.messaging",
		aud: "https://oauth2.googleapis.com/token",
		iat: issuedAt,
		exp: issuedAt + 3600,
	})}`;
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
	return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

let cached: { token: string; clientEmail: string; expiresAt: number } | null = null;

export async function fcmAccessToken(config: FcmConfig): Promise<string> {
	if (cached && cached.clientEmail === config.clientEmail && cached.expiresAt > Date.now()) return cached.token;
	const response = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: await signFcmAssertion(config) }),
	});
	if (!response.ok) throw new Error(`Google rejected the FCM service account (${response.status})`);
	const data = (await response.json()) as { access_token: string; expires_in?: number };
	cached = { token: data.access_token, clientEmail: config.clientEmail, expiresAt: Date.now() + ((data.expires_in ?? 3600) - 300) * 1000 };
	return cached.token;
}

/** Como en Apple, el aviso no lleva remitente ni asunto: solo los identificadores para abrir el mensaje. */
export function buildFcmMessage(token: string, accountId: string, message: NewMessageNotification, alert: { title: string; body: string }) {
	return {
		message: {
			token,
			notification: alert,
			data: { accountId, mailboxId: message.mailboxId, messageId: message.messageId },
			android: { priority: "HIGH", notification: { channel_id: "correo", tag: message.messageId } },
		},
	};
}

/** Un aviso que no es de correo, como un recordatorio del calendario. `url` es la pantalla que se abre al tocarlo. */
export function buildFcmContent(token: string, accountId: string, content: { title: string; body: string; tag: string; url: string; channel: string }) {
	return {
		message: {
			token,
			notification: { title: content.title, body: content.body },
			data: { accountId, url: content.url },
			android: { priority: "HIGH", notification: { channel_id: content.channel, tag: content.tag } },
		},
	};
}

/** "gone" cuando el teléfono ya no existe para Google (app desinstalada o token cambiado). */
export async function sendFcm(config: FcmConfig, accessToken: string, body: unknown): Promise<{ kind: "sent" | "gone" | "failed"; status: number }> {
	const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`, {
		method: "POST",
		headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	await response.body?.cancel();
	return { kind: response.ok ? "sent" : response.status === 404 ? "gone" : "failed", status: response.status };
}
