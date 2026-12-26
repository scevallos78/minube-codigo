"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, Button, Dialog, DialogContent, DialogHeader, DialogTitle, IconButton, Input } from "@/design-system";
import { Check, Copy, Inbox, Plus, RefreshCw, Settings, ShieldCheck } from "@/components/icons";
import { DomainActions, PendingDeletionNotice } from "@/components/multidominio/domain-actions";
import { DomainSwitcher } from "@/components/multidominio/domain-switcher";
import { AccountCreatedDialog, SendAccessDialog } from "@/components/multidominio/account-access";
import { NewMailboxForm } from "@/components/multidominio/new-mailbox-form";
import { SharedAccessDialog } from "@/components/multidominio/shared-access";
import {
	ApiError, ROLE_LABEL, multidominioApi, rememberDomain, rememberedDomain,
	type AccessDelivery, type DnsRecord, type DomainAccount, type DomainMailbox, type DomainMember, type MyDomain,
} from "@/components/multidominio/api";

const SOURCE_URL = process.env.NEXT_PUBLIC_SOURCE_URL || "https://github.com/scevallos78/minube-codigo";

const PURPOSE_LABEL: Record<string, string> = { recepcion: "Recibir correo", envio: "Rebotes de envío", spf: "SPF", dkim: "DKIM", dmarc: "DMARC" };
const STATUS_LABEL: Record<string, string> = { encontrado: "Encontrado", falta: "Falta", distinto: "Distinto" };

type DnsView = { records: DnsRecord[]; mode: string; status: string; sendingEnabled: boolean; incomplete: boolean; lastError: string | null };

/**
 * Si el alta en SendGrid quedó a medias se avisa. Sin autenticación creada, los registros de envío
 * guardados son de ejemplo: no se muestran para que nadie los copie en su DNS.
 */
function dnsView({ domain, sendgrid }: Awaited<ReturnType<typeof multidominioApi.sendgrid>>): DnsView {
	const real = sendgrid.mode === "api";
	const noAuth = real && sendgrid.sgDomainAuthId == null;
	return {
		records: noAuth ? sendgrid.dnsRecords.filter((record) => record.purpose === "recepcion" || record.purpose === "dmarc") : sendgrid.dnsRecords,
		mode: sendgrid.mode,
		status: domain.status,
		sendingEnabled: domain.sendingEnabled,
		incomplete: noAuth || (real && !sendgrid.parseConfigured),
		lastError: sendgrid.lastError,
	};
}

function StatusPill({ status }: { status?: string }) {
	if (!status) return <span className="text-xs text-fg-muted">Sin comprobar</span>;
	// El texto va en color de primer plano para cumplir el contraste; el tono lo dan el fondo y el icono.
	const tone = status === "encontrado" ? "bg-success-tint text-fg" : status === "distinto" ? "bg-warning-tint text-fg" : "bg-danger-tint text-danger-strong";
	return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{status === "encontrado" ? <Check className="h-3 w-3 text-success" aria-hidden="true" /> : null}{STATUS_LABEL[status] ?? status}</span>;
}

