import { authFetch } from "@/lib/auth/client";
import type { ArchiveDetail, ArchiveListItem, ArchiveMailbox } from "@/lib/mail-archive/types";

async function read<T>(url: string): Promise<T> {
	const response = await authFetch(url);
	const body = (await response.json().catch(() => ({}))) as T & { error?: string };
	if (!response.ok) throw new Error(body.error ?? "No se pudo abrir el archivo de correos");
	return body;
}

const base = "/api/archive";
export const originalUrl = (id: string) => `${base}/${encodeURIComponent(id)}/original`;
export const attachmentUrl = (id: string, attachmentId: string) => `${base}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`;

export const fetchArchive = (params: URLSearchParams) => read<{ messages: ArchiveListItem[]; nextCursor: string | null }>(`${base}?${params}`);
export const fetchArchiveMailboxes = () => read<{ mailboxes: ArchiveMailbox[] }>(`${base}/mailboxes`);
export const fetchArchiveMessage = (id: string) => read<{ message: ArchiveDetail }>(`${base}/${encodeURIComponent(id)}`);
export const fetchAttachmentRisk = (id: string, attachmentId: string) => read<{ level: string }>(`${attachmentUrl(id, attachmentId)}?riesgo=1`);
