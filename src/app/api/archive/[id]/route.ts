import { NextResponse } from "next/server";
import { archiveNotFound, auditArchive, withArchiveAccess } from "@/lib/mail-archive/route";
import { getArchiveMessage } from "@/lib/mail-archive/search";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	return withArchiveAccess(request, async (ctx) => {
		const { id } = await params;
		const message = await getArchiveMessage(ctx.env, id);
		if (!message) return archiveNotFound();
		await auditArchive(ctx, "archive.view", { messageId: id, mailbox: message.mailbox });
		return NextResponse.json({ message });
	});
}
