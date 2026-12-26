"use client";

import { useEffect, useState } from "react";
import { SettingRow, Switch } from "@/design-system";
import { useLanguage } from "@/components/language-provider";
import { isAppLockEnabled, setAppLockEnabled } from "@/lib/native/app-lock";
import { isNativeApp } from "@/lib/native/platform";

/** Bloqueo con huella o rostro. Solo aparece dentro de la app y se guarda en este teléfono. */
export function AppLockSettings() {
	const { t } = useLanguage();
	const [state, setState] = useState<{ secure: boolean; enabled: boolean } | null>(null);

	useEffect(() => {
		if (!isNativeApp()) return;
		void import("@/lib/native/plugins")
			.then(({ BiometricAuth }) => BiometricAuth.checkBiometry())
			.then(({ deviceIsSecure }) => setState({ secure: deviceIsSecure, enabled: isAppLockEnabled() }))
			.catch(() => undefined);
	}, []);

	async function toggle(enabled: boolean) {
		try {
			// Encender y apagar piden lo mismo: si no, quien tenga el teléfono abierto lo quitaría.
			const { BiometricAuth } = await import("@/lib/native/plugins");
			await BiometricAuth.internalAuthenticate({ reason: t("nativeApp.unlock"), androidTitle: t("nativeApp.lockTitle"), allowDeviceCredential: true });
			setAppLockEnabled(enabled);
			setState((current) => current && { ...current, enabled });
		} catch {
			// Canceló: todo queda como estaba.
		}
	}

	if (!state) return null;
	return (
		<div data-setting-section="">
			<SettingRow label={t("nativeApp.lockTitle")} description={state.secure ? t("nativeApp.lockDescription") : t("nativeApp.lockUnavailable")}>
				<Switch checked={state.enabled} disabled={!state.secure} onCheckedChange={(enabled) => void toggle(enabled)} aria-label={t("nativeApp.lockTitle")} />
			</SettingRow>
		</div>
	);
}
