"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Plus } from "@/components/icons";
import { Button, Input, zLayer } from "@/design-system";
import { cn } from "@/lib/utils";
import { ROLE_LABEL, domainColorIndex, type MyDomain } from "./api";

const DOT_COLORS = ["", "#0f6b62", "#7c3aed", "#b45309", "#be185d", "#2563eb", "#4d7c0f", "#c2410c", "#0e7490"];

function DomainDot({ domain }: { domain: Pick<MyDomain, "hostname" | "status"> }) {
	const color = DOT_COLORS[domainColorIndex(domain.hostname)];
	const pending = domain.status !== "active";
	return (
		<span
			aria-hidden="true"
			className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
			style={pending ? { border: `2px dashed ${color}` } : { background: color }}
		/>
	);
}

/**
 * Selector de dominio (components.md §3): fija el dominio activo de la consola. La lista sale de
 * las membresías (API con alcance); el selector nunca es el control de acceso.
 */
export function DomainSwitcher({ domains, activeId, superadmin, onSelect, onAddDomain }: {
	domains: MyDomain[];
	activeId: string | null;
	superadmin: boolean;
	onSelect: (domain: MyDomain) => void;
	onAddDomain?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [highlight, setHighlight] = useState(0);
	const listId = useId();
	const buttonRef = useRef<HTMLButtonElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const active = domains.find((domain) => domain.id === activeId) ?? null;
	const filtered = useMemo(() => domains.filter((domain) => domain.hostname.includes(query.trim().toLowerCase())), [domains, query]);

	useEffect(() => {
		if (open) {
			setHighlight(Math.max(0, filtered.findIndex((domain) => domain.id === activeId)));
			inputRef.current?.focus();
		}
	}, [open]); // eslint-disable-line react-hooks/exhaustive-deps

	const close = () => {
		setOpen(false);
		setQuery("");
		buttonRef.current?.focus();
	};

	// Un solo dominio y sin poder agregar: etiqueta estática, no botón.
	if (domains.length === 1 && !superadmin && active) {
		return (
			<div className="flex h-10 min-w-[200px] max-w-[320px] items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm">
				<DomainDot domain={active} />
				<span className="truncate font-semibold text-fg" title={active.hostname}>{active.hostname}</span>
				<span className="text-xs text-fg-muted">{ROLE_LABEL[active.role]}</span>
			</div>
		);
	}

	return (
		<div className="relative">
			<Button
				ref={buttonRef}
				type="button"
				variant="outline"
				role="combobox"
				aria-expanded={open}
				aria-controls={listId}
				aria-haspopup="listbox"
				aria-label={active ? `Dominio activo: ${active.hostname}. Cambiar dominio` : "Elegir dominio"}
				onClick={() => setOpen((value) => !value)}
				onKeyDown={(event) => {
					if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
				}}
				className="flex h-10 min-w-[200px] max-w-[320px] items-center gap-2 rounded-full px-4 text-sm"
			>
				{active ? <DomainDot domain={active} /> : null}
				<span className="truncate font-semibold text-fg" title={active?.hostname}>{active?.hostname ?? "Elige un dominio"}</span>
				{active ? <span className="shrink-0 text-xs text-fg-muted">{ROLE_LABEL[active.role]}</span> : null}
				<ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 text-fg-muted" />
			</Button>
			{open ? (
				<div className={cn("absolute left-0 top-12 w-[min(320px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-2 shadow-md", zLayer.menu)}>
					<Input
						ref={inputRef}
						value={query}
						onChange={(event) => { setQuery(event.target.value); setHighlight(0); }}
						onKeyDown={(event) => {
							if (event.key === "Escape") { event.preventDefault(); close(); }
							else if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((value) => Math.min(value + 1, filtered.length - 1)); }
							else if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((value) => Math.max(value - 1, 0)); }
							else if (event.key === "Enter" && filtered[highlight]) { event.preventDefault(); onSelect(filtered[highlight]); close(); }
						}}
						placeholder="Buscar dominio"
						aria-label="Buscar dominio"
						aria-activedescendant={filtered[highlight] ? `${listId}-${filtered[highlight].id}` : undefined}
						className="mb-2"
					/>
					<ul id={listId} role="listbox" aria-label="Dominios" className="max-h-72 overflow-y-auto">
						{filtered.map((domain, index) => (
							<li
								key={domain.id}
								id={`${listId}-${domain.id}`}
								role="option"
								aria-selected={domain.id === activeId}
								onMouseEnter={() => setHighlight(index)}
								onClick={() => { onSelect(domain); close(); }}
								className={`flex h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm ${index === highlight ? "bg-canvas-hover" : ""} ${domain.id === activeId ? "bg-accent-surface" : ""}`}
							>
								<DomainDot domain={domain} />
								<span className="min-w-0 flex-1 truncate text-fg">{domain.hostname}</span>
								{domain.status !== "active" ? <span className="rounded-full bg-warning-tint px-2 text-xs text-fg">Sin verificar</span> : null}
								{domain.id === activeId ? <Check className="h-4 w-4 text-accent" aria-hidden="true" /> : null}
							</li>
						))}
						{filtered.length === 0 ? <li className="px-2 py-3 text-sm text-fg-muted">Ningún dominio coincide con «{query}»</li> : null}
					</ul>
					{superadmin && onAddDomain ? (
						<>
							<div className="my-2 border-t border-line-subtle" />
							<Button type="button" variant="ghost" onClick={() => { setOpen(false); onAddDomain(); }} className="flex h-10 w-full items-center justify-start gap-2 rounded-md px-2 text-sm text-accent">
								<Plus className="h-4 w-4" aria-hidden="true" /> Agregar dominio
							</Button>
						</>
					) : null}
				</div>
			) : null}
		</div>
	);
}
