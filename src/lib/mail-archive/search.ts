import { and, desc, eq, gte, isNotNull, lt, notExists, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { mailArchive, mailArchiveAttachments, mailArchiveMailboxes, mailboxes, messageAttachments, messages, users } from "@/db/schema";
import { containsLike } from "@/db/sql";
import { ARCHIVE_PAGE_SIZE, NOT_ARCHIVED_STATUSES } from "./constants";
import type { ArchiveDetail, ArchiveFilters, ArchiveListItem, ArchiveMailbox, ArchiveRow } from "./types";
import { encodeCursor, mergeArchiveRows } from "./utils";

/*
 * Lo que ve el superadmin es la suma de dos sitios: `messages` (lo que sigue en los buzones, también los de cuentas
 * desactivadas) y `mail_archive` (lo borrado). Un correo cuyo buzón se borró queda en los dos; manda el archivo, que
 * recuerda de qué buzón era. Tras restaurar un respaldo también puede estar en los dos; ahí manda el vivo.
 */

type Db = ReturnType<typeof getDb>;
type Source = typeof messages | typeof mailArchive;

const liveScope = (db: Db) => and(
	eq(messages.privateDraft, false),
	notInArray(messages.status, [...NOT_ARCHIVED_STATUSES]),
	or(isNotNull(messages.mailboxId), notExists(db.select({ one: sql`1` }).from(mailArchive).where(eq(mailArchive.id, messages.id)))),
);
const archivedScope = (db: Db) => notExists(db.select({ one: sql`1` }).from(messages).where(and(eq(messages.id, mailArchive.id), isNotNull(messages.mailboxId))));

function filterConditions(source: Source, filters: ArchiveFilters): (SQL | undefined)[] {
	const columns: AnyColumn[] = [source.subject, source.fromAddr, source.toAddr, source.ccAddr, source.bccAddr, source.snippet, source.textBody];
	return [
		// Cada palabra tiene que aparecer en algún campo.
		...filters.query.split(/\s+/).filter(Boolean).slice(0, 8).map((term) => or(...columns.map((column) => containsLike(column, term)))),
		filters.mailboxId ? eq(source.mailboxId, filters.mailboxId) : undefined,
		filters.from ? gte(source.createdAt, filters.from) : undefined,
		filters.to ? lt(source.createdAt, filters.to) : undefined,
		filters.cursor ? or(lt(source.createdAt, filters.cursor.createdAt), and(eq(source.createdAt, filters.cursor.createdAt), lt(source.id, filters.cursor.id))) : undefined,
	];
}

const listColumns = <T extends Source>(source: T) => ({
	id: source.id,
	mailboxId: source.mailboxId,
	direction: source.direction,
	fromAddr: source.fromAddr,
	toAddr: source.toAddr,
	subject: source.subject,
	snippet: source.snippet,
	status: source.status,
	createdAt: source.createdAt,
});

async function addressesById(db: Db): Promise<Map<string, string>> {
	const rows = await db.select({ id: mailArchiveMailboxes.mailboxId, address: mailArchiveMailboxes.address }).from(mailArchiveMailboxes);
	return new Map(rows.map((row) => [row.id, row.address]));
}

const toItem = (row: ArchiveRow, addresses: Map<string, string>): ArchiveListItem => ({
	...row,
	createdAt: row.createdAt.toISOString(),
	deletedAt: row.deletedAt?.toISOString() ?? null,
	mailbox: row.mailboxId ? (addresses.get(row.mailboxId) ?? null) : null,
});

export async function searchArchive(env: CloudflareEnv, filters: ArchiveFilters): Promise<{ messages: ArchiveListItem[]; nextCursor: string | null }> {
	const db = getDb(env);
	const limit = ARCHIVE_PAGE_SIZE;
	// «Borrados» incluye lo que está en la papelera: la persona ya lo quitó de su vista.
	const liveState = filters.state === "activos" ? sql`${messages.status} <> 'trash'` : filters.state === "borrados" ? eq(messages.status, "trash") : undefined;
	const [live, archived, addresses] = await Promise.all([
		db.select(listColumns(messages)).from(messages)
			.where(and(liveScope(db), liveState, ...filterConditions(messages, filters)))
			.orderBy(desc(messages.createdAt), desc(messages.id)).limit(limit + 1),
		filters.state === "activos" ? [] : db.select({ ...listColumns(mailArchive), deletedAt: mailArchive.deletedAt }).from(mailArchive)
			.where(and(archivedScope(db), ...filterConditions(mailArchive, filters)))
			.orderBy(desc(mailArchive.createdAt), desc(mailArchive.id)).limit(limit + 1),
		addressesById(db),
	]);
	const { rows, more } = mergeArchiveRows(live.map((row) => ({ ...row, deletedAt: null })), archived, limit);
	return { messages: rows.map((row) => toItem(row, addresses)), nextCursor: more ? encodeCursor(rows[rows.length - 1]) : null };
}

/** Todos los buzones que han existido. */
export async function listArchiveMailboxes(env: CloudflareEnv): Promise<ArchiveMailbox[]> {
	const db = getDb(env);
	const rows = await db
		.select({
			id: mailArchiveMailboxes.mailboxId,
			address: mailArchiveMailboxes.address,
			ownerName: mailArchiveMailboxes.ownerName,
			ownerEmail: mailArchiveMailboxes.ownerEmail,
			liveId: mailboxes.id,
			ownerId: users.id,
			ownerDisabled: users.disabled,
		})
		.from(mailArchiveMailboxes)
		.leftJoin(mailboxes, eq(mailboxes.id, mailArchiveMailboxes.mailboxId))
		.leftJoin(users, eq(users.id, mailArchiveMailboxes.ownerUserId))
		.orderBy(mailArchiveMailboxes.address);
	return rows.map(({ liveId, ownerId, ownerDisabled, ...row }) => ({ ...row, deleted: !liveId, accountOff: !ownerId || !!ownerDisabled }));
}

async function findArchiveMessage(db: Db, id: string) {
	const [live] = await db.select().from(messages).where(and(eq(messages.id, id), liveScope(db))).limit(1);
	if (live) return { ...live, deletedAt: null };
	const [archived] = await db.select().from(mailArchive).where(eq(mailArchive.id, id)).limit(1);
	return archived ?? null;
}

export async function getArchiveMessage(env: CloudflareEnv, id: string): Promise<ArchiveDetail | null> {
	const db = getDb(env);
	const row = await findArchiveMessage(db, id);
	if (!row) return null;
	const pick = <T extends typeof messageAttachments | typeof mailArchiveAttachments>(source: T) => ({ id: source.id, filename: source.filename, contentType: source.contentType, size: source.size });
	const [current, removed, addresses] = await Promise.all([
		db.select(pick(messageAttachments)).from(messageAttachments).where(eq(messageAttachments.messageId, id)),
		db.select(pick(mailArchiveAttachments)).from(mailArchiveAttachments).where(eq(mailArchiveAttachments.messageId, id)),
		addressesById(db),
	]);
	const attachments = [...new Map([...removed, ...current].map((attachment) => [attachment.id, attachment])).values()];
	const { mailboxId, direction, fromAddr, toAddr, subject, snippet, status, createdAt, deletedAt } = row;
	return {
		...toItem({ id, mailboxId, direction, fromAddr, toAddr, subject, snippet, status, createdAt, deletedAt }, addresses),
		ccAddr: row.ccAddr,
		bccAddr: row.bccAddr,
		replyTo: row.replyTo,
		textBody: row.textBody,
		htmlBody: row.htmlBody,
		hasOriginal: !!row.rawR2Key,
		attachments,
	};
}

/** Dónde está el correo original (.eml), o null. */
export async function getArchiveOriginalKey(env: CloudflareEnv, id: string): Promise<string | null> {
	return (await findArchiveMessage(getDb(env), id))?.rawR2Key ?? null;
}

/** Un adjunto de un correo que el archivo muestra (los de borradores no se encuentran). */
export async function getArchiveAttachment(env: CloudflareEnv, messageId: string, attachmentId: string) {
	const db = getDb(env);
	if (!(await findArchiveMessage(db, messageId))) return null;
	const [current] = await db.select().from(messageAttachments).where(and(eq(messageAttachments.id, attachmentId), eq(messageAttachments.messageId, messageId))).limit(1);
	if (current) return current;
	const [removed] = await db.select().from(mailArchiveAttachments).where(and(eq(mailArchiveAttachments.id, attachmentId), eq(mailArchiveAttachments.messageId, messageId))).limit(1);
	return removed ?? null;
}
