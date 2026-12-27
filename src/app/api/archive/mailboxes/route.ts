import { NextResponse } from "next/server";
import { withArchiveAccess } from "@/lib/mail-archive/route";
import { listArchiveMailboxes } from "@/lib/mail-archive/search";

export function GET(request: Request) {
	return withArchiveAccess(request, async ({ env }) => NextResponse.json({ mailboxes: await listArchiveMailboxes(env) }));
}
