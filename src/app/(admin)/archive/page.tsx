"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Search } from "@/components/icons";
import { Alert, Badge, Button, EmptyState, Input, Label, List, ListRow, PageHeader, Panel, Select, SkeletonRows } from "@/design-system";
import { fetchArchive, fetchArchiveMailboxes } from "./api";
import { ArchiveMessageDialog } from "./message-dialog";
import { archiveParams, formatArchiveDate, mailboxLabel, stateLabel } from "./utils";

const EMPTY = { query: "", mailboxId: "", state: "todos", from: "", to: "" };

/** Archivo de correos (estilo Google Vault): todo el correo de todas las cuentas, borrado o no. Solo el superadmin. */
export default function ArchivePage() {
	const [form, setForm] = useState(EMPTY);
	const [filters, setFilters] = useState(EMPTY);
	const [openId, setOpenId] = useState<string | null>(null);
	const mailboxes = useQuery({ queryKey: ["archive", "mailboxes"], queryFn: fetchArchiveMailboxes });
	const results = useInfiniteQuery({
		queryKey: ["archive", "search", filters],
		initialPageParam: "",
		queryFn: ({ pageParam }) => {
			const params = archiveParams(filters);
			if (pageParam) params.set("cursor", pageParam);
			return fetchArchive(params);
		},
		getNextPageParam: (page) => page.nextCursor ?? undefined,
	});
	const messages = results.data?.pages.flatMap((page) => page.messages) ?? [];
	// Los desplegables y fechas filtran al momento; el texto, al pulsar Buscar.
	const apply = (change: Partial<typeof EMPTY>) => {
		const next = { ...form, ...change };
		setForm(next);
		setFilters(next);
	};

	return (
		<div className="space-y-6">
			<PageHeader title="Archivo de correos" description="Todos los correos de todas las cuentas, aunque se hayan borrado o la cuenta ya no exista. Solo tú puedes verlo y cada consulta queda registrada." />
			<Panel asChild>
				<form className="space-y-4" onSubmit={(event) => { event.preventDefault(); setFilters(form); }}>
					<div className="flex gap-2">
						<Input value={form.query} onChange={(event) => setForm({ ...form, query: event.target.value })} aria-label="Buscar en el archivo" placeholder="Persona, asunto o palabras del correo" maxLength={200} />
						<Button type="submit"><Search className="h-4 w-4" />Buscar</Button>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="archive-mailbox">Buzón</Label>
							<Select id="archive-mailbox" containerClassName="w-full" value={form.mailboxId} onChange={(event) => apply({ mailboxId: event.target.value })}>
								<option value="">Todos los buzones</option>
								{(mailboxes.data?.mailboxes ?? []).map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailboxLabel(mailbox)}</option>)}
							</Select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="archive-state">Mostrar</Label>
							<Select id="archive-state" containerClassName="w-full" value={form.state} onChange={(event) => apply({ state: event.target.value })}>
								<option value="todos">Todos los correos</option>
								<option value="borrados">Solo los borrados</option>
								<option value="activos">Solo los que siguen en el buzón</option>
							</Select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="archive-from">Desde</Label>
							<Input id="archive-from" type="date" value={form.from} onChange={(event) => apply({ from: event.target.value })} />
						</div>
						<div className="space-y-1">
							<Label htmlFor="archive-to">Hasta</Label>
							<Input id="archive-to" type="date" value={form.to} onChange={(event) => apply({ to: event.target.value })} />
						</div>
					</div>
				</form>
			</Panel>
			{results.isError && <Alert tone="danger">{results.error.message}</Alert>}
			{results.isLoading && <SkeletonRows count={6} />}
			{results.isSuccess && messages.length === 0 && <EmptyState>No hay correos con esos filtros</EmptyState>}
			{messages.length > 0 && (
				<List aria-label="Correos">
					{messages.map((message) => {
						const state = stateLabel(message);
						return (
							<ListRow key={message.id} asChild>
								<Button type="button" variant="ghost" className="h-auto w-full flex-col items-stretch justify-start gap-1 whitespace-normal text-left font-normal" onClick={() => setOpenId(message.id)}>
									<span className="flex items-center justify-between gap-3">
										<span className="min-w-0 truncate text-sm font-medium text-fg">{message.direction === "inbound" ? message.fromAddr : `Para: ${message.toAddr}`}</span>
										<span className="shrink-0 text-xs text-fg-muted">{formatArchiveDate(message.createdAt)}</span>
									</span>
									<span className="flex items-center justify-between gap-3">
										<span className="min-w-0 truncate text-sm text-fg-body">{message.subject || "(sin asunto)"}</span>
										{state && <Badge variant={state.variant} className="shrink-0">{state.label}</Badge>}
									</span>
									<span className="truncate text-xs text-fg-muted">{message.direction === "inbound" ? "Recibido en" : "Enviado desde"} {message.mailbox ?? "un buzón borrado"}</span>
								</Button>
							</ListRow>
						);
					})}
				</List>
			)}
			{results.hasNextPage && <Button type="button" variant="outline" disabled={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>{results.isFetchingNextPage ? "Cargando…" : "Ver más"}</Button>}
			<ArchiveMessageDialog id={openId} onClose={() => setOpenId(null)} />
		</div>
	);
}
