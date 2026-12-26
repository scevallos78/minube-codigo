"use client";

import type { PendingDomainDeletion } from "@/lib/domains/deletion-types";

export type MyDomain = { id: string; hostname: string; status: string; role: "superadmin" | "admin" | "usuario"; isPrimary: boolean; pendingDeletion: PendingDomainDeletion | null };
export type DnsRecord = { purpose: string; type: string; name: string; value: string; priority?: number; status?: "encontrado" | "falta" | "distinto" };
export type DomainMailbox = { id: string; localPart: string; displayName: string | null; type: "personal" | "shared"; ownerId: string; ownerName: string; ownerEmail: string; ownerDisabled: boolean };
export type DomainMember = { userId: string; name: string; email: string; role: "admin" | "usuario"; neverSignedIn: boolean; canSendAccess: boolean; /** Correo de recuperación, parcialmente oculto. */ recoveryHint: string | null };
/** Cuenta con buzón en el dominio; `role` es null si no es miembro. */
export type DomainAccount = Omit<DomainMember, "role"> & { role: DomainMember["role"] | null };
export type AccessDelivery = { email: string; message: string; sentTo: string | null; sendFailed: boolean };
export type MailboxPermission = "read_only" | "send_on_behalf" | "send_as" | "full_access";
export type SharedAccess = {
	members: { id: string; userId: string; userEmail: string; userName: string; permission: MailboxPermission }[];
	availableUsers: { id: string; email: string; name: string }[];
};
export const PERMISSION_LABEL: Record<MailboxPermission, string> = {
	read_only: "Solo leer",
	send_on_behalf: "Enviar en nombre de",
	send_as: "Enviar como el buzón",
	full_access: "Acceso total",
};

export class ApiError extends Error {
	constructor(public status: number, public code: string | undefined, message: string) {
		super(message);
	}
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		...init,
		credentials: "same-origin",
		headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) },
		cache: "no-store",
	});
	const body = (await response.json().catch(() => ({}))) as { error?: unknown; code?: string };
	if (!response.ok) {
		const message = typeof body?.error === "string" ? body.error : "No se pudo completar la acción";
		throw new ApiError(response.status, body.code, message);
	}
	return body as unknown as T;
}

export const multidominioApi = {
	myDomains: () => request<{ superadmin: boolean; canManageDomains: boolean; canSetPrimary: boolean; domains: MyDomain[] }>("/api/me/domains"),
	addDomain: (hostname: string) => request<{ domain: { id: string; hostname: string } }>("/api/domains", { method: "POST", body: JSON.stringify({ hostname }) }),
	sendgrid: (id: string) => request<{ domain: { id: string; hostname: string; status: string; sendingEnabled: boolean }; sendgrid: { dnsRecords: DnsRecord[]; mode: "api" | "simulado"; sgDomainAuthId: number | null; parseConfigured: boolean; authValid: boolean; mxValid: boolean; lastCheckedAt: number | null; lastError: string | null } }>(`/api/domains/${id}/sendgrid`),
	verify: (id: string) => request<{ records: DnsRecord[]; active: boolean; authValid: boolean; mxValid: boolean; parseConfigured: boolean }>(`/api/domains/${id}/verify`, { method: "POST" }),
	mailboxes: (id: string) => request<{ mailboxes: DomainMailbox[] }>(`/api/domains/${id}/mailboxes`),
	createMailbox: (id: string, input: { localPart: string; type: "personal" | "shared"; displayName?: string; account?: { name: string; password?: string; resetEmail?: string }; ownerUserId?: string }) =>
		request<{ mailbox: { id: string; address: string }; access: AccessDelivery | null }>(`/api/domains/${id}/mailboxes`, { method: "POST", body: JSON.stringify(input) }),
	/** Enlace nuevo para que la persona elija su contraseña; con `send` además se le envía por correo. */
	sendAccess: (id: string, userId: string, input: { send: boolean; email?: string }) =>
		request<{ access: AccessDelivery }>(`/api/domains/${id}/members/${userId}/access`, { method: "POST", body: JSON.stringify(input) }),
	members: (id: string) => request<{ members: DomainMember[]; accounts: DomainAccount[]; canEdit: boolean }>(`/api/domains/${id}/admins`),
	sharedAccess: (mailboxId: string) => request<SharedAccess>(`/api/mailboxes/${mailboxId}/access`),
	grantAccess: (mailboxId: string, userId: string, permission: MailboxPermission) =>
		request<{ ok: true }>(`/api/mailboxes/${mailboxId}/access`, { method: "POST", body: JSON.stringify({ userId, permission }) }),
	revokeAccess: (mailboxId: string, userId: string) =>
		request<{ ok: true }>(`/api/mailboxes/${mailboxId}/access?userId=${encodeURIComponent(userId)}`, { method: "DELETE" }),
	/** Suma una cuenta existente (de otro dominio) como usuaria de este dominio. Solo superadmin. */
	addMember: (id: string, email: string) =>
		request<{ member: DomainMember; alreadyMember: boolean }>(`/api/domains/${id}/members`, { method: "POST", body: JSON.stringify({ email }) }),
	setAdmin: (id: string, userId: string, admin: boolean) =>
		request<{ ok: true }>(`/api/domains/${id}/admins`, { method: admin ? "POST" : "DELETE", body: JSON.stringify({ userId }) }),
};

const STORAGE_KEY = "multidominio:dominio-activo";

export function rememberDomain(hostname: string) {
	try { localStorage.setItem(STORAGE_KEY, hostname); } catch { /* modo privado */ }
}

export function rememberedDomain(): string | null {
	try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

/** Color de dominio dom-1..dom-8 estable por nombre (nunca es la única señal: va con el nombre). */
export function domainColorIndex(hostname: string): number {
	let hash = 0;
	for (const char of hostname) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return (hash % 8) + 1;
}

export const ROLE_LABEL: Record<MyDomain["role"], string> = { superadmin: "Superadmin", admin: "Admin de dominio", usuario: "Usuario" };
