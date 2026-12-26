const ENABLED_KEY = "minube:app-lock";
const UNLOCKED_KEY = "minube:app-unlocked";
export const APP_LOCK_CHANGED_EVENT = "minube:app-lock-changed";
export const APP_LOCKED_ATTRIBUTE = "data-app-locked";
/** Tiempo fuera de la app antes de volver a pedir la huella. */
export const APP_LOCK_GRACE_MS = 60_000;

/**
 * Corre en el <head>, antes de pintar: con el bloqueo encendido, el correo no se ve ni un instante al abrir la app.
 * `sessionStorage` dura lo que dura la app abierta, así que cambiar de página no vuelve a pedir la huella.
 */
export const appLockScript = `try{if(window.Capacitor&&localStorage.getItem("${ENABLED_KEY}")==="1"&&sessionStorage.getItem("${UNLOCKED_KEY}")!=="1")document.documentElement.setAttribute("${APP_LOCKED_ATTRIBUTE}","")}catch(e){}`;
export const appLockStyle = `html[${APP_LOCKED_ATTRIBUTE}] body>*:not([data-app-lock-screen]){visibility:hidden!important}`;

export function isAppLockEnabled(): boolean {
	try {
		return window.localStorage.getItem(ENABLED_KEY) === "1";
	} catch {
		return false;
	}
}

export function setAppLockEnabled(enabled: boolean): void {
	if (enabled) {
		window.sessionStorage.setItem(UNLOCKED_KEY, "1");
		window.localStorage.setItem(ENABLED_KEY, "1");
	} else window.localStorage.removeItem(ENABLED_KEY);
	window.dispatchEvent(new Event(APP_LOCK_CHANGED_EVENT));
}

export function isAppLocked(): boolean {
	return document.documentElement.hasAttribute(APP_LOCKED_ATTRIBUTE);
}

export function lockApp(): void {
	window.sessionStorage.removeItem(UNLOCKED_KEY);
	document.documentElement.setAttribute(APP_LOCKED_ATTRIBUTE, "");
}

export function unlockApp(): void {
	window.sessionStorage.setItem(UNLOCKED_KEY, "1");
	document.documentElement.removeAttribute(APP_LOCKED_ATTRIBUTE);
}
