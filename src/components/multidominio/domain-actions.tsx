"use client";

import { useState } from "react";
import RemoveDomainDialog from "@/app/(admin)/domains/RemoveDomainDialog";
import SetPrimaryDialog from "@/app/(admin)/domains/SetPrimaryDialog";
import { ApiError, requestJson } from "@/app/(admin)/domains/api";
import type { LoginEmailOffer, SetPrimaryOffer, SetPrimaryPreview } from "@/app/(admin)/domains/types";
import { MoreVertical, Star, Trash2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { useSecurityStatus } from "@/components/settings/security-status-store";
import { StepUpDialog } from "@/components/settings/step-up-dialog";
import {
	Alert, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton,
	alertDialog, confirmDestructive,
} from "@/design-system";
import { authFetch } from "@/lib/auth/client";
import type { MailboxRemovalChoice, PendingDomainDeletion } from "@/lib/domains/deletion-types";
import type { MyDomain } from "./api";

const errorText = (error: unknown) => (error instanceof Error ? error.message : "No se pudo completar la acción");

/** Una política MTA-STS o los informes TLS aún publicados frenan la eliminación hasta confirmarla a mano. */
function isPublishedPolicyError(error: unknown): error is ApiError {
	const code = error instanceof ApiError ? (error.data as { code?: string } | null)?.code : undefined;
	return code === "MTA_STS_PUBLISHED" || code === "TLS_RPT_ENABLED";
}

/** Acciones del dominio activo que antes solo estaban en Administración → Dominios: principal y eliminar. */
export function DomainActions({ domain, canManage, canSetPrimary, onChanged }: {
	domain: MyDomain;
	canManage: boolean;
	canSetPrimary: boolean;
	onChanged: () => void;
}) {
	const { t } = useLanguage();
	const { status: security } = useSecurityStatus();
	const [removing, setRemoving] = useState(false);
	const [offer, setOffer] = useState<SetPrimaryOffer | null>(null);
	// El correo de acceso que cambia con el dominio principal, a la espera de que la persona confirme que es ella.
	const [loginChange, setLoginChange] = useState<LoginEmailOffer | null>(null);
	const [busy, setBusy] = useState(false);

	if (domain.pendingDeletion || (!canManage && !canSetPrimary)) return null;

	async function run(action: () => Promise<void>) {
		setBusy(true);
		try {
			await action();
		} catch (error) {
			await alertDialog(errorText(error));
		} finally { setBusy(false); }
	}

	const remove = (mailboxes: Record<string, MailboxRemovalChoice>) => run(async () => {
		const url = `/api/domains/${domain.id}`;
		try {
			await requestJson(url, "DELETE", { mailboxes });
		} catch (error) {
			if (!isPublishedPolicyError(error)) throw error;
			const forced = await confirmDestructive({
				title: t("domains.forceRemove"),
				message: t("domains.forceScheduleConfirm", { reason: error.message, host: domain.hostname }),
				requireText: domain.hostname,
				confirmLabel: t("domains.forceRemove"),
			});
			if (!forced) return;
			await requestJson(url, "DELETE", { mailboxes, force: true, confirm: domain.hostname });
		}
		setRemoving(false);
		onChanged();
	});

	const makePrimary = (changeEmail: boolean) => run(async () => {
		await requestJson(`/api/domains/${domain.id}/primary`, "PUT");
		if (changeEmail) setLoginChange(offer?.loginEmail ?? null);
		setOffer(null);
		onChanged();
	});

	async function changeLoginEmail(stepUpToken: string) {
		if (!loginChange) return;
		// Un 401 aquí significa que no se aceptó la prueba, no que la sesión terminó.
		const response = await authFetch("/api/settings/login-email", {
			method: "PATCH",
			redirectOnUnauthorized: false,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: loginChange.next, stepUpToken }),
		}).catch(() => null);
		if (!response?.ok) {
			await alertDialog(t("domains.loginEmailFailed"));
			return;
		}
		// Se recarga para que todo lo que muestra el correo de la cuenta tome el nuevo.
		window.location.reload();
	}

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<IconButton aria-label={t("domains.actionsFor", { host: domain.hostname })} disabled={busy}><MoreVertical className="h-4 w-4" /></IconButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					{canSetPrimary ? (
						<DropdownMenuItem
							icon={<Star className="h-4 w-4" />}
							disabled={domain.isPrimary}
							onSelect={() => void run(async () => {
								const preview = await requestJson<SetPrimaryPreview>(`/api/domains/${domain.id}/primary`, "GET");
								setOffer({ domain, ...preview });
							})}
						>
							{domain.isPrimary ? "Es el dominio principal" : t("domains.setPrimary")}
						</DropdownMenuItem>
					) : null}
					{canManage ? (
						<DropdownMenuItem destructive icon={<Trash2 className="h-4 w-4" />} onSelect={() => setRemoving(true)}>
							{t("domains.removeDomain")}
						</DropdownMenuItem>
					) : null}
				</DropdownMenuContent>
			</DropdownMenu>
			{removing ? <RemoveDomainDialog domain={domain} busy={busy} onClose={() => setRemoving(false)} onConfirm={(mailboxes) => void remove(mailboxes)} /> : null}
			<SetPrimaryDialog offer={offer} busy={busy} onClose={() => setOffer(null)} onConfirm={(changeEmail) => void makePrimary(changeEmail)} />
			<StepUpDialog
				open={!!loginChange}
				hasPassword={security?.passwordSet ?? true}
				hasPasskey={(security?.passkeys.length ?? 0) > 0}
				requireSecondFactor={security?.requireSecondFactor ?? false}
				totpEnabled={security?.totpEnabled ?? false}
				action="account.login_email"
				onOpenChange={(open) => { if (!open) setLoginChange(null); }}
				onAuthorized={changeLoginEmail}
			/>
		</>
	);
}

/** Aviso de que el dominio está programado para eliminarse, con la opción de conservarlo. */
export function PendingDeletionNotice({ domain, pending, canManage, onChanged }: {
	domain: MyDomain;
	pending: PendingDomainDeletion;
	canManage: boolean;
	onChanged: () => void;
}) {
	const { t } = useLanguage();
	const [busy, setBusy] = useState(false);
	const canKeep = canManage && (!pending.started || !!pending.error);
	return (
		<Alert tone="warning" className="flex flex-wrap items-center gap-2 text-fg">
			<span>
				{t("domains.badge.pendingDelete")} · {pending.started ? t("domains.removalRunning") : t("domains.removalDate", { date: new Date(pending.deleteAfter).toLocaleDateString() })}
				{pending.error ? ` · ${pending.error}` : ""}
			</span>
			{canKeep ? (
				<Button
					variant="outline"
					size="sm"
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						try {
							await requestJson(`/api/domains/${domain.id}/deletion`, "DELETE");
							onChanged();
						} catch (error) {
							await alertDialog(errorText(error));
						} finally { setBusy(false); }
					}}
				>
					{t("domains.keepDomain")}
				</Button>
			) : null}
		</Alert>
	);
}
