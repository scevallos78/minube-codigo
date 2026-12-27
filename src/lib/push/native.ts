import { and, eq, getTableColumns, inArray, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys, mcpKeyMailboxes, pushDevices, users } from "@/db/schema";
import { newId } from "@/lib/ids";
import type { NewMessageNotification } from "@/lib/realtime/types";
import { encryptPreview, importApnsKey, signApnsJwt } from "./native-crypto";
import { buildFcmContent, buildFcmMessage, fcmAccessToken, fcmConfig, sendFcm } from "./fcm";
import { isRelayHandle, relayBaseUrl, sendViaRelay } from "./relay";

/**
 * Native push relay for the mobile apps (APNs). Configured with the
 * `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY` (the .p8 contents)
 * secrets; without them registrations are kept but nothing is sent.
 */
type ApnsConfig = { keyId: string; teamId: string; privateKey: string };

function apnsConfig(env: CloudflareEnv): ApnsConfig | null {
	const keyId = env.APNS_KEY_ID?.trim();
	const teamId = env.APNS_TEAM_ID?.trim();
	const privateKey = env.APNS_PRIVATE_KEY?.trim();
	return keyId && teamId && privateKey ? { keyId, teamId, privateKey } : null;
}

/** Whether this server can deliver a push at all: with its own APNs key or through a relay. */
export function isNativePushConfigured(env: CloudflareEnv): boolean {
	return apnsConfig(env) !== null || relayBaseUrl(env) !== null;
}

/** What this server can push to directly: Apple with its own key, Android with a Firebase service account. */
export function nativePushPlatforms(env: CloudflareEnv): { apns: boolean; fcm: boolean } {
	return { apns: apnsConfig(env) !== null, fcm: fcmConfig(env) !== null };
}

/** Whether a registration with this token can be delivered: a relay handle needs the relay, an APNs token needs a key. */
export function canDeliverTo(env: CloudflareEnv, token: string): boolean {
	return isRelayHandle(token) ? relayBaseUrl(env) !== null : apnsConfig(env) !== null;
}

/** APNs accepts a provider token for up to an hour; refresh well before. */
let cachedToken: { value: string; keyId: string; expiresAt: number } | null = null;

async function providerToken(config: ApnsConfig): Promise<string> {
	const now = Date.now();
	if (cachedToken && cachedToken.keyId === config.keyId && cachedToken.expiresAt > now) return cachedToken.value;
	const key = await importApnsKey(config.privateKey);
	const value = await signApnsJwt(key, config.keyId, config.teamId, Math.floor(now / 1000));
	cachedToken = { value, keyId: config.keyId, expiresAt: now + 45 * 60 * 1000 };
	return value;
}

export type PushRegistration = {
	platform: "apns" | "fcm";
	token: string;
	environment: "production" | "sandbox";
	topic: string;
	publicKey: string | null;
	previews: boolean;
	/** The app's id for the account, echoed back in pushes. */
	clientRef?: string | null;
};

/** Registers a device token for the user (and key) that authenticated; other accounts on the same device keep theirs. */
export async function registerPushDevice(env: CloudflareEnv, userId: string, apiKeyId: string, registration: PushRegistration): Promise<void> {
	const now = new Date();
	// One registration per device key: a token (or relay handle) replaces the one it superseded.
	await getDb(env).delete(pushDevices).where(and(eq(pushDevices.apiKeyId, apiKeyId), ne(pushDevices.token, registration.token)));
	await getDb(env)
		.insert(pushDevices)
		.values({ id: newId("pdev"), userId, apiKeyId, ...registration, createdAt: now, updatedAt: now })
		.onConflictDoUpdate({
			target: [pushDevices.platform, pushDevices.token, pushDevices.userId],
			set: { apiKeyId, clientRef: registration.clientRef ?? null, environment: registration.environment, topic: registration.topic, publicKey: registration.publicKey, previews: registration.previews, updatedAt: now },
		});
}

