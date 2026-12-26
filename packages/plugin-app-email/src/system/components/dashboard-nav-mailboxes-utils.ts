import type { MailboxOption } from "@mailflare/plugin-sdk/host/components/mailbox-provider";
import type { MailboxCount } from "@mailflare/plugin-sdk/host/hooks/types";

export function mailboxAddress(mailbox: MailboxOption): string {
	return `${mailbox.localPart}@${mailbox.hostname}`;
}

export function mailboxLabel(mailbox: MailboxOption): string {
	return mailbox.displayName?.trim() || mailboxAddress(mailbox);
}

/**
 * Order for the sidebar list: the primary mailbox first, then the other personal
 * ones, then shared ones; inside each group by domain and then address, so the
 * mailboxes of one domain stay together. A mailbox listed twice (owned and
 * also shared with the same account) appears once.
 */
export function sortNavMailboxes(mailboxes: MailboxOption[]): MailboxOption[] {
	const rank = (mailbox: MailboxOption) => (mailbox.isPrimary ? 0 : mailbox.type === "shared" ? 2 : 1);
	const unique = [...new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox])).values()];
	return unique.sort((a, b) => (
		rank(a) - rank(b)
		|| a.hostname.localeCompare(b.hostname)
		|| a.localPart.localeCompare(b.localPart)
	));
}

/** Unread mail in the mailbox's Inbox (the same figure as the Inbox entry), from the all-mailbox counts. */
export function mailboxUnread(counts: MailboxCount[], mailboxId: string): number {
	const entry = counts.find((count) => count.mailboxId === mailboxId);
	return entry?.inboxUnread ?? entry?.unread ?? 0;
}
