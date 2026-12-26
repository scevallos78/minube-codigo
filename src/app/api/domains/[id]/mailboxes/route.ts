import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminOf, requireDomainScope, mailboxErrorResponse } from "@/lib/multidominio/route";
import { deliverAccess, describePasswordAccess, type AccessDelivery } from "@/lib/multidominio/access-link";
import { createDomainMailbox, listDomainMailboxes } from "@/lib/multidominio/mailboxes";

/** Tabla de buzones del dominio (admin del dominio). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	return NextResponse.json({ mailboxes: await listDomainMailboxes(ctx.env, id) }, { headers: { "Cache-Control": "no-store" } });
}

const createSchema = z.object({
	localPart: z.string().min(1).max(64),
	type: z.enum(["personal", "shared"]).default("personal"),
	displayName: z.string().max(120).optional(),
	account: z.object({ name: z.string().max(120), /** Opcional: sin ella se genera una invitación para que la persona elija la suya. */ password: z.string().min(10).max(200).optional(), resetEmail: z.string().trim().email().max(254).optional().or(z.literal("")) }).optional(),
	/** Buzón personal para una persona que ya es miembro del dominio (sin crear otra cuenta). */
	ownerUserId: z.string().min(1).max(64).optional(),
}).refine((value) => !(value.account && value.ownerUserId), { message: "Elige cuenta nueva o persona existente, no las dos" });

/** Crea un buzón: personal (con la cuenta de la persona) o compartido. 409 DIRECCION_EN_USO si ya existe. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	const parsed = createSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Datos no válidos", issues: parsed.error.flatten() }, { status: 400 });
	try {
		const mailbox = await createDomainMailbox(ctx.env, ctx.user, { domainId: id, ...parsed.data });
		const account = parsed.data.account;
		let access: AccessDelivery | null = null;
		if (mailbox.createdUserId && account) {
			const user = { id: mailbox.createdUserId, name: account.name.trim() || mailbox.address, email: mailbox.address, lastSignInAt: null };
			// La cuenta ya existe: si falla el enlace no se deshace, se vuelve a pedir desde la consola.
			access = account.password
				? describePasswordAccess(ctx.env, user, request.url)
				: await deliverAccess(ctx.env, ctx.user.id, id, user, account.resetEmail || null, request.url).catch((err) => {
					console.error("No se pudo generar la invitación", err);
					return null;
				});
		}
		return NextResponse.json({ mailbox, access }, { status: 201, headers: { "Cache-Control": "no-store" } });
	} catch (err) {
		return mailboxErrorResponse(err);
	}
}
