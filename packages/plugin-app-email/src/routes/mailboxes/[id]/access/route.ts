import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@mailflare/plugin-sdk/host/db";
import { mailboxAccess, users } from "@mailflare/plugin-sdk/host/db/schema";
import { requireMailboxSharingActor } from "@mailflare/plugin-sdk/host/app/api/accounts/utils";
import { newId } from "@mailflare/plugin-sdk/host/lib/ids";
import { findDomainAccount, getSharedMailboxInScope, listDomainAccounts } from "@mailflare/plugin-sdk/host/lib/multidominio/sharing";
import { mailboxAccessSchema } from "@mailflare/plugin-sdk/host/lib/validators";
import type { MailboxAccessRouteParams } from "./types";
import { appGate } from "@mailflare/plugin-sdk/host/lib/apps/gate";

async function getHandler(request: Request, { params }: MailboxAccessRouteParams) {
	const access = await requireMailboxSharingActor(request);
	if (access.error) return access.error;
	const { id } = await params;
	const db = getDb(access.env);
	// minube.biz: decide quien administra el dominio del buzón, no quien lo creó (B-04).
	const mailbox = await getSharedMailboxInScope(access.env, access.user!, id);
	if (!mailbox) return NextResponse.json({ error: "Shared inbox not found" }, { status: 404 });

	const [members, availableUsers] = await Promise.all([
		db
			.select({
				id: mailboxAccess.id,
				userId: mailboxAccess.userId,
				userEmail: users.email,
				userName: users.name,
				permission: mailboxAccess.permission,
				createdAt: mailboxAccess.createdAt,
			})
			.from(mailboxAccess)
			.innerJoin(users, eq(mailboxAccess.userId, users.id))
			.where(eq(mailboxAccess.mailboxId, id)),
		// Solo personas del dominio del buzón (F08-N1).
		listDomainAccounts(access.env, mailbox.domainId),
	]);

	return NextResponse.json({ members, availableUsers });
}

async function postHandler(request: Request, { params }: MailboxAccessRouteParams) {
	const access = await requireMailboxSharingActor(request);
	if (access.error) return access.error;
	const parsed = mailboxAccessSchema.safeParse(await request.json());
	if (!parsed.success) return NextResponse.json({ error: "Choose a valid account" }, { status: 400 });
	const { id } = await params;
	const db = getDb(access.env);
	const mailbox = await getSharedMailboxInScope(access.env, access.user!, id);
	if (!mailbox) return NextResponse.json({ error: "Shared inbox not found" }, { status: 404 });
	// Una cuenta de otro dominio responde como inexistente (F08-N1).
	const user = await findDomainAccount(access.env, mailbox.domainId, parsed.data.userId);
	if (!user) return NextResponse.json({ error: "Account not found" }, { status: 404 });

	await db
		.insert(mailboxAccess)
		.values({
			id: newId("mac"),
			mailboxId: id,
			userId: user.id,
			permission: parsed.data.permission,
			createdByUserId: access.user!.id,
		})
		.onConflictDoUpdate({
			target: [mailboxAccess.mailboxId, mailboxAccess.userId],
			set: { permission: parsed.data.permission, createdByUserId: access.user!.id },
		});
	return NextResponse.json({ ok: true });
}

async function deleteHandler(request: Request, { params }: MailboxAccessRouteParams) {
	const access = await requireMailboxSharingActor(request);
	if (access.error) return access.error;
	const { id } = await params;
	const userId = new URL(request.url).searchParams.get("userId");
	if (!userId) return NextResponse.json({ error: "Account is required" }, { status: 400 });
	const db = getDb(access.env);
	const mailbox = await getSharedMailboxInScope(access.env, access.user!, id);
	if (!mailbox) return NextResponse.json({ error: "Shared inbox not found" }, { status: 404 });
	await db
		.delete(mailboxAccess)
		.where(and(eq(mailboxAccess.mailboxId, id), eq(mailboxAccess.userId, userId)));
	return NextResponse.json({ ok: true });
}

export const GET = appGate("app-email", getHandler);
export const POST = appGate("app-email", postHandler);
export const DELETE = appGate("app-email", deleteHandler);
