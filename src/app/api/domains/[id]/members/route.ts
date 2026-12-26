import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, domains, users } from "@/db/schema";
import { newId } from "@/lib/ids";
import { domainNotFound, forbidden, requireDomainScope } from "@/lib/multidominio/route";
import { createAuditLog } from "@/lib/mailboxes/audit";

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) });

/**
 * Suma una cuenta que ya existe (de cualquier dominio) a este dominio como usuaria.
 * Solo el superadmin: un admin de dominio no puede buscar cuentas de otros dominios.
 * Si ya era miembro, no cambia su rol (no degrada a un admin).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	if (!ctx.scope.superadmin) return forbidden();
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Escribe el correo de la cuenta" }, { status: 400 });
	const db = getDb(ctx.env);
	const [domain] = await db.select({ id: domains.id }).from(domains).where(eq(domains.id, id)).limit(1);
	if (!domain) return domainNotFound();
	const [user] = await db
		.select({ id: users.id, name: users.name, email: users.email })
		.from(users)
		.where(sql`lower(${users.email}) = ${parsed.data.email}`)
		.limit(1);
	if (!user) return NextResponse.json({ error: "No hay ninguna cuenta con ese correo", code: "CUENTA_NO_ENCONTRADA" }, { status: 404 });
	const [existing] = await db
		.select({ role: domainMemberships.role })
		.from(domainMemberships)
		.where(and(eq(domainMemberships.domainId, id), eq(domainMemberships.userId, user.id)))
		.limit(1);
	if (existing) return NextResponse.json({ member: { userId: user.id, name: user.name, email: user.email, role: existing.role }, alreadyMember: true });
	await db
		.insert(domainMemberships)
		.values({ id: newId("mem"), userId: user.id, domainId: id, role: "usuario", createdByUserId: ctx.user.id })
		.onConflictDoNothing({ target: [domainMemberships.userId, domainMemberships.domainId] });
	await createAuditLog(ctx.env, { actorUserId: ctx.user.id, targetUserId: user.id, domainId: id, action: "domain.member_added" });
	return NextResponse.json({ member: { userId: user.id, name: user.name, email: user.email, role: "usuario" }, alreadyMember: false }, { status: 201 });
}
