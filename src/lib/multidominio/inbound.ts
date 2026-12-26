import { sql, eq, and, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { inboundDeliveries } from "@/db/schema";
import { intakeProviderMail } from "@/lib/email/provider-intake";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { fieldText, parseMultipart } from "./multipart";

/**
 * Consumidor de la cola pgmq `correo_entrante` (lo llama /api/internal/queue/drain, que disparan
 * pg_cron cada 10 s y la Edge Function `entrada` al recibir). Cada mensaje es {delivery_id}: el
 * POST crudo de SendGrid ya está en Storage (`correo/_entrada/<id>`).
 */
const QUEUE = "correo_entrante";
const VISIBILITY_SECONDS = 120;
const MAX_ATTEMPTS = 12;

type QueueRow = { msg_id: number | string; read_ct: number; message: { delivery_id?: string } | string };

async function rows<T>(env: CloudflareEnv, query: ReturnType<typeof sql>): Promise<T[]> {
	const db = getDb(env) as unknown as { execute: (q: unknown) => Promise<{ rows?: T[] } | T[]> };
	const result = await db.execute(query);
	return Array.isArray(result) ? result : (result.rows ?? []);
}

async function downloadRaw(env: CloudflareEnv, key: string): Promise<{ body: Uint8Array; contentType: string }> {
	const config = getSupabaseConfig(env);
	if (!config) throw new Error("Falta la configuración de Supabase para leer Storage");
	const response = await fetch(`${config.url}/storage/v1/object/correo/${key}`, {
		headers: { Authorization: `Bearer ${config.serviceKey}`, apikey: config.serviceKey },
		signal: AbortSignal.timeout(60_000),
	});
	if (!response.ok) throw new Error(`Storage respondió ${response.status} al leer ${key}`);
	return { body: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get("content-type") ?? "" };
}

export type DrainResult = { read: number; delivered: number; rejected: number; failed: number; retried: number };

/** Procesa un POST de SendGrid ya guardado. Lanza si hay que reintentar. */
export async function processInboundDelivery(env: CloudflareEnv, deliveryId: string) {
	const db = getDb(env);
	// Reclamo condicional: un segundo consumidor con el mismo mensaje no lo procesa dos veces.
	const [claimed] = await db.update(inboundDeliveries)
		.set({ status: "procesando", attempts: sql`${inboundDeliveries.attempts} + 1` })
		.where(and(eq(inboundDeliveries.id, deliveryId), inArray(inboundDeliveries.status, ["recibido", "procesando"])))
		.returning();
	if (!claimed) return { status: "ya-procesado" as const };

	const { body, contentType } = await downloadRaw(env, claimed.storageKey);
	const fields = parseMultipart(body, contentType);
	const email = fields.find((field) => field.name === "email");
	const envelope = JSON.parse(fieldText(fields, "envelope") ?? "{}") as { to?: string[]; from?: string };
	const recipients = envelope.to ?? [];
	await db.update(inboundDeliveries).set({ envelopeTo: JSON.stringify(recipients) }).where(eq(inboundDeliveries.id, deliveryId));
	if (!email || recipients.length === 0) {
		await db.update(inboundDeliveries).set({ status: "rechazado", lastError: "Sin campo email o sin destinatarios", processedAt: Math.floor(Date.now() / 1000) }).where(eq(inboundDeliveries.id, deliveryId));
		return { status: "rechazado" as const };
	}
	const raw = email.data.buffer.slice(email.data.byteOffset, email.data.byteOffset + email.data.byteLength) as ArrayBuffer;
	const result = await intakeProviderMail(env, { provider: "sendgrid", from: envelope.from ?? "", recipients, raw });
	// Guardado o reenviado cuenta como entregado. Si no, se guarda como rechazado con el motivo (el
	// crudo sigue en Storage, así que un dominio que se verifique después puede reprocesarlo).
	const accepted = result.delivered + result.forwarded > 0;
	const status = accepted ? "entregado" : "rechazado";
	await db.update(inboundDeliveries).set({
		status,
		lastError: accepted ? null : (result.dropped ?? "Ningún destinatario en un dominio activo"),
		processedAt: Math.floor(Date.now() / 1000),
	}).where(eq(inboundDeliveries.id, deliveryId));
	return { status, delivered: result.delivered, forwarded: result.forwarded };
}

export async function drainInboundQueue(env: CloudflareEnv, batch = 10): Promise<DrainResult> {
	const result: DrainResult = { read: 0, delivered: 0, rejected: 0, failed: 0, retried: 0 };
	const messages = await rows<QueueRow>(env, sql`select msg_id, read_ct, message from pgmq.read(${QUEUE}, ${VISIBILITY_SECONDS}, ${batch})`);
	result.read = messages.length;
	for (const message of messages) {
		const payload = typeof message.message === "string" ? JSON.parse(message.message) : message.message;
		const deliveryId = payload?.delivery_id as string | undefined;
		const msgId = Number(message.msg_id);
		if (!deliveryId) {
			await rows(env, sql`select pgmq.archive(${QUEUE}, ${msgId}::bigint)`);
			continue;
		}
		try {
			const outcome = await processInboundDelivery(env, deliveryId);
			if (outcome.status === "entregado") result.delivered += 1;
			else result.rejected += 1;
			await rows(env, sql`select pgmq.archive(${QUEUE}, ${msgId}::bigint)`);
		} catch (error) {
			const messageText = error instanceof Error ? error.message : String(error);
			const db = getDb(env);
			if (message.read_ct >= MAX_ATTEMPTS) {
				await db.update(inboundDeliveries).set({ status: "fallido", lastError: messageText }).where(eq(inboundDeliveries.id, deliveryId));
				await rows(env, sql`select pgmq.archive(${QUEUE}, ${msgId}::bigint)`);
				result.failed += 1;
			} else {
				// Vuelve a «recibido» y reaparece en la cola tras el visibility timeout.
				await db.update(inboundDeliveries).set({ status: "recibido", lastError: messageText }).where(eq(inboundDeliveries.id, deliveryId));
				result.retried += 1;
			}
		}
	}
	return result;
}
