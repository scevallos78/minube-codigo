"use client";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { AUTH_SESSION_CHANGED_EVENT, getClientSessionToken } from "@/lib/auth/client";
import type { AuthSessionChangedDetail } from "@/lib/auth/client-types";
import { fetchBrowserAccounts, switchBrowserAccount } from "@/lib/auth/accounts-client";
import { AppLockScreen } from "@/components/native-app-lock";
import { shareFile } from "@/lib/native/files";
import { getNativePlatform, isNativeApp } from "@/lib/native/platform";
import { forgetAppPush, syncAppPush } from "@/lib/native/push";
import { readPushTarget } from "@/lib/native/push-utils";

/** Lo que la web hace distinto dentro de las apps de iOS y Android. En un navegador no hace nada. */
export function NativeApp() {
	const native = useSyncExternalStore(() => () => undefined, isNativeApp, () => false);
	return native ? <NativeBehaviour /> : null;
}

function NativeBehaviour() {
	const { t } = useLanguage();
	const pathname = usePathname();
	const mailChannel = t("nativeApp.pushTitle");
	const calendarChannel = t("calendar.reminder");

	useEffect(() => {
		const sync = () => void syncAppPush({ mail: mailChannel, calendar: calendarChannel }).catch((error) => console.warn("[app] avisos sin registrar", error));
		const onSession = (event: Event) => {
			if ((event as CustomEvent<AuthSessionChangedDetail>).detail?.authenticated) sync();
		};
		sync();
		window.addEventListener(AUTH_SESSION_CHANGED_EVENT, onSession);
		return () => window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, onSession);
	}, [mailChannel, calendarChannel]);

	useEffect(() => {
		if (pathname === "/login" && !getClientSessionToken()) void forgetAppPush().catch(() => undefined);
	}, [pathname]);

	useEffect(() => {
		let cancelled = false;
		const handles: Array<{ remove(): Promise<void> }> = [];
		void import("@/lib/native/plugins").then(async ({ App, PushNotifications }) => {
			const added = await Promise.all([
				App.addListener("backButton", ({ canGoBack }) => {
					if (canGoBack) window.history.back();
					else void App.minimizeApp();
				}),
				PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => void openPush(notification.data)),
			]);
			if (cancelled) added.forEach((handle) => void handle.remove());
			else handles.push(...added);
		}).catch((error) => console.warn("[app] sin eventos nativos", error));
		return () => {
			cancelled = true;
			handles.forEach((handle) => void handle.remove());
		};
	}, []);

	// La barra de estado sigue el tema de la app, que puede ser distinto al del teléfono.
	useEffect(() => {
		const root = document.documentElement;
		const sync = () => void import("@/lib/native/plugins")
			.then(({ SystemBars, SystemBarsStyle }) => SystemBars.setStyle({ style: root.classList.contains("dark") ? SystemBarsStyle.Dark : SystemBarsStyle.Light }))
			.catch(() => undefined);
		sync();
		const observer = new MutationObserver(sync);
		observer.observe(root, { attributes: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const onClick = (event: MouseEvent) => {
			const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
			if (!link || event.defaultPrevented) return;
			const url = new URL(link.href, window.location.href);
			const local = url.protocol === "blob:" || url.origin === window.location.origin;
			if (!local) return;
			const isDownload = link.hasAttribute("download") || url.searchParams.has("download");
			// Android descarga solo las direcciones normales (MainActivity); un blob: no, y iOS ninguna.
			if (isDownload && (url.protocol === "blob:" || getNativePlatform() === "ios")) {
				event.preventDefault();
				const pending = fetch(url, { credentials: "same-origin" });
				void shareFile(pending, link.download || link.textContent?.trim() || "archivo").catch((error) => {
					// Cerrar la hoja de compartir también rechaza la promesa.
					console.warn("[app] archivo sin compartir", error);
				});
			} else if (!isDownload && link.target === "_blank") {
				// Otra página de la app en «pestaña nueva» saldría al navegador del teléfono, donde no hay sesión.
				event.preventDefault();
				window.location.assign(url);
			}
		};
		// En burbuja: los botones que cancelan el clic (por ejemplo, para confirmar un archivo riesgoso) mandan.
		window.addEventListener("click", onClick);
		return () => window.removeEventListener("click", onClick);
	}, []);

	return createPortal(<AppLockScreen />, document.body);
}

/** Abre el mensaje o la pantalla del aviso, cambiando antes a la cuenta que lo recibió si hay varias en la app. */
async function openPush(data: unknown): Promise<void> {
	const target = readPushTarget(data);
	if (!target) return;
	if (target.accountId) {
		const account = (await fetchBrowserAccounts()).find((entry) => entry.userId === target.accountId);
		if (account && !account.active) await switchBrowserAccount(account.userId);
	}
	window.location.assign("url" in target ? target.url : `/inbox/${target.messageId}`);
}
