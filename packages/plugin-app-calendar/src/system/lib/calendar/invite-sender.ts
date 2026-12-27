import { eq } from "drizzle-orm";
import type { getDb } from "@mailflare/plugin-sdk/host/db";
import { mailboxes } from "@mailflare/plugin-sdk/host/db/schema";
import { getEmailAddress } from "@mailflare/plugin-sdk/host/lib/email/address";
import { getMailboxDomainAddresses } from "@mailflare/plugin-sdk/host/lib/mailboxes/domain-addresses";

/**
 * The address an event's updates go out from. The calendar asks with the address of the mailbox open at that moment,
 * which may not be the event's; the event's own mailbox then answers with its main address, as guests saw it first.
 * Whether the user may send from the mailbox is still decided by `sendEmail`.
 */
export async function eventSender(db: ReturnType<typeof getDb>, mailboxId: string, requested: string): Promise<string> {
	const [mailbox] = await db
		.select({ id: mailboxes.id, domainId: mailboxes.domainId, localPart: mailboxes.localPart, useAllDomains: mailboxes.useAllDomains })
		.from(mailboxes).where(eq(mailboxes.id, mailboxId)).limit(1);
	if (!mailbox) return requested;
	const addresses = await getMailboxDomainAddresses(db, mailbox);
	return addresses.includes(getEmailAddress(requested).toLowerCase()) ? requested : addresses[0] ?? requested;
}
