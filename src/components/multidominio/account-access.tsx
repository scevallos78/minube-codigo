"use client";

import { useState } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from "@/design-system";
import { Check, Copy, MessageCircle, Send } from "@/components/icons";
import { multidominioApi, type AccessDelivery, type DomainAccount } from "./api";

/** Mensaje con los datos de entrada, listo para copiar o mandar por WhatsApp. */
function AccessMessage({ access }: { access: AccessDelivery }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="grid gap-3">
			{access.sentTo ? <Alert tone="success">Le enviamos los datos de acceso a {access.sentTo}. Si no los ve, que revise su carpeta de spam.</Alert> : null}
			{access.sendFailed ? <Alert tone="warning">No se pudo enviar el correo. Pásale tú este mensaje.</Alert> : null}
			<p className="text-sm text-fg-body">{access.sentTo ? "También puedes pasarle tú este mensaje:" : "Pásale este mensaje a la persona:"}</p>
			<p className="whitespace-pre-wrap break-words rounded-xl border border-line-subtle bg-surface-subtle p-3 text-sm text-fg" data-testid="mensaje-acceso">{access.message}</p>
			<div className="flex flex-wrap gap-2">
				<Button
					type="button"
					variant="outline"
					onClick={async () => { await navigator.clipboard.writeText(access.message).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
				>
					{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copiado" : "Copiar mensaje"}
				</Button>
				<Button asChild variant="outline">
					<a href={`https://wa.me/?text=${encodeURIComponent(access.message)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" /> Enviar por WhatsApp</a>
				</Button>
			</div>
		</div>
	);
}

/** Se abre al crear una cuenta: cómo le llega el acceso a la persona. */
export function AccountCreatedDialog({ access, onClose }: { access: AccessDelivery; onClose: () => void }) {
	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent closeLabel="Cerrar">
				<DialogHeader className="mb-4">
					<DialogTitle>Cuenta creada</DialogTitle>
					<DialogDescription>{access.email}</DialogDescription>
				</DialogHeader>
				<AccessMessage access={access} />
				<div className="mt-6 flex justify-end"><Button type="button" onClick={onClose}>Listo</Button></div>
			</DialogContent>
		</Dialog>
	);
}

/** Enlace nuevo para una persona que perdió la invitación u olvidó su contraseña. */
export function SendAccessDialog({ domainId, member, onClose }: { domainId: string; member: DomainAccount; onClose: () => void }) {
	const [email, setEmail] = useState("");
	const [access, setAccess] = useState<AccessDelivery | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function run(send: boolean) {
		setBusy(true); setError(null);
		try {
			setAccess((await multidominioApi.sendAccess(domainId, member.userId, { send, email: send ? email.trim() || undefined : undefined })).access);
		} catch (err) {
			setError(err instanceof Error ? err.message : "No se pudo generar el acceso");
		} finally { setBusy(false); }
	}

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent closeLabel="Cerrar">
				<DialogHeader className="mb-4">
					<DialogTitle>Enviar acceso a {member.name}</DialogTitle>
					<DialogDescription>
						{member.neverSignedIn
							? `Recibe un enlace para elegir su contraseña y entrar a ${member.email}. Los enlaces anteriores dejan de servir.`
							: `Recibe un enlace para elegir una contraseña nueva de ${member.email}. La actual sigue sirviendo hasta que lo use.`}
					</DialogDescription>
				</DialogHeader>
				{access ? <AccessMessage access={access} /> : (
					<form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void run(true); }}>
						<div>
							<label htmlFor="acceso-correo" className="text-sm font-medium text-fg">Correo personal de la persona</label>
							<Input id="acceso-correo" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={member.recoveryHint ?? "ana@gmail.com"} aria-describedby="ayuda-acceso-correo" className="mt-1" />
							<p id="ayuda-acceso-correo" className="mt-1 text-xs text-fg-muted">
								{member.recoveryHint ? `Déjalo vacío para usar el que ya tenemos: ${member.recoveryHint}` : "Uno que ya pueda abrir, no su buzón nuevo."}
							</p>
						</div>
						{error ? <p role="alert" className="text-sm text-danger-strong">{error}</p> : null}
						<div className="flex flex-wrap gap-2">
							<Button type="submit" disabled={busy || (!email.trim() && !member.recoveryHint)}><Send className="h-4 w-4" /> Enviar por correo</Button>
							<Button type="button" variant="outline" disabled={busy} onClick={() => void run(false)}>Solo generar el mensaje</Button>
						</div>
					</form>
				)}
				{access ? <div className="mt-6 flex justify-end"><Button type="button" onClick={onClose}>Listo</Button></div> : null}
			</DialogContent>
		</Dialog>
	);
}
