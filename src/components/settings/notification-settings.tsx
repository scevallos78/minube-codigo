"use client";

import { useSyncExternalStore } from "react";
import { AppPushSettings } from "@/components/settings/app-push-settings";
import { BrowserNotificationSettings } from "@/components/settings/browser-notification-settings";
import { PushNotificationSettings } from "@/components/settings/push-notification-settings";
import { isNativeApp } from "@/lib/native/platform";

/** Los avisos del navegador, o los del teléfono cuando la página corre dentro de la app. */
export function NotificationSettings() {
	const native = useSyncExternalStore(() => () => undefined, isNativeApp, () => false);
	if (native) return <AppPushSettings />;
	return (
		<>
			<BrowserNotificationSettings />
			<div className="mt-4">
				<PushNotificationSettings />
			</div>
		</>
	);
}
