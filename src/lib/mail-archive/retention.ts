import { and, eq, inArray, notInArray } from "drizzle-orm";
import { getDb, type AppDatabase } from "@/db";
import { mailArchive, mailArchiveAttachments, messageAttachments, messages } from "@/db/schema";
import { isMissingTableError } from "@/lib/database-errors";
import { NOT_ARCHIVED_STATUSES } from "./constants";

/*
 * El archivo guarda las filas con triggers (migración mail_archive); aquí se protegen los archivos: el correo original
 * (.eml) y los adjuntos. Se hace en `env.BUCKET.delete`, el único punto por el que pasa todo borrado (papelera, buzón,
 * cuenta, dominio, limpiezas), para que ningún camino presente o futuro pueda olvidarlo.
 */

/** D1 admite 100 parámetros por consulta. */
const CHUNK = 90;

const wrapped = new WeakMap<object, CloudflareEnv>();
const proxies = new WeakSet<object>();
const originals = new WeakMap<object, R2Bucket>();

/** Las claves que pertenecen a un correo (vivo o archivado) y por eso no se pueden borrar. */
export async function findRetainedKeys(db: AppDatabase, keys: string[]): Promise<Set<string>> {
	const retained = new Set<string>();
	const unique = [...new Set(keys)];
	const isMail = and(eq(messages.privateDraft, false), notInArray(messages.status, [...NOT_ARCHIVED_STATUSES]));
	for (let index = 0; index < unique.length; index += CHUNK) {
		const chunk = unique.slice(index, index + CHUNK);
		const found = await Promise.all([
			db.select({ key: mailArchive.rawR2Key }).from(mailArchive).where(inArray(mailArchive.rawR2Key, chunk)),
			db.select({ key: mailArchiveAttachments.r2Key }).from(mailArchiveAttachments).where(inArray(mailArchiveAttachments.r2Key, chunk)),
			// Casi todos los caminos borran los archivos antes que la fila, así que el correo aún vivo también cuenta.
			db.select({ key: messages.rawR2Key }).from(messages).where(and(inArray(messages.rawR2Key, chunk), isMail)),
			db.select({ key: messageAttachments.r2Key }).from(messageAttachments).innerJoin(messages, eq(messages.id, messageAttachments.messageId)).where(and(inArray(messageAttachments.r2Key, chunk), isMail)),
		]);
		for (const row of found.flat()) if (row.key) retained.add(row.key);
	}
	return retained;
}

/** `env` con un BUCKET que conserva los archivos de los correos. Si no se puede comprobar, el borrado falla. */
export function withMailArchive(env: CloudflareEnv): CloudflareEnv {
	if (proxies.has(env)) return env;
	const cached = wrapped.get(env);
	if (cached) return cached;
	const guards = new WeakMap<object, R2Bucket>();
	const guard = (bucket: R2Bucket): R2Bucket => {
		const existing = guards.get(bucket);
		if (existing) return existing;
		const guarded = new Proxy(bucket, {
			get(target, property) {
				if (property === "delete") {
					return async (input: string | string[]) => {
						const keys = Array.isArray(input) ? input : [input];
						if (!keys.length) return;
						let retained: Set<string>;
						try {
							retained = await findRetainedKeys(getDb(env), keys);
						} catch (error) {
							// Antes de aplicar la migración no hay archivo que proteger.
							if (!isMissingTableError(error)) throw error;
							retained = new Set();
						}
						const deletable = keys.filter((key) => !retained.has(key));
						if (deletable.length) await target.delete(deletable);
					};
				}
				const value = Reflect.get(target, property, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		guards.set(bucket, guarded);
		originals.set(guarded, bucket);
		return guarded;
	};
	const proxy = new Proxy(env, {
		get(target, property) {
			const value = Reflect.get(target, property);
			return property === "BUCKET" && value ? guard(value as R2Bucket) : value;
		},
	});
	wrapped.set(env, proxy);
	proxies.add(proxy);
	return proxy;
}

/** Deshace archivos de un correo que no llegó a guardarse. Nunca usarlo con un correo recibido o enviado. */
export async function deleteUnsavedFiles(env: CloudflareEnv, keys: string[]): Promise<void> {
	if (keys.length) await (originals.get(env.BUCKET) ?? env.BUCKET).delete(keys);
}

/**
 * Deshace la fila de un correo que no llegó a guardarse entero (falló un adjunto y se reintentará). El trigger la
 * archiva como a cualquier borrado, así que se quita también de ahí. Es el único lugar que borra del archivo.
 */
export async function discardUnsavedMessage(db: AppDatabase, id: string): Promise<void> {
	await db.delete(messages).where(eq(messages.id, id));
	try {
		await db.delete(mailArchiveAttachments).where(eq(mailArchiveAttachments.messageId, id));
		await db.delete(mailArchive).where(eq(mailArchive.id, id));
	} catch (error) {
		if (!isMissingTableError(error)) throw error;
	}
}