function CopyButton({ value, label }: { value: string; label: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<IconButton
			aria-label={`Copiar ${label}`}
			onClick={async () => { await navigator.clipboard.writeText(value).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
		>
			{copied ? <Check className="h-4 w-4 text-accent" /> : <Copy className="h-4 w-4" />}
		</IconButton>
	);
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
	return (
		<section className="min-w-0 rounded-2xl border border-line-subtle bg-surface p-4 sm:p-6">
			<div className="mb-4 flex flex-wrap items-start justify-between gap-4">
				<div>
					<h2 className="text-lg font-semibold text-fg">{title}</h2>
					{description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
				</div>
				{action}
			</div>
			{children}
		</section>
	);
}

function AddDomainDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
	const [hostname, setHostname] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent closeLabel="Cerrar" aria-describedby={undefined}>
			<form
				onSubmit={async (event) => {
					event.preventDefault();
					setBusy(true); setError(null);
					try {
						const result = await multidominioApi.addDomain(hostname);
						onAdded(result.domain.id);
					} catch (err) {
						setError(err instanceof ApiError && err.status === 400 ? "Escribe un dominio válido, por ejemplo spacio.lat" : err instanceof Error ? err.message : "No se pudo agregar");
					} finally { setBusy(false); }
				}}
			>
				<DialogHeader className="mb-4">
					<DialogTitle>Agregar dominio</DialogTitle>
				</DialogHeader>
				<label htmlFor="hostname" className="text-sm font-medium text-fg">Dominio</label>
				<Input id="hostname" autoFocus value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="spacio.lat" aria-describedby={error ? "error-agregar" : undefined} className="mt-1" />
				<p className="mt-2 text-xs text-fg-muted">Después te mostramos los registros DNS que hay que copiar en tu proveedor de dominio.</p>
				{error ? <p id="error-agregar" role="alert" className="mt-2 text-sm text-danger-strong">{error}</p> : null}
				<div className="mt-6 flex justify-end gap-2">
					<Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
					<Button type="submit" disabled={busy || !hostname.trim()}>{busy ? "Agregando…" : "Agregar dominio"}</Button>
				</div>
			</form>
			</DialogContent>
		</Dialog>
	);
}

/** Superadmin: suma a este dominio una cuenta que ya existe en otro, como usuaria (sin crear otra cuenta). */
function AddMemberForm({ domain, onAdded }: { domain: MyDomain; onAdded: (message: string) => void }) {
	const [email, setEmail] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	return (
		<form
			className="mt-4 grid gap-2 border-t border-line-subtle pt-4"
			onSubmit={async (event) => {
				event.preventDefault();
				setBusy(true); setError(null);
				try {
					const result = await multidominioApi.addMember(domain.id, email.trim());
					setEmail("");
					onAdded(result.alreadyMember ? `${result.member.email} ya era miembro de ${domain.hostname}` : `${result.member.email} ahora es usuaria de ${domain.hostname}`);
				} catch (err) {
					setError(err instanceof Error ? err.message : "No se pudo sumar la cuenta");
				} finally { setBusy(false); }
			}}
		>
			<label htmlFor="sumar-cuenta" className="text-sm font-medium text-fg">Sumar una cuenta existente</label>
			<div className="flex flex-wrap items-center gap-2">
				<Input id="sumar-cuenta" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="carla@otrodominio.com" aria-describedby="ayuda-sumar" className="min-w-[220px] flex-1" />
				<Button type="submit" variant="outline" disabled={!email.includes("@") || busy}>{busy ? "Sumando…" : "Sumar como usuaria"}</Button>
			</div>
			<p id="ayuda-sumar" className="text-xs text-fg-muted">Usa el correo con el que la persona ya entra. Después puedes crearle un buzón aquí con esa misma cuenta.</p>
			{error ? <p role="alert" className="text-sm text-danger-strong">{error}</p> : null}
		</form>
	);
}

export default function ConsolaPage() {
	return <Suspense fallback={null}><Consola /></Suspense>;
}

function Consola() {
	const router = useRouter();
	const searchParams = useSearchParams();
	const [state, setState] = useState<{ loading: boolean; error: string | null; superadmin: boolean; canManageDomains: boolean; canSetPrimary: boolean; domains: MyDomain[] }>({ loading: true, error: null, superadmin: false, canManageDomains: false, canSetPrimary: false, domains: [] });
	const [activeId, setActiveId] = useState<string | null>(null);
	const [adding, setAdding] = useState(false);
	const loadSeq = useRef(0);
	const [announce, setAnnounce] = useState("");
	const [dns, setDns] = useState<DnsView | null>(null);
	const [dataError, setDataError] = useState<string | null>(null);
	const [verifyError, setVerifyError] = useState<string | null>(null);
	const [mailboxes, setMailboxes] = useState<DomainMailbox[] | null>(null);
	const [members, setMembers] = useState<{ list: DomainMember[]; accounts: DomainAccount[]; canEdit: boolean } | null>(null);
	const [verifying, setVerifying] = useState(false);
	const [showForm, setShowForm] = useState(false);
	const [sharing, setSharing] = useState<{ id: string; address: string } | null>(null);

	const [created, setCreated] = useState<AccessDelivery | null>(null);
	const [sendingAccess, setSendingAccess] = useState<DomainAccount | null>(null);

	const loadDomains = useCallback(async (selectId?: string) => {
		try {
			const result = await multidominioApi.myDomains();
			const wanted = selectId ?? searchParams.get("d") ?? rememberedDomain();
			const active = result.domains.find((domain) => domain.id === wanted || domain.hostname === wanted)
				?? result.domains.find((domain) => domain.role !== "usuario") ?? result.domains[0] ?? null;
			setState({ loading: false, error: null, superadmin: result.superadmin, canManageDomains: result.canManageDomains, canSetPrimary: result.canSetPrimary, domains: result.domains });
			setActiveId(active?.id ?? null);
		} catch (err) {
			setState((previous) => ({ ...previous, loading: false, error: err instanceof Error ? err.message : "Error al cargar" }));
		}
	}, [searchParams]);

	useEffect(() => { void loadDomains(); }, [loadDomains]);

	const active = state.domains.find((domain) => domain.id === activeId) ?? null;
	const canAdmin = !!active && active.role !== "usuario";

	const loadDomainData = useCallback(async (domain: MyDomain) => {
		const load = ++loadSeq.current;
		setDns(null); setMailboxes(null); setMembers(null); setDataError(null); setVerifyError(null);
		try {
			const [sg, mb, mem] = await Promise.all([
				multidominioApi.sendgrid(domain.id),
				multidominioApi.mailboxes(domain.id),
				multidominioApi.members(domain.id),
			]);
			// Si mientras tanto se eligió otro dominio, esta respuesta ya no es la que se está viendo.
			if (load !== loadSeq.current) return;
			setDns(dnsView(sg));
			setMailboxes(mb.mailboxes);
			setMembers({ list: mem.members, accounts: mem.accounts, canEdit: mem.canEdit });
		} catch (err) {
			if (load !== loadSeq.current) return;
			setDataError(err instanceof Error ? err.message : "Error al cargar");
		}
	}, []);

	async function verify(domain: MyDomain) {
		const load = loadSeq.current;
		setVerifying(true); setVerifyError(null);
		try {
			const result = await multidominioApi.verify(domain.id);
			const sg = await multidominioApi.sendgrid(domain.id);
			if (load !== loadSeq.current) return;
			setDns(dnsView(sg));
			setAnnounce(result.active ? `${domain.hostname} verificado` : `${domain.hostname}: faltan registros`);
			if (result.active) void loadDomains(domain.id);
		} catch (err) {
			if (load === loadSeq.current) setVerifyError(err instanceof Error ? err.message : "No se pudo comprobar");
		} finally { setVerifying(false); }
	}

	useEffect(() => {
		if (!active || !canAdmin) return;
		rememberDomain(active.hostname);
		const url = new URL(window.location.href);
		url.searchParams.set("d", active.hostname);
		window.history.replaceState(null, "", url);
		setAnnounce(`Dominio activo: ${active.hostname}`);
		void loadDomainData(active);
	}, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

	if (state.loading) return <main className="p-8"><div className="h-10 w-64 animate-pulse rounded-full bg-surface-muted" /></main>;

	const accountById = new Map((members?.accounts ?? []).map((account) => [account.userId, account]));

	return (
		<>
			{state.superadmin ? <div className="h-0.5 bg-accent" aria-hidden="true" /> : null}
			<header className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-subtle bg-surface px-4 py-3 sm:px-6">
				<span className="text-base font-semibold text-fg">Consola</span>
				<DomainSwitcher
					domains={state.domains.filter((domain) => domain.role !== "usuario")}
					activeId={activeId}
					superadmin={state.superadmin}
					onSelect={(domain) => setActiveId(domain.id)}
					onAddDomain={state.canManageDomains ? () => setAdding(true) : undefined}
				/>
				{state.superadmin ? <span className="rounded-full bg-accent-surface px-3 py-1 text-xs font-medium text-accent">Superadmin</span> : null}
				<div className="ml-auto flex items-center gap-2">
					{active && canAdmin ? <DomainActions domain={active} canManage={state.canManageDomains} canSetPrimary={state.canSetPrimary} onChanged={() => void loadDomains(active.id)} /> : null}
					{state.superadmin ? <Button asChild variant="outline" size="sm"><Link href="/admin"><Settings className="mr-1 h-4 w-4" /> Administración</Link></Button> : null}
					<Button variant="outline" size="sm" onClick={() => router.push("/inbox")}><Inbox className="mr-1 h-4 w-4" /> Mi bandeja</Button>
				</div>
			</header>
			<p aria-live="polite" className="sr-only">{announce}</p>

			<main id="main-content" className="mx-auto grid max-w-5xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 sm:py-8">
				{state.error ? <Alert tone="danger" role="alert" className="flex flex-wrap items-center gap-2">{state.error} <Button variant="ghost" size="sm" onClick={() => void loadDomains()}>Reintentar</Button></Alert> : null}

				{!active || !canAdmin ? (
					<Section title={state.superadmin ? "Aún no hay dominios" : "No administras ningún dominio"} description={state.superadmin ? "Agrega el primer dominio para crear sus buzones." : "Pide al superadmin que te nombre admin de un dominio."}>
						{state.canManageDomains ? <Button onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" /> Agregar dominio</Button> : null}
					</Section>
				) : (
					<>
						{active.pendingDeletion ? <PendingDeletionNotice domain={active} pending={active.pendingDeletion} canManage={state.canManageDomains} onChanged={() => void loadDomains(active.id)} /> : null}
						{dataError ? <Alert tone="danger" role="alert" className="flex flex-wrap items-center gap-2">No se pudo cargar {active.hostname}: {dataError} <Button variant="ghost" size="sm" onClick={() => void loadDomainData(active)}>Reintentar</Button></Alert> : null}
						<Section
							title={`Registros DNS de ${active.hostname}`}
							description="Cópialos en el panel de tu proveedor de dominio. Cuando estén publicados, pulsa Verificar."
							action={
								<div className="flex items-center gap-3">
									{dns?.status === "active" ? <span className="inline-flex items-center gap-1 text-sm text-fg"><ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" /> Verificado</span> : <span className="inline-flex items-center gap-1 text-sm text-fg"><span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />Sin verificar</span>}
									<Button
										variant="outline"
										disabled={verifying}
										onClick={() => void verify(active)}
									>
										<RefreshCw className={`mr-1 h-4 w-4 ${verifying ? "animate-spin" : ""}`} /> {verifying ? "Comprobando…" : "Verificar"}
									</Button>
								</div>
							}
						>
							{dns?.mode === "simulado" ? <Alert tone="warning" className="mb-3 text-xs text-fg">Modo local: SendGrid aún no está conectado, así que DKIM y el subdominio de envío son valores de ejemplo. Con la clave de SendGrid se muestran los reales.</Alert> : null}
							{verifyError ? <Alert tone="danger" role="alert" className="mb-3 text-xs">No se pudo verificar: {verifyError}</Alert> : null}
							{dns?.incomplete ? (
								<Alert tone="warning" role="alert" className="mb-3 text-xs text-fg">
									<p>SendGrid no terminó de dar de alta {active.hostname}, así que todavía no puede recibir ni enviar. Pulsa Verificar para volver a intentarlo.</p>
									{state.superadmin && dns.lastError ? <p className="mt-1 break-all text-fg-muted">Detalle: {dns.lastError}</p> : null}
								</Alert>
							) : null}
							<div className="relative overflow-x-auto">
								<table className="w-full text-left text-sm">
									<caption className="sr-only">Registros DNS de {active.hostname}</caption>
									<thead><tr className="border-b border-line-subtle text-xs uppercase text-fg-muted"><th className="py-2 pr-4">Para</th><th className="py-2 pr-4">Tipo</th><th className="py-2 pr-4">Nombre</th><th className="py-2 pr-4">Valor</th><th className="py-2">Estado</th></tr></thead>
									<tbody>
										{(dns?.records ?? []).map((record) => (
											<tr key={`${record.type}-${record.name}-${record.value}`} className="border-b border-line-subtle last:border-0">
												<td className="py-3 pr-4 text-fg">{PURPOSE_LABEL[record.purpose] ?? record.purpose}</td>
												<td className="py-3 pr-4 font-mono text-xs">{record.type}</td>
												<td className="py-3 pr-4"><span className="font-mono text-xs break-all">{record.name}</span><CopyButton value={record.name} label={`nombre ${record.name}`} /></td>
												<td className="py-3 pr-4"><span className="font-mono text-xs break-all">{record.priority ? `${record.priority} ` : ""}{record.value}</span><CopyButton value={record.value} label={`valor de ${record.name}`} /></td>
												<td className="py-3"><StatusPill status={record.status} /></td>
											</tr>
										))}
										{!dns && !dataError ? <tr><td colSpan={5} className="py-6"><div className="h-4 w-full animate-pulse rounded bg-surface-muted" /></td></tr> : null}
									</tbody>
								</table>
							</div>
						</Section>

						<Section
							title="Buzones"
							description={mailboxes ? `${mailboxes.length} ${mailboxes.length === 1 ? "buzón" : "buzones"} en ${active.hostname}` : undefined}
							action={<Button onClick={() => setShowForm((value) => !value)}><Plus className="mr-1 h-4 w-4" /> Nuevo buzón</Button>}
						>
							{showForm ? <div className="mb-4"><NewMailboxForm domain={active} members={members?.list ?? []} onCreated={(access) => { setShowForm(false); setCreated(access); setAnnounce("Buzón creado"); void loadDomainData(active); }} /></div> : null}
							<div className="relative overflow-x-auto">
							<table className="w-full text-left text-sm">
								<caption className="sr-only">Buzones de {active.hostname}</caption>
								<thead><tr className="border-b border-line-subtle text-xs uppercase text-fg-muted"><th className="py-2 pr-4">Buzón</th><th className="py-2 pr-4">Tipo</th><th className="py-2 pr-4">Cuenta</th><th className="py-2 pr-4">Estado</th><th className="py-2"><span className="sr-only">Acciones</span></th></tr></thead>
								<tbody>
									{(mailboxes ?? []).map((mailbox) => (
										<tr key={mailbox.id} className="h-16 border-b border-line-subtle last:border-0 hover:bg-canvas-hover">
											<td className="pr-4"><div className="font-semibold text-fg">{mailbox.displayName || mailbox.localPart}</div><div className="text-xs text-fg-muted">{mailbox.localPart}@{active.hostname}</div></td>
											<td className="pr-4 text-fg">{mailbox.type === "shared" ? "Compartido" : "Personal"}</td>
											<td className="pr-4 text-fg-muted">{mailbox.ownerEmail}{mailbox.type === "personal" && accountById.get(mailbox.ownerId)?.neverSignedIn ? <div className="text-xs text-fg">Aún no ha entrado</div> : null}</td>
											<td className="pr-4">{dns?.status === "active"
												? <span className="inline-flex items-center gap-1 text-xs text-fg"><span className="h-2 w-2 rounded-full bg-success-accent" aria-hidden="true" />Activo</span>
												: <span className="inline-flex items-center gap-1 text-xs text-fg"><span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />Pendiente · Esperando verificación DNS</span>}</td>
											<td className="text-right">{mailbox.type === "shared"
												? <Button variant="outline" size="sm" onClick={() => setSharing({ id: mailbox.id, address: `${mailbox.localPart}@${active.hostname}` })}>Acceso</Button>
												: accountById.get(mailbox.ownerId)?.canSendAccess
													? <Button variant="outline" size="sm" aria-label={`Enviar acceso a ${mailbox.ownerEmail}`} onClick={() => setSendingAccess(accountById.get(mailbox.ownerId) ?? null)}>Enviar acceso</Button>
													: null}</td>
										</tr>
									))}
									{mailboxes && mailboxes.length === 0 ? <tr><td colSpan={5} className="py-8 text-center text-sm text-fg-muted">{active.hostname} aún no tiene buzones.</td></tr> : null}
									{!mailboxes && !dataError ? <tr><td colSpan={5} className="py-6"><div className="h-4 w-full animate-pulse rounded bg-surface-muted" /></td></tr> : null}
								</tbody>
							</table>
							</div>
							{sharing ? <SharedAccessDialog mailbox={sharing.id} address={sharing.address} onClose={() => setSharing(null)} /> : null}
							{created ? <AccountCreatedDialog access={created} onClose={() => setCreated(null)} /> : null}
							{sendingAccess ? <SendAccessDialog domainId={active.id} member={sendingAccess} onClose={() => { setSendingAccess(null); void loadDomainData(active); }} /> : null}
						</Section>

						<Section title="Personas y administradores" description={members?.canEdit ? "Como superadmin puedes sumar cuentas de otros dominios y nombrar o quitar admins." : "Solo el superadmin cambia quién administra el dominio."}>
							<ul className="divide-y divide-line-subtle">
								{(members?.list ?? []).map((member) => (
									<li key={member.userId} className="flex items-center gap-3 py-3 text-sm">
										<div className="min-w-0 flex-1"><div className="font-medium text-fg">{member.name}</div><div className="text-xs text-fg-muted">{member.email}</div></div>
										<span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg">{ROLE_LABEL[member.role]}</span>
										{members?.canEdit ? (
											<Button variant="outline" size="sm" onClick={async () => { await multidominioApi.setAdmin(active.id, member.userId, member.role !== "admin"); void loadDomainData(active); }}>
												{member.role === "admin" ? "Quitar admin" : "Hacer admin"}
											</Button>
										) : null}
									</li>
								))}
								{members && members.list.length === 0 ? <li className="py-4 text-sm text-fg-muted">Nadie más tiene cuenta en este dominio todavía.</li> : null}
							</ul>
							{members?.canEdit ? <AddMemberForm domain={active} onAdded={(message) => { setAnnounce(message); void loadDomainData(active); }} /> : null}
						</Section>
					</>
				)}
				<footer className="pb-8 text-center text-xs text-fg">
					Software libre bajo AGPL-3.0, basado en Mailflare. <a className="underline" href={SOURCE_URL} target="_blank" rel="noreferrer">Código fuente</a>
				</footer>
			</main>
			{adding ? <AddDomainDialog onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); void loadDomains(id); }} /> : null}
		</>
	);
}
