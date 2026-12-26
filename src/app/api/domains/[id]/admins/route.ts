import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domainMemberships, domains, users } from "@/db/schema";
import { newId } from "@/lib/ids";
import { listAccountsWithAccess } from "@/lib/multidominio/access-link";
import { addMembership, removeMembershipRole } from "@/lib/multidominio/scope";
import { domainNotFound, forbidden, requireAdminOf, requireDomainScope } from "@/lib/multidominio/route";
import { createAuditLog } from "@/lib/mailboxes/audit";

/** Personas con acceso al dominio y su rol (el admin del dominio la ve; solo el superadmin la cambia). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	const accounts = await listAccountsWithAccess(ctx.env, ctx.scope, id);
	return NextResponse.json({ members: accounts.filter((account) => account.role), accounts, canEdit: ctx.scope.superadmin });
}

const bodySchema = z.object({ userId: z.string().min(1) });

/** Nombra admin del dominio a una cuenta (S43). Solo superadmin. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	if (!ctx.scope.superadmin) return forbidden();
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Falta userId" }, { status: 400 });
	const db = getDb(ctx.env);
	const [domain] = await db.select({ id: domains.id }).from(domains).where(eq(domains.id, id)).limit(1);
	if (!domain) return domainNotFound();
	const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, parsed.data.userId)).limit(1);
	if (!user) return NextResponse.json({ error: "Cuenta no encontrada" }, { status: 404 });
	await addMembership(ctx.env, { id: newId("mem"), userId: user.id, domainId: id, role: "admin", createdByUserId: ctx.user.id });
	await createAuditLog(ctx.env, { actorUserId: ctx.user.id, targetUserId: user.id, domainId: id, action: "domain.admin_added" });
	return NextResponse.json({ ok: true });
}

/** Quita el rol de admin (la persona sigue como usuaria del dominio). Solo superadmin. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	if (!ctx.scope.superadmin) return forbidden();
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Falta userId" }, { status: 400 });
	const db = getDb(ctx.env);
	const [membership] = await db.select({ id: domainMemberships.id }).from(domainMemberships)
		.where(and(eq(domainMemberships.domainId, id), eq(domainMemberships.userId, parsed.data.userId))).limit(1);
	if (!membership) return NextResponse.json({ error: "Esa cuenta no es miembro del dominio" }, { status: 404 });
	await removeMembershipRole(ctx.env, parsed.data.userId, id, "admin");
	await createAuditLog(ctx.env, { actorUserId: ctx.user.id, targetUserId: parsed.data.userId, domainId: id, action: "domain.admin_removed" });
	return NextResponse.json({ ok: true });
}
