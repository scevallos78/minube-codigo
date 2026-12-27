import { NextResponse } from "next/server";
import { getAttachmentContentDisposition } from "@/app/api/messages/[messageId]/attachments/[attachmentId]/utils";
import { assessStoredAttachment } from "@/lib/email/attachments";
import { archiveNotFound, auditArchive, downloadResponse, withArchiveAccess } from "@/lib/mail-archive/route";
import { getArchiveAttachment } from "@/lib/mail-archive/search";

export function GET(request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
	return withArchiveAccess(request, async (ctx) => {
		const { id, attachmentId } = await params;
		const attachment = await getArchiveAttachment(ctx.env, id, attachmentId);
		if (!attachment) return archiveNotFound();
		// Lo mismo que en el lector normal: un archivo peligroso se avisa antes de bajarlo.
		if (new URL(request.url).searchParams.get("riesgo") === "1") {
			return NextResponse.json(await assessStoredAttachment(ctx.env, { filename: attachment.filename, type: attachment.contentType, size: attachment.size, r2Key: attachment.r2Key }));
		}
		const object = await ctx.env.BUCKET.get(attachment.r2Key);
		if (!object) return archiveNotFound();
		await auditArchive(ctx, "archive.download", { messageId: id, file: attachment.filename });
		return downloadResponse(object, getAttachmentContentDisposition(attachment.filename, false));
	});
}
