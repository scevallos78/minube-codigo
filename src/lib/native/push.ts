"use client";

import { authFetch, getClientSessionToken } from "@/lib/auth/client";
import { canRegisterAppPush, getNativePlatform, isNativeDebugBuild } from "./platform";

const TOKEN_KEY = "minube:app-push-token";
const DISABLED_KEY = "minube:app-push-disabled";
export const PUSH_CHANNEL = "correo";
export const CALENDAR_PUSH_CHANNEL = "calendario";

/** Los nombres que la persona ve en los ajustes de Android, donde puede silenciar cada tipo de aviso. */
export type PushChannelNames = { mail: string; calendar: string };

export type AppPushState = { available: boolean; needsUpdate: boolean; permission: "prompt" | "granted" | "denied"; enabled: boolean };

function readStorage(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeStorage(key: string, value: string | null): void {
	try {
		if (value === null) window.localStorage.removeItem(key);
		else window.localStorage.setItem(key, value);
	} catch {
		// Sin almacenamiento, la app vuelve a registrarse la próxima vez que se abre.
	}
}

/**
 * Si este servidor tiene las claves para avisar a esta plataforma y si la app instalada sabe recibir avisos. Sin las dos
 * cosas no se pide permiso a la persona. Solo se le pide actualizar cuando actualizar sirve de algo.
 */
async function readSupport(): Promise<{ available: boolean; needsUpdate: boolean }> {
	const platform = getNativePlatform();
	if (!platform) return { available: false, needsUpdate: false };
	const response = await authFetch("/api/mobile/app-push", { redirectOnUnauthorized: false });
	const configured = response.ok && ((await response.json()) as Record<string, boolean>)[platform] === true;
	const supported = canRegisterAppPush(platform, navigator.userAgent);
	return { available: configured && supported, needsUpdate: configured && !supported };
}

export async function getAppPushState(): Promise<AppPushState> {
	const { PushNotifications } = await import("./plugins");
	const [{ available, needsUpdate }, { receive }] = await Promise.all([readSupport(), PushNotifications.checkPermissions()]);
	const permission = receive === "granted" || receive === "denied" ? receive : "prompt";
	return { available, needsUpdate, permission, enabled: available && permission === "granted" && readStorage(DISABLED_KEY) === null };
}

/** Guarda en el servidor el token del teléfono para la cuenta abierta. */
async function saveToken(token: string): Promise<void> {
	const platform = getNativePlatform();
	if (!platform) return;
	const response = await authFetch("/api/mobile/app-push", {
		method: "PUT",
		redirectOnUnauthorized: false,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			platform: platform === "ios" ? "apns" : "fcm",
			token,
			previousToken: readStorage(TOKEN_KEY) ?? undefined,
			environment: platform === "ios" && isNativeDebugBuild() ? "sandbox" : "production",
		}),
	});
	if (!response.ok) throw new Error(`El servidor no guardó el registro de avisos (${response.status})`);
	writeStorage(TOKEN_KEY, token);
}

/** Repite el registro con el token que ya hay, después de quitar otra cuenta de la app. */
export async function resyncAppPush(): Promise<void> {
	const token = getNativePlatform() ? readStorage(TOKEN_KEY) : null;
	if (token) await saveToken(token);
}

let listening: Promise<unknown> | null = null;

function listenForToken(): Promise<unknown> {
	listening ??= import("./plugins").then(({ PushNotifications }) => Promise.all([
		PushNotifications.addListener("registration", ({ value }) => {
			void saveToken(value).catch((error) => console.warn("[app] avisos sin registrar", error));
		}),
		PushNotifications.addListener("registrationError", ({ error }) => console.warn("[app] avisos sin registrar", error)),
	]));
	return listening;
}

/**
 * Registra el teléfono al abrir la app y al iniciar sesión. Pide permiso solo la primera vez (`prompt`) y nunca si la
 * persona apagó los avisos en Ajustes.
 */
export async function syncAppPush(channels: PushChannelNames): Promise<void> {
	if (!getNativePlatform() || !getClientSessionToken() || readStorage(DISABLED_KEY) !== null) return;
	if (!(await readSupport()).available) return;
	const { PushNotifications } = await import("./plugins");
	let { receive } = await PushNotifications.checkPermissions();
	if (receive !== "granted" && receive !== "denied") ({ receive } = await PushNotifications.requestPermissions());
	if (receive !== "granted") return;
	await listenForToken();
	if (getNativePlatform() === "android") {
		await PushNotifications.createChannel({ id: PUSH_CHANNEL, name: channels.mail, importance: 4, visibility: 0 });
		await PushNotifications.createChannel({ id: CALENDAR_PUSH_CHANNEL, name: channels.calendar, importance: 4, visibility: 0 });
	}
	await PushNotifications.register();
}

export async function enableAppPush(channels: PushChannelNames): Promise<void> {
	writeStorage(DISABLED_KEY, null);
	await syncAppPush(channels);
}

/** Quita este teléfono de la cuenta abierta. Las demás cuentas de la app conservan sus avisos. */
export async function removeAppPush(): Promise<void> {
	const token = getNativePlatform() ? readStorage(TOKEN_KEY) : null;
	if (!token) return;
	await authFetch("/api/mobile/app-push", {
		method: "DELETE",
		redirectOnUnauthorized: false,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ token }),
		signal: AbortSignal.timeout(5_000),
	});
}

export async function disableAppPush(): Promise<void> {
	writeStorage(DISABLED_KEY, "1");
	await forgetAppPush();
}

/** Sin ninguna sesión, el teléfono deja de recibir: el token muere aunque el servidor no se haya enterado. */
export async function forgetAppPush(): Promise<void> {
	if (!getNativePlatform() || readStorage(TOKEN_KEY) === null) return;
	const { PushNotifications } = await import("./plugins");
	await PushNotifications.unregister();
	writeStorage(TOKEN_KEY, null);
}
