import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { openExternalDatabase } from "@/db/external";
import { domains, mailArchive, mailArchiveAttachments, mailboxes, messageAttachments, messages, users } from "@/db/schema";
import { getDatabaseConfig } from "@/db/with-database";
import { deleteMessageWithObjects } from "@/lib/email/message-cleanup";
import { discardUnsavedMessage, withMailArchive } from "@/lib/mail-archive/retention";
import { getArchiveAttachment, getArchiveMessage, getArchiveOriginalKey, listArchiveMailboxes, searchArchive } from "@/lib/mail-archive/search";
import { parseArchiveFilters } from "@/lib/mail-archive/utils";
import { applyPendingMigrations } from "@/lib/migrations/service";

const url = process.argv[2];
const external = openExternalDatabase(getDatabaseConfig({ DATABASE_URL: url } as never), true);
assert.ok((await applyPendingMigrations(external as unknown as D1Database)).ready);

const files = new Set<string>();
const env = withMailArchive({ DB: external, BUCKET: { delete: async (keys: string | string[]) => { for (const key of [keys].flat()) files.delete(key); } } } as unknown as CloudflareEnv);
const db = getDb(env);
const search = async (query = "") => (await searchArchive(env, parseArchiveFilters(new URLSearchParams(query)))).messages;

await db.insert(users).values({ id: "jefe", email: "jefe@a.com", passwordHash: "x", name: "Jefe", role: "admin", isPrimaryAdmin: true });
await db.insert(domains).values({ id: "dom", userId: "jefe", hostname: "a.com", zoneId: "z", status: "active" });
for (const name of ["ana", "beto", "caro"]) {
	await db.insert(users).values({ id: name, email: `${name}@a.com`, passwordHash: "x", name });
	await db.insert(mailboxes).values({ id: `box-${name}`, userId: name, domainId: "dom", localPart: name });
}

let clock = Date.parse("2026-01-01T00:00:00Z");
async function mail(id: string, owner: string, extra: Partial<typeof messages.$inferInsert> = {}) {
	clock += 60_000;
	await db.insert(messages).values({ id, userId: owner, mailboxId: `box-${owner}`, direction: "inbound", fromAddr: "cliente@x.com", toAddr: `${owner}@a.com`, subject: `Asunto ${id}`, textBody: `Texto de ${id} al 100%`, rawR2Key: `inbound/${id}`, status: "received", createdAt: new Date(clock), ...extra });
	await db.insert(messageAttachments).values({ id: `att-${id}`, messageId: id, filename: "f.pdf", contentType: "application/pdf", size: 3, r2Key: `attachments/${id}/f.pdf` });
	files.add(`inbound/${id}`);
	files.add(`attachments/${id}/f.pdf`);
}
async function assertKept(id: string, address: string) {
	const found = await getArchiveMessage(env, id);
	assert.ok(found, `${id} debe seguir en el archivo`);
	assert.ok(found.deletedAt, `${id} figura como borrado`);
	assert.equal(found.mailbox, address);
	assert.equal(found.textBody, `Texto de ${id} al 100%`);
	assert.deepEqual(found.attachments.map((attachment) => attachment.id), [`att-${id}`]);
	assert.ok(files.has((await getArchiveOriginalKey(env, id))!), `${id}: se conserva el original`);
	assert.ok(files.has((await getArchiveAttachment(env, id, `att-${id}`))!.r2Key), `${id}: se conserva el adjunto`);
}

// 1. La persona borra para siempre (o se vacía la papelera): primero los archivos, luego la fila.
await mail("m1", "ana", { status: "trash" });
await deleteMessageWithObjects(env, db, "m1", "inbound/m1");
assert.equal((await db.select().from(messages).where(eq(messages.id, "m1"))).length, 0);
await assertKept("m1", "ana@a.com");

// 2. Quitan solo el adjunto de un correo vivo.
await mail("m2", "ana");
await env.BUCKET.delete("attachments/m2/f.pdf");
await db.delete(messageAttachments).where(eq(messageAttachments.id, "att-m2"));
const alive = await getArchiveMessage(env, "m2");
assert.equal(alive?.deletedAt, null);
assert.deepEqual(alive?.attachments.map((attachment) => attachment.id), ["att-m2"]);
assert.ok(files.has("attachments/m2/f.pdf"));

