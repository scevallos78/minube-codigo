import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAdminOf, requireDomainScope, domainNotFound } from "@/lib/multidominio/route";
import { getSendgridDomainView, provisionSendgridDomain } from "@/lib/multidominio/sendgrid";

/** Registros DNS a copiar y estado en SendGrid (admin del dominio). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	const [domain] = await getDb(ctx.env).select().from(domains).where(eq(domains.id, id)).limit(1);
	if (!domain) return domainNotFound();
	const view = (await getSendgridDomainView(ctx.env, id)) ?? (await provisionSendgridDomain(ctx.env, domain), await getSendgridDomainView(ctx.env, id));
	return NextResponse.json({ domain: { id: domain.id, hostname: domain.hostname, status: domain.status, sendingEnabled: domain.sendingEnabled }, sendgrid: view }, { headers: { "Cache-Control": "no-store" } });
}
