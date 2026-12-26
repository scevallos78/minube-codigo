import { and, eq, inArray, notInArray } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys, pushDevices } from "@/db/schema";
import { createDeviceKey } from "@/lib/auth/device-keys";
import { registerPushDevice } from "./native";

/** El identificador de las apps en las tiendas (`mobile/capacitor.config.json`). */
export const APP_ID = "biz.minube.app";

type AppPushRegistration = {
	platform: "apns" | "fcm";
	token: string;
	previousToken?: string;
	environment: "production" | "sandbox";
};

/**
 * Registra el teléfono de una sesión web dentro de la app. Cada teléfono es una clave de dispositivo, para que salga
 * en Ajustes → Seguridad y caiga con ella; la clave en sí se descarta porque la app entra con su sesión.
 *
 * `signedInUserIds` son las cuentas abiertas ahora en esa app: las que ya salieron dejan de recibir en ese teléfono.
 */
export async function registerAppPush(env: CloudflareEnv, userId: string, registration: AppPushRegistration, signedInUserIds: string[]): Promise<void> {
	const { platform, environment, previousToken } = registration;
	const token = platform === "apns" ? registration.token.toLowerCase() : registration.token;
	const db = getDb(env);
	const known = [...new Set([token, platform === "apns" ? previousToken?.toLowerCase() : previousToken].filter((value): value is string => !!value))];
	await deleteKeys(env, await db
		.select({ apiKeyId: pushDevices.apiKeyId })
		.from(pushDevices)
		.where(and(eq(pushDevices.platform, platform), inArray(pushDevices.token, known), notInArray(pushDevices.userId, signedInUserIds))));

	const [existing] = await db
		.select({ apiKeyId: pushDevices.apiKeyId })
		.from(pushDevices)
		.where(and(eq(pushDevices.platform, platform), inArray(pushDevices.token, known), eq(pushDevices.userId, userId)))
		.limit(1);
	const apiKeyId = existing?.apiKeyId ?? (await createDeviceKey(env, userId, platform === "apns" ? "minube.biz (iPhone)" : "minube.biz (Android)")).id;
	// Sin clave pública el aviso sale sin remitente ni asunto (ver buildApnsPayload).
	await registerPushDevice(env, userId, apiKeyId, { platform, token, environment, topic: APP_ID, publicKey: null, previews: false });
}

/** Al cerrar sesión: quita el teléfono de esta cuenta y su clave de dispositivo. */
export async function removeAppPush(env: CloudflareEnv, userId: string, token: string): Promise<void> {
	await deleteKeys(env, await getDb(env)
		.select({ apiKeyId: pushDevices.apiKeyId })
		.from(pushDevices)
		.where(and(eq(pushDevices.userId, userId), inArray(pushDevices.token, [token, token.toLowerCase()]))));
}

/** Los registros caen en cascada con su clave. */
async function deleteKeys(env: CloudflareEnv, rows: { apiKeyId: string }[]): Promise<void> {
	if (rows.length === 0) return;
	await getDb(env).delete(apiKeys).where(and(inArray(apiKeys.id, rows.map((row) => row.apiKeyId)), eq(apiKeys.kind, "device")));
}
