import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { deliverAccess, findAccessTarget } from "@/lib/multidominio/access-link";
import { requireAdminOf, requireDomainScope } from "@/lib/multidominio/route";

const bodySchema = z.object({
	/** true: además de generar el enlace, enviarlo por correo. */
	send: z.boolean(),
	/** A dónde enviarlo; vacío usa el correo de recuperación guardado. */
	email: z.string().trim().toLowerCase().email().max(254).optional(),
});

/** Genera un enlace nuevo para que una persona del dominio elija su contraseña. Anula los anteriores. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; userId: string }> }) {
	const { id, userId } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Escribe un correo válido" }, { status: 400 });
	const user = await findAccessTarget(ctx.env, ctx.scope, id, userId);
	if (!user) return NextResponse.json({ error: "No puedes generar el acceso de esa cuenta", code: "ACCESO_NO_PERMITIDO" }, { status: 404 });

	const { send, email } = parsed.data;
	if (send && email === user.email.toLowerCase()) {
		return NextResponse.json({ error: "Usa otro correo de la persona: todavía no puede abrir este buzón", code: "RECUPERACION_IGUAL" }, { status: 422 });
	}
	const sendTo = send ? email ?? user.resetEmail : null;
	if (send && !sendTo) return NextResponse.json({ error: "Escribe el correo personal de la persona", code: "CORREO_REQUERIDO" }, { status: 422 });
	// Se guarda como correo de recuperación solo si no pisa uno que la persona ya usa.
	if (send && email && (!user.resetEmail || !user.lastSignInAt)) {
		await getDb(ctx.env).update(users).set({ resetEmail: email }).where(eq(users.id, user.id));
	}
	const access = await deliverAccess(ctx.env, ctx.user.id, id, user, sendTo, request.url);
	if (!access) return NextResponse.json({ error: "Falta configurar la dirección pública del sistema (APP_URL)" }, { status: 503 });
	return NextResponse.json({ access }, { headers: { "Cache-Control": "no-store" } });
}
