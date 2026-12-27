import type { ArchiveListItem, ArchiveMailbox } from "@/lib/mail-archive/types";
import { formatUserDate, parseUserDateTimeLocal } from "@/lib/time/utils";

const DAY_MS = 24 * 60 * 60 * 1000;

export const formatArchiveDate = (value: string) => formatUserDate(value, { dateStyle: "medium", timeStyle: "short" });

/** Las fechas del filtro son días completos en la zona horaria de quien mira. */
export function archiveParams(input: { query: string; mailboxId: string; state: string; from: string; to: string }): URLSearchParams {
	const params = new URLSearchParams();
	if (input.query.trim()) params.set("q", input.query.trim());
	if (input.mailboxId) params.set("buzon", input.mailboxId);
	if (input.state !== "todos") params.set("estado", input.state);
	const from = input.from ? parseUserDateTimeLocal(`${input.from}T00:00`) : null;
	if (from) params.set("desde", from.toISOString());
	if (input.to) {
		const next = new Date(new Date(`${input.to}T00:00:00Z`).getTime() + DAY_MS);
		const to = Number.isNaN(next.getTime()) ? null : parseUserDateTimeLocal(`${next.toISOString().slice(0, 10)}T00:00`);
		if (to) params.set("hasta", to.toISOString());
	}
	return params;
}

export function mailboxLabel(mailbox: ArchiveMailbox): string {
	if (mailbox.deleted) return `${mailbox.address} (buzón borrado)`;
	return mailbox.accountOff ? `${mailbox.address} (cuenta desactivada)` : mailbox.address;
}

/** Dónde está hoy el correo, en palabras. */
export function stateLabel(message: Pick<ArchiveListItem, "deletedAt" | "status">): { label: string; variant: "warning" | "outline" } | null {
	if (message.deletedAt) return { label: "Borrado", variant: "warning" };
	if (message.status === "trash") return { label: "En papelera", variant: "warning" };
	if (message.status === "spam") return { label: "En spam", variant: "outline" };
	return null;
}

export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
