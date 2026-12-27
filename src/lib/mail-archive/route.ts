import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { getEnv } from "@/lib/cloudflare";
import { isMissingTableError } from "@/lib/database-errors";
import { createAuditLog } from "@/lib/mailboxes/audit";

type Ctx = { env: CloudflareEnv; userId: string };

/**
 * Puerta única del archivo de correos: solo el superadmin dueño de la instalación (is_primary_admin), con sesión
 * iniciada. Ni otros admins, ni admins de dominio, ni claves de API. Cada consulta queda en la auditoría.
 */
export async function withArchiveAccess(request: Request, handler: (ctx: Ctx) => Promise<Response>): Promise<Response> {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!isPrimaryAdmin(user)) return NextResponse.json({ error: "Solo el superadministrador puede abrir el archivo de correos" }, { status: 403 });
	try {
		const response = await handler({ env, userId: user.id });
		response.headers.set("Cache-Control", "private, no-store");
		return response;
	} catch (cause) {
		if (isMissingTableError(cause)) return NextResponse.json({ error: "Falta aplicar la actualización de la base de datos (Administración → Resumen)" }, { status: 503 });
		throw cause;
	}
}

/** El id del correo va en los metadatos: la columna `message_id` exige que el correo siga vivo. */
export function auditArchive(ctx: Ctx, action: "archive.search" | "archive.view" | "archive.download", metadata: Record<string, unknown>) {
	return createAuditLog(ctx.env, { actorUserId: ctx.userId, action, metadata });
}

export const archiveNotFound = () => NextResponse.json({ error: "Correo no encontrado" }, { status: 404 });

/** Descarga: siempre como archivo, nunca se abre dentro de la web (lo que contiene lo escribió un tercero). */
export function downloadResponse(object: R2ObjectBody, disposition: string): Response {
	return new Response(object.body, {
		headers: {
			"Content-Type": "application/octet-stream",
			"Content-Length": String(object.size),
			"Content-Disposition": disposition,
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "default-src 'none'; sandbox",
		},
	});
}
