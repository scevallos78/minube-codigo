import type { PluginListenerHandle } from "@capacitor/core";

/**
 * Los plugins que trae la app (`mobile/package.json`). Aquí solo van las firmas que usa la web: el código nativo
 * vive en la app. Se importa siempre con `import()` y después de comprobar `isNativeApp()`, para que el navegador
 * nunca descargue Capacitor.
 */
import { registerPlugin } from "@capacitor/core";

export { SystemBars, SystemBarsStyle } from "@capacitor/core";

type Permission = { receive: "prompt" | "prompt-with-rationale" | "granted" | "denied" };
export type PushAction = { notification: { data?: unknown } };

export const PushNotifications = registerPlugin<{
	checkPermissions(): Promise<Permission>;
	requestPermissions(): Promise<Permission>;
	register(): Promise<void>;
	unregister(): Promise<void>;
	removeAllDeliveredNotifications(): Promise<void>;
	createChannel(channel: { id: string; name: string; importance: number; visibility: number }): Promise<void>;
	addListener(event: "registration", listener: (token: { value: string }) => void): Promise<PluginListenerHandle>;
	addListener(event: "registrationError", listener: (error: { error: string }) => void): Promise<PluginListenerHandle>;
	addListener(event: "pushNotificationActionPerformed", listener: (action: PushAction) => void): Promise<PluginListenerHandle>;
}>("PushNotifications");

export const App = registerPlugin<{
	minimizeApp(): Promise<void>;
	addListener(event: "backButton", listener: (event: { canGoBack: boolean }) => void): Promise<PluginListenerHandle>;
}>("App");

export const BiometricAuth = registerPlugin<{
	checkBiometry(): Promise<{ isAvailable: boolean; deviceIsSecure: boolean }>;
	internalAuthenticate(options: { reason: string; cancelTitle?: string; allowDeviceCredential: boolean; androidTitle?: string }): Promise<void>;
}>("BiometricAuthNative");

export const Filesystem = registerPlugin<{
	writeFile(options: { path: string; data: string; directory: "CACHE"; recursive: boolean }): Promise<{ uri: string }>;
}>("Filesystem");

export const Share = registerPlugin<{
	share(options: { files: string[] }): Promise<unknown>;
}>("Share");
