"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Select } from "@/design-system";
import { multidominioApi, PERMISSION_LABEL, type MailboxPermission, type SharedAccess } from "./api";

/**
 * Quién ve un buzón compartido (F08). Lo usan el superadmin y el admin del dominio desde la
 * consola; la API solo ofrece personas del mismo dominio (F08-N1).
 */
export function SharedAccessDialog({ mailbox, address, onClose }: { mailbox: string; address: string; onClose: () => void }) {
	const [access, setAccess] = useState<SharedAccess | null>(null);
	const [userId, setUserId] = useState("");
	const [permission, setPermission] = useState<MailboxPermission>("read_only");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(async () => {
		try {
			setAccess(await multidominioApi.sharedAccess(mailbox));
		} catch (err) {
			setError(err instanceof Error ? err.message : "No se pudo cargar el acceso");
		}
	}, [mailbox]);
	useEffect(() => { void load(); }, [load]);

	const memberIds = new Set(access?.members.map((member) => member.userId));
	const candidates = access?.availableUsers.filter((user) => !memberIds.has(user.id)) ?? [];

	async function run(action: () => Promise<unknown>) {
		setBusy(true); setError(null);
		try {
			await action();
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "No se pudo completar la acción");
		} finally { setBusy(false); }
	}

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent closeLabel="Cerrar">
				<DialogHeader>
					<DialogTitle>Acceso a {address}</DialogTitle>
					<DialogDescription>Solo puedes darlo a personas de este dominio.</DialogDescription>
				</DialogHeader>
				{!access && !error ? <p className="mt-4 text-sm text-fg-muted">Cargando…</p> : null}
				{access ? (
					<ul className="mt-4 divide-y divide-line-subtle" aria-label="Personas con acceso">
						{access.members.length === 0 ? <li className="py-3 text-sm text-fg-muted">Nadie más ve este buzón todavía.</li> : null}
						{access.members.map((member) => (
							<li key={member.userId} className="flex flex-wrap items-center gap-3 py-3 text-sm">
								<div className="min-w-0 flex-1">
									<div className="font-medium text-fg">{member.userName}</div>
									<div className="text-xs text-fg-muted">{member.userEmail} · {PERMISSION_LABEL[member.permission] ?? member.permission}</div>
								</div>
								<Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => multidominioApi.revokeAccess(mailbox, member.userId))} aria-label={`Quitar acceso a ${member.userEmail}`}>Quitar</Button>
							</li>
						))}
					</ul>
				) : null}
				{access ? (
					<form
						className="mt-4 grid gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							if (!userId) return;
							void run(async () => {
								await multidominioApi.grantAccess(mailbox, userId, permission);
								setUserId("");
							});
						}}
					>
						<div className="grid gap-1">
							<label htmlFor="acceso-persona" className="text-sm font-medium text-fg">Persona</label>
							<Select id="acceso-persona" value={userId} onChange={(event) => setUserId(event.target.value)} placeholder={candidates.length ? "Elige una persona" : "No hay más personas en este dominio"} disabled={!candidates.length}>
								{candidates.map((user) => <option key={user.id} value={user.id}>{user.name} ({user.email})</option>)}
							</Select>
						</div>
						<div className="grid gap-1">
							<label htmlFor="acceso-permiso" className="text-sm font-medium text-fg">Permiso</label>
							<Select id="acceso-permiso" value={permission} onChange={(event) => setPermission(event.target.value as MailboxPermission)}>
								{(Object.keys(PERMISSION_LABEL) as MailboxPermission[]).map((key) => <option key={key} value={key}>{PERMISSION_LABEL[key]}</option>)}
							</Select>
						</div>
						<div><Button type="submit" disabled={!userId || busy}>Dar acceso</Button></div>
					</form>
				) : null}
				{error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
			</DialogContent>
		</Dialog>
	);
}
