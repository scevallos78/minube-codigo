import type { ArchiveCursor, ArchiveFilters, ArchiveRow, ArchiveState } from "./types";

const STATES: ArchiveState[] = ["todos", "activos", "borrados"];

export function encodeCursor(row: Pick<ArchiveRow, "createdAt" | "id">): string {
	return `${Math.floor(row.createdAt.getTime() / 1000)}_${row.id}`;
}

export function parseCursor(value: string | null): ArchiveCursor | null {
	const match = /^(\d{1,12})_(.{1,191})$/.exec(value ?? "");
	return match ? { createdAt: new Date(Number(match[1]) * 1000), id: match[2] } : null;
}

function parseInstant(value: string | null): Date | null {
	if (!value) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

export function parseArchiveFilters(params: URLSearchParams): ArchiveFilters {
	const state = params.get("estado") as ArchiveState;
	return {
		query: (params.get("q") ?? "").trim().slice(0, 200),
		mailboxId: params.get("buzon") || null,
		state: STATES.includes(state) ? state : "todos",
		from: parseInstant(params.get("desde")),
		to: parseInstant(params.get("hasta")),
		cursor: parseCursor(params.get("cursor")),
	};
}

/** Más nuevo primero; a igual segundo, por id. Igual que el ORDER BY de las dos consultas que se mezclan. */
export function mergeArchiveRows(a: ArchiveRow[], b: ArchiveRow[], limit: number): { rows: ArchiveRow[]; more: boolean } {
	const all = [...a, ...b].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0));
	return { rows: all.slice(0, limit), more: all.length > limit };
}