export async function unregisterPushDevice(env: CloudflareEnv, apiKeyId: string): Promise<void> {
	await getDb(env).delete(pushDevices).where(eq(pushDevices.apiKeyId, apiKeyId));
}

const ALERT = { title: "minube.biz", body: "Tienes un correo nuevo" };

/** The APNs JSON for one device: encrypted preview, or content-free when previews are off. */
export async function buildApnsPayload(device: { publicKey: string | null; previews: boolean }, accountId: string, message: NewMessageNotification) {
	const base = { v: 1, accountId, mailboxId: message.mailboxId };
	if (!device.previews || !device.publicKey) {
		return { aps: { alert: ALERT, "mutable-content": 1, "content-available": 1, sound: "default", "thread-id": message.mailboxId }, mf: { ...base, messageId: message.messageId } };
	}
	const preview = new TextEncoder().encode(
		JSON.stringify({ from: message.from, fromName: message.fromName, subject: message.subject, messageId: message.messageId }),
	);
	return {
		// Shown only if the extension cannot decrypt in time.
		aps: { alert: ALERT, "mutable-content": 1, "content-available": 1, sound: "default", "thread-id": message.mailboxId },
		mf: { ...base, enc: await encryptPreview(device.publicKey, preview) },
	};
}

/** A push that is not a message, such as a calendar reminder. Its text travels readable through Apple and Google: never put the user's content in it. */
export type NativePushContent = { title: string; body: string; tag: string; url: string; channel: "calendario" };

/** The APNs JSON for a content push. */
export function buildApnsContent(accountId: string, content: NativePushContent) {
	return {
		aps: { alert: { title: content.title, body: content.body }, sound: "default", "thread-id": content.channel },
		mf: { v: 1, accountId, url: content.url },
	};
}

type RegisteredDevice = typeof pushDevices.$inferSelect & { mailboxScoped: boolean };

async function registeredDevices(env: CloudflareEnv, userIds: string[]): Promise<RegisteredDevice[]> {
	return getDb(env)
		.select({ ...getTableColumns(pushDevices), mailboxScoped: apiKeys.mailboxScopeEnabled })
		.from(pushDevices)
		.innerJoin(users, eq(pushDevices.userId, users.id))
		.innerJoin(apiKeys, eq(pushDevices.apiKeyId, apiKeys.id))
		.where(and(inArray(pushDevices.userId, userIds), eq(users.disabled, false), isNull(users.deletedAt)));
}

/** Sends a new-message push to every registered device of `userIds`. Expired tokens are dropped. */
export async function sendNativePush(env: CloudflareEnv, userIds: string[], message: NewMessageNotification): Promise<void> {
	if (userIds.length === 0) return;
	const registered = await registeredDevices(env, userIds);
	// A key limited to some mailboxes is told about mail in those only.
	const allowedKeys = registered.some((device) => device.mailboxScoped)
		? new Set((await getDb(env).select({ keyId: mcpKeyMailboxes.keyId }).from(mcpKeyMailboxes).where(eq(mcpKeyMailboxes.mailboxId, message.mailboxId))).map((row) => row.keyId))
		: null;
	const devices = registered.filter((device) => !device.mailboxScoped || allowedKeys?.has(device.apiKeyId));
	if (devices.length === 0) {
		console.info(`Native push: no registered devices for ${userIds.length} user(s)`);
		return;
	}
	await deliverToDevices(env, devices, {
		collapseId: message.messageId.slice(0, 64),
		fcm: (device) => buildFcmMessage(device.token, device.userId, message, ALERT),
		apns: (device) => buildApnsPayload(device, device.clientRef ?? device.userId, message),
	});
}

/** Sends a content push to every registered device of `userIds`, except keys limited to some mailboxes, which are told about mail only. */
export async function sendNativeContent(env: CloudflareEnv, userIds: string[], content: NativePushContent): Promise<void> {
	if (userIds.length === 0) return;
	const devices = (await registeredDevices(env, userIds)).filter((device) => !device.mailboxScoped);
	if (devices.length === 0) return;
	await deliverToDevices(env, devices, {
		collapseId: content.tag.slice(0, 64),
		fcm: (device) => buildFcmContent(device.token, device.userId, content),
		apns: (device) => buildApnsContent(device.clientRef ?? device.userId, content),
	});
}

