import { getAttachmentContentDisposition } from "@/app/api/messages/[messageId]/attachments/[attachmentId]/utils";
import { archiveNotFound, auditArchive, downloadResponse, withArchiveAccess } from "@/lib/mail-archive/route";
import { getArchiveOriginalKey } from "@/lib/mail-archive/search";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
	return withArchiveAccess(request, async (ctx) => {
		const { id } = await params;
		const key = await getArchiveOriginalKey(ctx.env, id);
		const object = key ? await ctx.env.BUCKET.get(key) : null;
		if (!object) return archiveNotFound();
		await auditArchive(ctx, "archive.download", { messageId: id, file: "original" });
		return downloadResponse(object, getAttachmentContentDisposition(`${id}.eml`, false));
	});
}
