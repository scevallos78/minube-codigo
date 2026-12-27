import { NextResponse } from "next/server";
import { auditArchive, withArchiveAccess } from "@/lib/mail-archive/route";
import { searchArchive } from "@/lib/mail-archive/search";
import { parseArchiveFilters } from "@/lib/mail-archive/utils";

export function GET(request: Request) {
	return withArchiveAccess(request, async (ctx) => {
		const filters = parseArchiveFilters(new URL(request.url).searchParams);
		const result = await searchArchive(ctx.env, filters);
		if (!filters.cursor) await auditArchive(ctx, "archive.search", { q: filters.query, mailboxId: filters.mailboxId, estado: filters.state, desde: filters.from, hasta: filters.to });
		return NextResponse.json(result);
	});
}