type DevicePayloads = {
	collapseId: string;
	fcm: (device: RegisteredDevice) => unknown;
	apns: (device: RegisteredDevice) => object | Promise<object>;
};

async function deliverToDevices(env: CloudflareEnv, devices: RegisteredDevice[], { collapseId, fcm, apns }: DevicePayloads): Promise<void> {
	const config = apnsConfig(env);
	const relay = relayBaseUrl(env);
	let apnsToken: string | null = null;
	if (config && devices.some((device) => device.platform === "apns" && !isRelayHandle(device.token))) {
		try {
			apnsToken = await providerToken(config);
		} catch (error) {
			console.error("Native push: the APNs key could not be read. Check APNS_PRIVATE_KEY is the full .p8 contents.", error);
		}
	}
	const google = fcmConfig(env);
	let fcmToken: string | null = null;
	if (google && devices.some((device) => device.platform === "fcm")) {
		try {
			fcmToken = await fcmAccessToken(google);
		} catch (error) {
			console.error("Native push: the Firebase service account was refused. Check FCM_SERVICE_ACCOUNT is the full JSON.", error);
		}
	}
	const stale: string[] = [];
	const results = await Promise.allSettled(
		devices.map(async (device) => {
			if (device.platform === "fcm") {
				if (!google || !fcmToken) {
					console.warn("Native push skipped: no usable FCM_SERVICE_ACCOUNT for an Android device");
					return;
				}
				const result = await sendFcm(google, fcmToken, fcm(device));
				if (result.kind === "sent") console.info(`FCM push sent (topic ${device.topic})`);
				else if (result.kind === "gone") {
					console.warn(`FCM dropped a device (${result.status}, topic ${device.topic})`);
					stale.push(device.id);
				} else console.warn(`FCM push failed (${result.status})`);
				return;
			}
			const payload = await apns(device);
			if (isRelayHandle(device.token)) {
				if (!relay) {
					console.warn("Native push skipped: a device registered through a push relay but APNS_RELAY_URL is not set");
					return;
				}
				const result = await sendViaRelay(relay, device.token, payload, collapseId);
				if (result.kind === "sent") console.info(`Push sent through the relay (${device.environment}, topic ${device.topic})`);
				else if (result.kind === "gone") {
					console.warn(`Relay dropped a device (${result.status}, ${device.environment}, topic ${device.topic})`);
					stale.push(device.id);
				} else console.warn(`Relay push ${result.kind} (${result.status}${result.kind === "failed" ? ` ${result.error}` : ""})`);
				return;
			}
			if (!config) {
				console.warn("Native push skipped: no APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY for a directly registered device");
				return;
			}
			if (!apnsToken) return;
			const host = device.environment === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
			const response = await fetch(`https://${host}/3/device/${device.token}`, {
				method: "POST",
				headers: {
					authorization: `bearer ${apnsToken}`,
					"apns-topic": device.topic,
					"apns-push-type": "alert",
					"apns-priority": "10",
					"apns-collapse-id": collapseId,
					"content-type": "application/json",
				},
				body: JSON.stringify(payload),
			});
			if (response.ok) {
				console.info(`APNs push sent (${device.environment}, topic ${device.topic})`);
				return;
			}
			const reason = ((await response.json().catch(() => ({}))) as { reason?: string }).reason;
			if (response.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic") {
				console.warn(`APNs dropped a device (${response.status} ${reason ?? ""}, ${device.environment}, topic ${device.topic})`);
				stale.push(device.id);
			} else {
				console.warn(`APNs push failed (${response.status} ${reason ?? ""})`);
			}
		}),
	);
	for (const result of results) {
		if (result.status === "rejected") console.error("Native push errored", result.reason);
	}
	if (stale.length) await getDb(env).delete(pushDevices).where(inArray(pushDevices.id, stale));
}
