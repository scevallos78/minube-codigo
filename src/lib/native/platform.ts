/**
 * minube.biz para iOS y Android (`mobile/`, Capacitor) carga esta misma web dentro de la app. El puente nativo
 * inyecta `window.Capacitor` antes de que corra la página, así que en un navegador nada de esto existe.
 */
type CapacitorBridge = { isNativePlatform?: () => boolean; getPlatform?: () => string; DEBUG?: boolean };

export type NativePlatform = "ios" | "android";

function bridge(): CapacitorBridge | undefined {
	return typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}

/** La plataforma de la app, o null en un navegador y en el servidor. */
export function getNativePlatform(): NativePlatform | null {
	const capacitor = bridge();
	if (!capacitor?.isNativePlatform?.()) return null;
	const platform = capacitor.getPlatform?.();
	return platform === "ios" || platform === "android" ? platform : null;
}

export function isNativeApp(): boolean {
	return getNativePlatform() !== null;
}

/** Una app compilada en modo depuración recibe sus avisos por el entorno de pruebas de Apple. */
export function isNativeDebugBuild(): boolean {
	return bridge()?.DEBUG === true;
}

/**
 * Si esta app puede recibir avisos. Android necesita Firebase dentro de la app: sin él, registrar el teléfono la cierra.
 * Las versiones que lo traen agregan esta marca al navegador (`mobile/scripts/activar-avisos-android.mjs`); la 1.0.0 no.
 */
export function canRegisterAppPush(platform: NativePlatform, userAgent: string): boolean {
	return platform === "ios" || userAgent.includes("MinubeAvisos/");
}

/** En el servidor la app solo se reconoce por la marca que `mobile/capacitor.config.json` agrega al navegador. */
export function isNativeUserAgent(userAgent: string | null): boolean {
	return userAgent?.includes("MinubeApp/") ?? false;
}