// 3. Se borra el buzón: el mensaje queda sin buzón, pero el archivo recuerda cuál era. Y luego la fila.
await mail("m3", "beto");
await db.delete(mailboxes).where(eq(mailboxes.id, "box-beto"));
await assertKept("m3", "beto@a.com");
await db.delete(messages).where(eq(messages.id, "m3"));
await assertKept("m3", "beto@a.com");

// 4. Se elimina la cuenta entera (borrado en cascada).
await mail("m4", "caro", { direction: "outbound", status: "sent" });
await env.BUCKET.delete(["inbound/m4", "attachments/m4/f.pdf"]);
await db.delete(users).where(eq(users.id, "caro"));
await assertKept("m4", "caro@a.com");

// 5. Borradores y plantillas no son correo: se borran de verdad y nunca se ven.
await mail("d1", "ana", { status: "draft", privateDraft: true });
await mail("d2", "ana", { status: "trash", privateDraft: true });
await mail("d3", "ana", { status: "template" });
for (const id of ["d1", "d2", "d3"]) {
	assert.equal(await getArchiveMessage(env, id), null);
	assert.equal(await getArchiveAttachment(env, id, `att-${id}`), null);
	await deleteMessageWithObjects(env, db, id, `inbound/${id}`);
	assert.ok(!files.has(`inbound/${id}`) && !files.has(`attachments/${id}/f.pdf`));
	assert.equal(await getArchiveMessage(env, id), null);
}

// 6. Un correo que no llegó a guardarse (se reintentará) no aparece como borrado.
await mail("r1", "ana");
await discardUnsavedMessage(db, "r1");
assert.equal(await getArchiveMessage(env, "r1"), null);
assert.equal((await db.select().from(mailArchiveAttachments).where(eq(mailArchiveAttachments.messageId, "r1"))).length, 0);

// 7. Otros archivos se siguen borrando.
files.add("avatars/x");
await env.BUCKET.delete("avatars/x");
assert.ok(!files.has("avatars/x"));

// 8. Búsqueda: mezcla vivos y borrados, sin repetir, y filtra.
const ids = async (query?: string) => (await search(query)).map((row) => row.id);
assert.deepEqual(await ids(), ["m4", "m3", "m2", "m1"]);
assert.deepEqual(await ids("estado=borrados"), ["m4", "m3", "m1"]);
assert.deepEqual(await ids("estado=activos"), ["m2"]);
assert.deepEqual(await ids("buzon=box-beto"), ["m3"]);
assert.deepEqual(await ids("q=ASUNTO+m1"), ["m1"]);
assert.deepEqual(await ids("q=100%25"), ["m4", "m3", "m2", "m1"]);
assert.deepEqual(await ids("q=nada-de-eso"), []);
assert.deepEqual(await ids("desde=2026-01-01T00:02:00Z&hasta=2026-01-01T00:04:00Z"), ["m3", "m2"]);
const last = (await search())[1];
assert.deepEqual(await ids(`cursor=${Date.parse(last.createdAt) / 1000}_${last.id}`), ["m2", "m1"]);

// 9. Si el correo vuelve (se restaura un respaldo), manda el vivo.
const [saved] = await db.select().from(mailArchive).where(eq(mailArchive.id, "m1"));
const { deletedAt: _, ...row } = saved;
await db.insert(messages).values(row);
assert.equal((await getArchiveMessage(env, "m1"))?.deletedAt, null);
assert.deepEqual(await ids(), ["m4", "m3", "m2", "m1"]);

// 10. Lista de buzones, con los que ya no existen. Y borrar el dominio tampoco pierde nada.
await db.update(users).set({ name: "Ana Pérez" }).where(eq(users.id, "ana"));
const boxes = new Map((await listArchiveMailboxes(env)).map((box) => [box.id, box]));
assert.equal(boxes.get("box-ana")?.ownerName, "Ana Pérez");
assert.deepEqual([boxes.get("box-ana")?.deleted, boxes.get("box-beto")?.deleted, boxes.get("box-caro")?.deleted], [false, true, true]);
assert.deepEqual([boxes.get("box-beto")?.accountOff, boxes.get("box-caro")?.accountOff], [false, true]);
await db.delete(domains).where(eq(domains.id, "dom"));
await assertKept("m2", "ana@a.com");
console.log("ok");
process.exit(0);
