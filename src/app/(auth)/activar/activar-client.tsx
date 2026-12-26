"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Button, Input } from "@/design-system";
import { LockKeyhole } from "@/components/icons";
import { AuthShell } from "@/components/auth/auth-shell";
import { submitLogin } from "../login/utils";
import { confirmPasswordReset } from "../reset-password/utils";

type Account = { email: string; name: string; firstTime: boolean };

/** Primera entrada de una persona: elige su contraseña y queda dentro de su correo. */
export function ActivarClient({ token, account }: { token: string; account: Account | null }) {
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(false);

	if (!account) {
		return (
			<AuthShell icon={LockKeyhole} title="Este enlace ya no sirve" description="Ya se usó o venció.">
				<p className="mb-6 text-sm text-fg-body">Si ya elegiste tu contraseña, entra con tu dirección de correo. Si no, pide un enlace nuevo a quien administra tu correo.</p>
				<Button asChild className="w-full"><Link href="/login">Entrar a mi correo</Link></Button>
			</AuthShell>
		);
	}

	if (done) {
		return (
			<AuthShell icon={LockKeyhole} title="Tu contraseña está lista" description={<>Entra con <strong className="break-all">{account.email}</strong> y la contraseña que elegiste.</>}>
				<Button asChild className="w-full"><Link href="/login">Entrar a mi correo</Link></Button>
			</AuthShell>
		);
	}

	async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (password !== confirm) {
			setError("Las dos contraseñas no son iguales.");
			return;
		}
		setBusy(true); setError(null);
		try {
			const result = await confirmPasswordReset(token, password);
			if (!result.ok) {
				setError("No se pudo guardar la contraseña. Espera un minuto y vuelve a intentarlo; si sigue igual, pide un enlace nuevo.");
				return;
			}
		} catch {
			setError("No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.");
			return;
		} finally { setBusy(false); }
		// La contraseña ya quedó. Si no se puede entrar solo (segundo factor, captcha), la persona entra a mano.
		try {
			const form = new FormData();
			form.set("email", account!.email);
			form.set("password", password);
			const login = await submitLogin(form);
			if (login.ok && !login.data.mfaRequired) {
				// La invitación es a su correo: directo a la bandeja, no al menú de aplicaciones.
				window.location.replace("/inbox");
				return;
			}
		} catch { /* sigue a la pantalla de «lista» */ }
		setDone(true);
	}

	return (
		<AuthShell
			icon={LockKeyhole}
			title={account.firstTime ? `Hola, ${account.name}` : "Elige una contraseña nueva"}
			description={<>{account.firstTime ? "Tu correo es " : "Para tu correo "}<strong className="break-all">{account.email}</strong>. {account.firstTime ? "Elige una contraseña y entra." : null}</>}
		>
			<form onSubmit={onSubmit} className="grid gap-5">
				{/* Para que el navegador guarde la contraseña con la dirección correcta. */}
				<input type="hidden" name="username" autoComplete="username" value={account.email} readOnly />
				<div>
					<label htmlFor="password" className="text-sm font-medium text-fg">Contraseña</label>
					<Input id="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required autoFocus value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="ayuda-password" className="mt-1" />
					<p id="ayuda-password" className="mt-1 text-xs text-fg-muted">Al menos 8 caracteres.</p>
				</div>
				<div>
					<label htmlFor="confirm" className="text-sm font-medium text-fg">Repite la contraseña</label>
					<Input id="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirm} onChange={(event) => setConfirm(event.target.value)} className="mt-1" />
				</div>
				{error ? <Alert tone="danger" role="alert">{error}</Alert> : null}
				<Button type="submit" disabled={busy} className="w-full">{busy ? "Guardando…" : "Guardar y entrar"}</Button>
			</form>
		</AuthShell>
	);
}
