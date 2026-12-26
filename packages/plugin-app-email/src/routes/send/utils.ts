import type { AttachmentContent } from "@mailflare/plugin-sdk/host/lib/email/attachment-types";
import { readFormDataBody, readJsonBody } from "@mailflare/plugin-sdk/host/lib/http/request";
import { decodeBase64Content } from "@mailflare/plugin-sdk/host/lib/email/attachments";
import type { SendRequestPayload } from "./types";
import { parseFollowUpDays } from "@mailflare/plugin-sdk/host/lib/follow-ups/follow-up-utils";

function getOptionalFormValue(form: FormData, key: string): string | undefined {
	const value = form.get(key);
	return typeof value === "string" && value ? value : undefined;
}

export function isPastSchedule(value: string | undefined, now = Date.now()): boolean {
	if (!value) return false;
	const time = new Date(value).getTime();
	return !Number.isFinite(time) || time < now - 60_000;
}

export async function parseSendRequest(request: Request, maxBytes: number): Promise<SendRequestPayload> {
	if (!request.headers.get("content-type")?.includes("multipart/form-data")) {
		const payload = await readJsonBody<SendRequestPayload>(request, maxBytes);
		return { ...payload, attachments: jsonAttachments((payload as { attachments?: unknown }).attachments) };
	}

	const form = await readFormDataBody(request, maxBytes);
	const attachments: AttachmentContent[] = [];
	for (const value of form.getAll("attachments")) {
		if (!(value instanceof File) || value.size === 0) continue;
		attachments.push({
			filename: value.name,
			type: value.type || "application/octet-stream",
			content: await value.arrayBuffer(),
			disposition: "attachment",
		});
	}

	return {
		from: String(form.get("from") ?? ""),
		to: String(form.get("to") ?? ""),
		cc: getOptionalFormValue(form, "cc"),
		bcc: getOptionalFormValue(form, "bcc"),
		inReplyTo: getOptionalFormValue(form, "inReplyTo"),
		references: getOptionalFormValue(form, "references"),
		threadId: getOptionalFormValue(form, "threadId"),
		draftId: getOptionalFormValue(form, "draftId"),
		scheduledAt: getOptionalFormValue(form, "scheduledAt"),
		undoSend: form.get("undoSend") === "true",
		trackOpens: form.has("trackOpens") ? form.get("trackOpens") === "true" : undefined,
		pluginOptions: parseJsonField(getOptionalFormValue(form, "pluginOptions")),
		followUpDays: parseFollowUpDays(form.get("followUpDays")) ?? undefined,
		subject: String(form.get("subject") ?? ""),
		text: getOptionalFormValue(form, "text"),
		html: getOptionalFormValue(form, "html"),
		mailboxId: getOptionalFormValue(form, "mailboxId"),
		attachments,
	};
}

/** Unreadable JSON is passed through so validation rejects it. */
function parseJsonField(value: string | undefined): unknown {
	if (value === undefined) return undefined;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}

/**
 * JSON attachments carry their bytes as `contentBase64`, like `/api/v1/send`. Anything else is
 * refused: a client-supplied `r2Key` or `storageId` would make the server copy any stored object
 * (another domain's raw mail, attachments or backups) into the outgoing message (B-13). Draft
 * files are added by the route from `draftId`, never from the request body. Throws on a bad
 * shape, which the route answers with 400 (B-12, which used to be a 500).
 */
export function jsonAttachments(value: unknown): AttachmentContent[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new TypeError("attachments must be an array");
	return value.map((item) => {
		if (!item || typeof item !== "object") throw new TypeError("Invalid attachment");
		const { filename, type, contentBase64, ...rest } = item as Record<string, unknown>;
		if (Object.keys(rest).length > 0) throw new TypeError("Attachments accept only filename, type and contentBase64");
		if (typeof filename !== "string" || !filename || filename.length > 255) throw new TypeError("Invalid attachment filename");
		if (type !== undefined && (typeof type !== "string" || type.length > 255)) throw new TypeError("Invalid attachment type");
		if (typeof contentBase64 !== "string" || !contentBase64) throw new TypeError("Attachment contentBase64 is required");
		return {
			filename,
			type: (type as string | undefined) || "application/octet-stream",
			content: decodeBase64Content(contentBase64),
			disposition: "attachment",
		};
	});
}
