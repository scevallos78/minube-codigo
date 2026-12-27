"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, SettingRow, Switch } from "@/design-system";
import { useLanguage } from "@/components/language-provider";
import { disableAppPush, enableAppPush, getAppPushState, removeAppPush, type AppPushState } from "@/lib/native/push";

/** Dentro de la app, los avisos llegan por Apple o Google y no por el navegador. */
export function AppPushSettings() {
	const { t } = useLanguage();
	const [state, setState] = useState<AppPushState | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);

	const refresh = useCallback(() => getAppPushState().then(setState).catch(() => setFailed(true)), []);
	useEffect(() => { void refresh(); }, [refresh]);

	async function toggle(enabled: boolean) {
		setBusy(true);
		setFailed(false);
		try {
			if (enabled) await enableAppPush({ mail: t("nativeApp.pushTitle"), calendar: t("calendar.reminder") });
			else {
				await removeAppPush();
				await disableAppPush();
			}
			await refresh();
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}

	let description = t("nativeApp.pushDescription");
	if (state?.needsUpdate) description = t("nativeApp.pushUpdateApp");
	else if (state && !state.available) description = t("nativeApp.pushUnavailable");
	else if (state?.permission === "denied") description = t("nativeApp.pushBlocked");
	return (
		<div>
			<SettingRow label={t("nativeApp.pushTitle")} description={description}>
				<Switch checked={state?.enabled ?? false} disabled={busy || !state?.available || state.permission === "denied"} onCheckedChange={(enabled) => void toggle(enabled)} aria-label={t("nativeApp.pushTitle")} />
			</SettingRow>
			{failed && <Alert tone="danger" role="alert" className="mt-2">{t("settings.push.updateFailed")}</Alert>}
		</div>
	);
}
