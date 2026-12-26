"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLanguage } from "@mailflare/plugin-sdk/host/components/language-provider";
import { useSelectedMailbox } from "@mailflare/plugin-sdk/host/components/mailbox-provider";
import type { MailboxOption } from "@mailflare/plugin-sdk/host/components/mailbox-provider";
import { NavSectionHeader, useSectionOpen } from "@mailflare/plugin-sdk/host/components/nav-section-header";
import { useSidebar } from "@mailflare/plugin-sdk/host/components/sidebar-state";
import { Button, Tooltip } from "@mailflare/plugin-sdk/host/design-system";
import { useMessageCounts } from "@mailflare/plugin-sdk/host/hooks/use-message-counts";
import { getAvatarColorStyle } from "@mailflare/plugin-sdk/host/lib/avatar-colors";
import { cn } from "@mailflare/plugin-sdk/host/lib/utils";
import { mailboxAddress, mailboxLabel, mailboxUnread, sortNavMailboxes } from "./dashboard-nav-mailboxes-utils";

function MailboxInitial({ mailbox }: { mailbox: MailboxOption }) {
	const address = mailboxAddress(mailbox);
	return (
		<span
			aria-hidden="true"
			className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
			// The colour is derived from the address, like the avatar in the account menu.
			style={getAvatarColorStyle(address)}
		>
			{(mailbox.displayName?.trim() || mailbox.localPart).slice(0, 1).toUpperCase()}
		</span>
	);
}

/**
 * Every mailbox the account can open (personal and shared, on any domain), so
 * switching needs one click in the sidebar instead of the account menu. Shown
 * only when there is more than one.
 */
export function DashboardNavMailboxes() {
	const { t } = useLanguage();
	const router = useRouter();
	const pathname = usePathname();
	const { minimal, mobile, mobileOpen, toggle } = useSidebar();
	const { mailboxes, selectedMailbox, setSelectedMailbox, isLoading } = useSelectedMailbox();
	const [open, toggleOpen] = useSectionOpen("minube:nav:mailboxes-section-open");
	const many = new Set(mailboxes.map((mailbox) => mailbox.id)).size > 1;
	// Counts for all mailboxes at once; the menu above asks only for the selected one.
	const { counts } = useMessageCounts(null, many && !isLoading);

	if (!many) return null;

	function select(mailbox: MailboxOption) {
		setSelectedMailbox(mailbox);
		// An open message belongs to the previous mailbox, so start from its Inbox.
		if (pathname !== "/inbox") router.push("/inbox");
		else if (mobile && mobileOpen) toggle();
	}

	const rows = sortNavMailboxes(mailboxes).map((mailbox) => {
		const address = mailboxAddress(mailbox);
		const label = mailboxLabel(mailbox);
		const unread = mailboxUnread(counts.mailboxes, mailbox.id);
		const active = mailbox.id === selectedMailbox?.id;
		const shared = mailbox.type === "shared";
		const accessibleName = [
			address,
			shared ? t("account.sharedInbox") : null,
			unread > 0 ? String(unread) : null,
		].filter(Boolean).join(", ");

		const button = (
			<Button
				type="button"
				variant="ghost"
				size="icon"
				onClick={() => select(mailbox)}
				aria-current={active ? "true" : undefined}
				aria-label={accessibleName}
				title={[label === address ? address : `${label} <${address}>`, shared ? t("account.sharedInbox") : null].filter(Boolean).join(" · ")}
				data-testid="nav-mailbox"
				data-mailbox-id={mailbox.id}
				className={cn(
					"h-8 w-full justify-start gap-3 rounded-none rounded-r-full text-sm font-normal text-fg-body max-md:min-h-11 max-md:text-base",
					minimal ? "relative mx-auto w-10 justify-center rounded-full px-0" : "pl-5 pr-3",
					active ? "bg-accent-selected font-semibold text-fg hover:bg-accent-selected" : "hover:bg-surface-muted",
					unread > 0 && "font-semibold",
				)}
			>
				<MailboxInitial mailbox={mailbox} />
				{!minimal && <span className="min-w-0 flex-1 truncate text-left">{address}</span>}
				{!minimal && unread > 0 && (
					<span className="shrink-0 text-xs">{unread > 99 ? "99+" : unread}</span>
				)}
				{minimal && unread > 0 && (
					<span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-center text-xs font-semibold text-on-fill">
						{unread > 99 ? "99+" : unread}
					</span>
				)}
			</Button>
		);

		return (
			<li key={mailbox.id}>
				{minimal ? <Tooltip label={address} placement="right" className="mx-auto">{button}</Tooltip> : button}
			</li>
		);
	});

	return (
		<nav aria-label={t("mailboxes.title")}>
			{minimal ? <hr className="mx-6 my-2 border-line" /> : (
				<NavSectionHeader label={t("mailboxes.title")} open={open} onToggle={toggleOpen} />
			)}
			{(minimal || open) && <ul className="space-y-0.5">{rows}</ul>}
		</nav>
	);
}
