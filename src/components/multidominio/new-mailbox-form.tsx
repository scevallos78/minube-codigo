"use client";

import { useState } from "react";
import { Button, Input, Select } from "@/design-system";
import { multidominioApi, type AccessDelivery, type DomainMember, type MyDomain } from "./api";

const NEW_ACCOUNT = "nueva";

/** Alta de un buzón. Con cuenta nueva, `onCreated` recibe cómo le llega el acceso a la persona. */
export function NewMailboxForm({ domain, members, onCreated }: { domain: MyDomain; members: DomainMember[]; onCreated: (access: AccessDelivery | null) => void }) {
	const [localPart, setLocalPart] = useState("");
	const [type, setType] = useState<"personal" | "shared">("personal");
	// Buzón personal: cuenta nueva, o una persona que ya es miembro del dominio (misma cuenta, otro buzón).
	const [owner, setOwner] = useState<string>(NEW_ACCOUNT);
	const existingOwner = type === "personal" && owner !== NEW_ACCOUNT;
	const [name, setName] = useState("");
	// Por defecto la persona elige su contraseña con una invitación; el admin también puede ponerla él.
	const [entry, setEntry] = useState<"invitacion" | "clave">("invitacion");
	const [password, setPassword] = useState("");
	const [resetEmail, setResetEmail] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const invalid = localPart !== "" && !/^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/i.test(localPart);
	const reserved = ["abuse", "postmaster", "unsubscribe"].includes(localPart.toLowerCase());
	const ready = !!localPart && !invalid && !reserved && (type === "shared" || existingOwner || (name.trim() && (entry === "invitacion" || password.length >= 10)));
	return (
		<form
			className="grid gap-3 rounded-xl border border-line-subtle bg-surface-subtle p-4"
			onSubmit={async (event) => {
				event.preventDefault();
				setBusy(true); setError(null);
				try {
					const { access } = await multidominioApi.createMailbox(domain.id, type === "shared"
						? { localPart, type, displayName: name || undefined }
						: existingOwner
							? { localPart, type, ownerUserId: owner }
							: { localPart, type, account: { name, password: entry === "clave" ? password : undefined, resetEmail: resetEmail.trim() || undefined } });
					setLocalPart(""); setName(""); setPassword(""); setResetEmail(""); setOwner(NEW_ACCOUNT);
					onCreated(access);
				} catch (err) {
					setError(err instanceof Error ? err.message : "No se pudo crear el buzón");
				} finally { setBusy(false); }
			}}
		>
			<div className="flex flex-wrap items-end gap-3">
				<div className="min-w-[220px] flex-1">
					<label htmlFor="direccion" className="text-sm font-medium text-fg">Dirección</label>
					<div className="mt-1 flex items-center gap-2">
						<Input id="direccion" value={localPart} onChange={(event) => setLocalPart(event.target.value.trim())} placeholder="ventas" aria-describedby="ayuda-direccion" className="min-w-0 flex-1" />
						<span className="text-sm text-fg">@{domain.hostname}</span>
					</div>
				</div>
				<div>
					<label htmlFor="tipo" className="text-sm font-medium text-fg">Tipo</label>
					<Select id="tipo" aria-label="Tipo" value={type} onChange={(event) => setType(event.target.value as "personal" | "shared")} containerClassName="mt-1">
						<option value="personal">Personal (con cuenta)</option>
						<option value="shared">Compartido</option>
					</Select>
				</div>
			</div>
			<p id="ayuda-direccion" className={`text-xs ${invalid || reserved ? "text-danger-strong" : "text-fg-muted"}`}>
				{invalid ? "Usa letras, números, punto, guion o guion bajo." : reserved ? `${localPart}@ está reservado y no puede ser un buzón.` : "La dirección no puede repetirse en el dominio, ni como buzón ni como alias."}
			</p>
			{type === "personal" ? (
				<div>
					<label htmlFor="cuenta-buzon" className="text-sm font-medium text-fg">Cuenta</label>
					<Select id="cuenta-buzon" aria-label="Cuenta" value={owner} onChange={(event) => setOwner(event.target.value)} aria-describedby="ayuda-cuenta" containerClassName="mt-1">
						<option value={NEW_ACCOUNT}>Cuenta nueva (con este correo)</option>
						{members.map((member) => <option key={member.userId} value={member.userId}>{member.name} · {member.email}</option>)}
					</Select>
					<p id="ayuda-cuenta" className="mt-1 text-xs text-fg-muted">
						{existingOwner ? "La persona entra con su cuenta de siempre y ve este buzón junto a los que ya tiene." : "Se crea una cuenta nueva que entra con esta dirección."}
					</p>
				</div>
			) : null}
			{existingOwner ? null : <div className="flex flex-wrap gap-3">
				<div className="min-w-[200px] flex-1">
					<label htmlFor="nombre" className="text-sm font-medium text-fg">{type === "personal" ? "Nombre de la persona" : "Nombre visible (opcional)"}</label>
					<Input id="nombre" value={name} onChange={(event) => setName(event.target.value)} placeholder={type === "personal" ? "Ana Pérez" : "Ventas"} className="mt-1" />
				</div>
				{type === "personal" ? (
					<div className="min-w-[200px] flex-1">
						<label htmlFor="recuperacion" className="text-sm font-medium text-fg">Correo personal (opcional)</label>
						<Input id="recuperacion" type="email" autoComplete="off" value={resetEmail} onChange={(event) => setResetEmail(event.target.value)} placeholder="ana@gmail.com" aria-describedby="ayuda-recuperacion" className="mt-1" />
						<p id="ayuda-recuperacion" className="mt-1 text-xs text-fg-muted">
							{entry === "invitacion" ? "Ahí le llega la invitación, y también el enlace si algún día olvida su contraseña. Sin él, tú le pasas el mensaje." : "Ahí le llega el enlace si algún día olvida su contraseña."}
						</p>
					</div>
				) : null}
			</div>}
			{type === "personal" && !existingOwner ? <div className="flex flex-wrap gap-3">
				<div className="min-w-[200px] flex-1">
					<label htmlFor="entrada" className="text-sm font-medium text-fg">Cómo entra la primera vez</label>
					<Select id="entrada" aria-label="Cómo entra la primera vez" value={entry} onChange={(event) => setEntry(event.target.value as "invitacion" | "clave")} containerClassName="mt-1">
						<option value="invitacion">Con una invitación: elige su contraseña</option>
						<option value="clave">Con una contraseña que pongo yo</option>
					</Select>
				</div>
				{entry === "clave" ? (
					<div className="min-w-[200px] flex-1">
						<label htmlFor="clave" className="text-sm font-medium text-fg">Contraseña inicial</label>
						<Input id="clave" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="ayuda-clave" className="mt-1" />
						<p id="ayuda-clave" className="mt-1 text-xs text-fg-muted">Al menos 10 caracteres. Tendrás que pasársela tú.</p>
					</div>
				) : null}
			</div> : null}
			{error ? <p role="alert" className="text-sm text-danger-strong">{error}</p> : null}
			<div><Button type="submit" disabled={!ready || busy}>{busy ? "Creando…" : "Crear buzón"}</Button></div>
		</form>
	);
}
