import { getRequestLocale } from "@mailflare/plugin-sdk/host/lib/i18n/server";
import { inviteMail, type InviteMailEvent, type InviteMailKind } from "@mailflare/plugin-sdk/host/lib/calendar/invite-text";
import { sendEmail } from "@mailflare/plugin-sdk/host/lib/email/send";
import { sendToAttendees } from "./invite-delivery";

/** Mails a calendar file to each attendee in the language of the request. Returns the addresses that failed. */
export async function mailCalendarFile(
	env: CloudflareEnv,
	input: { userId: string; mailboxId: string; from: string; attendees: string[]; kind: InviteMailKind; event: InviteMailEvent; file: ArrayBuffer },
): Promise<string[]> {
	if (!input.attendees.length) return [];
	const { subject, text } = inviteMail(input.kind, input.event, await getRequestLocale());
	// Outlook and Gmail only offer their own Accept and Remove buttons when the part names its method.
	const type = `text/calendar; method=${input.kind === "cancel" ? "CANCEL" : "REQUEST"}; charset=utf-8`;
	return sendToAttendees(env, input.attendees, (to) => sendEmail(env, {
		userId: input.userId, mailboxId: input.mailboxId, from: input.from, to, subject, text,
		attachments: [{ filename: "invite.ics", type, content: input.file }],
	}));
}

/** The guests on `before` that are no longer on `after`, whatever their case. */
export function removedAttendees(before: string[], after: string[]): string[] {
	const kept = new Set(after.map((address) => address.toLowerCase()));
	return before.filter((address) => !kept.has(address.toLowerCase()));
}

/** The guests stored on an event row; anything unreadable is no guest. */
export function storedAttendees(stored: string | null): string[] {
	try {
		return (JSON.parse(stored || "[]") as unknown[]).filter((address): address is string => typeof address === "string" && /^\S+@\S+\.\S+$/.test(address));
	} catch {
		return [];
	}
}
