"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button, zLayer } from "@/design-system";
import { APP_LOCK_GRACE_MS, isAppLocked, isAppLockEnabled, lockApp, setAppLockEnabled, unlockApp } from "@/lib/native/app-lock";

/** Tapa la app hasta que la persona confirma con huella, rostro o el código del teléfono. */
export function AppLockScreen() {
	const { t } = useLanguage();
	const [locked, setLocked] = useState(isAppLocked);
	const asking = useRef(false);

	const ask = useCallback(async () => {
		if (asking.current) return;
		asking.current = true;
		try {
			const { BiometricAuth } = await import("@/lib/native/plugins");
			const { deviceIsSecure } = await BiometricAuth.checkBiometry();
			// Sin código en el teléfono ya no hay con qué abrir: se apaga el bloqueo en vez de dejar a la persona fuera.
			if (!deviceIsSecure) setAppLockEnabled(false);
			else await BiometricAuth.internalAuthenticate({ reason: t("nativeApp.unlock"), androidTitle: t("nativeApp.locked"), allowDeviceCredential: true });
			unlockApp();
			setLocked(false);
		} catch {
			// Canceló o falló: la pantalla sigue con el botón para reintentar.
		} finally {
			asking.current = false;
		}
	}, [t]);

	useEffect(() => {
		if (isAppLocked()) void ask();
		let hiddenAt = 0;
		const onVisibility = () => {
			if (!isAppLockEnabled() || asking.current) return;
			if (document.visibilityState === "hidden") {
				hiddenAt = isAppLocked() ? 0 : Date.now();
				// Se tapa al salir para que el correo tampoco se vea en la lista de apps abiertas.
				lockApp();
				setLocked(true);
			} else if (hiddenAt && Date.now() - hiddenAt < APP_LOCK_GRACE_MS) {
				unlockApp();
				setLocked(false);
			} else void ask();
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [ask]);

	if (!locked) return null;
	// Un diálogo abierto debajo apaga los toques del <body> y oculta el resto a los lectores de pantalla:
	// `pointer-events-auto` y `aria-live` dejan esta pantalla fuera de las dos cosas.
	return (
		<div data-app-lock-screen="" role="alertdialog" aria-modal="true" aria-live="polite" aria-label={t("nativeApp.locked")} className={`${zLayer.confirm} pointer-events-auto fixed inset-0 flex flex-col items-center justify-center gap-6 bg-surface p-6 text-center`}>
			<img src="/icon-192.png" alt="" className="size-20 rounded-2xl" />
			<p className="text-lg font-semibold text-fg">{t("nativeApp.locked")}</p>
			<Button type="button" onClick={() => void ask()}>{t("nativeApp.unlock")}</Button>
		</div>
	);
}
