export type ArchiveState = "todos" | "activos" | "borrados";

export type ArchiveFilters = {
	query: string;
	mailboxId: string | null;
	state: ArchiveState;
	/** Desde (incluido) y hasta (excluido). */
	from: Date | null;
	to: Date | null;
	cursor: ArchiveCursor | null;
};

export type ArchiveCursor = { createdAt: Date; id: string };

export type ArchiveRow = {
	id: string;
	mailboxId: string | null;
	direction: "inbound" | "outbound";
	fromAddr: string;
	toAddr: string;
	subject: string | null;
	snippet: string | null;
	status: string;
	createdAt: Date;
	/** Cuándo se borró de verdad; null si el correo sigue en el buzón. */
	deletedAt: Date | null;
};

export type ArchiveListItem = Omit<ArchiveRow, "createdAt" | "deletedAt"> & { createdAt: string; deletedAt: string | null; mailbox: string | null };

export type ArchiveMailbox = {
	id: string;
	address: string;
	ownerName: string | null;
	ownerEmail: string | null;
	/** El buzón ya no existe. */
	deleted: boolean;
	/** La cuenta de su dueño está desactivada o eliminada. */
	accountOff: boolean;
};

export type ArchiveAttachment = { id: string; filename: string; contentType: string; size: number };

export type ArchiveDetail = ArchiveListItem & {
	ccAddr: string | null;
	bccAddr: string | null;
	replyTo: string | null;
	textBody: string | null;
	htmlBody: string | null;
	hasOriginal: boolean;
	attachments: ArchiveAttachment[];
};
