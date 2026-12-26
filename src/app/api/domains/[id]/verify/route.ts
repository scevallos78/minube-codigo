import { NextResponse } from "next/server";
import { requireAdminOf, requireDomainScope } from "@/lib/multidominio/route";
import { verifySendgridDomain } from "@/lib/multidominio/sendgrid";
import { createAuditLog } from "@/lib/mailboxes/audit";

/** Consulta los DNS públicos (y SendGrid con clave) y activa el dominio si el MX está. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const { ctx, error } = await requireDomainScope(request);
	if (error) return error;
	const denied = requireAdminOf(ctx, id);
	if (denied) return denied;
	const result = await verifySendgridDomain(ctx.env, id);
	await createAuditLog(ctx.env, { actorUserId: ctx.user.id, domainId: id, action: "domain.verified", metadata: { active: result.active, authValid: result.authValid } });
	return NextResponse.json(result);
}
