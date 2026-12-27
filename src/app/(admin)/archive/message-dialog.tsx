"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Paperclip } from "@/components/icons";
import { Alert, Badge, Button, confirmDialog, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, SkeletonRows } from "@/design-system";
import { prepareEmailHtml } from "@/lib/email/html";
import { attachmentUrl, fetchArchiveMessage, fetchAttachmentRisk, originalUrl } from "./api";
import { formatArchiveDate, formatSize, stateLabel } from "./utils";

function download(url: string) {
	const link = document.createElement("a");
	link.href = url;
	link.download = "";
	link.click();
}

async function downloadAttachment(messageId: string, attachmentId: string, filename: string) {
	const risk = await fetchAttachmentRisk(messageId, attachmentId).catch(() => ({ level: "unknown" }));
	if (risk.level !== "ok" && !(await confirmDialog({ title: "Este archivo puede ser peligroso", message: `«${filename}» puede contener programas o virus. Descárgalo solo si confías en quien lo envió.`, confirmLabel: "Descargar igual", cancelLabel: "Cancelar" }))) return;
	download(attachmentUrl(messageId, attachmentId));
}

/** El HTML lo escribió un tercero: va limpio, sin imágenes remotas y en un marco aislado que no puede ejecutar nada. */
function MessageBody({ html, text }: { html: string | null; text: string | null }) {
	const prepared = useMemo(() => (html ? prepareEmailHtml(html).html : null), [html]);
	if (!prepared) return <p className="whitespace-pre-wrap break-words text-sm text-fg-body">{text || "(correo sin texto)"}</p>;
	return <iframe title="Contenido del correo" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={prepared} className="h-96 w-full rounded-lg border border-line bg-white" />;
}

export function ArchiveMessageDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
	const detail = useQuery({ queryKey: ["archive", "message", id], queryFn: () => fetchArchiveMessage(id!), enabled: !!id, staleTime: Infinity });
	const message = detail.data?.message;
	const state = message ? stateLabel(message) : null;
	const people: [string, string | null][] = message ? [["De", message.fromAddr], ["Para", message.toAddr], ["Copia", message.ccAddr], ["Copia oculta", message.bccAddr], ["Buzón", message.mailbox]] : [];
	return (
		<Dialog open={!!id} onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent className="max-w-3xl" closeLabel="Cerrar">
				<DialogHeader>
					<DialogTitle className="break-words pr-8">{message ? message.subject || "(sin asunto)" : "Correo archivado"}</DialogTitle>
					<DialogDescription>{message ? formatArchiveDate(message.createdAt) : "Cargando…"}</DialogDescription>
				</DialogHeader>
				{detail.isError && <Alert tone="danger">{detail.error.message}</Alert>}
				{detail.isLoading && <SkeletonRows count={4} />}
				{message && (
					<div className="space-y-4">
						{state && (
							<div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
								<Badge variant={state.variant}>{state.label}</Badge>
								{message.deletedAt && `Se borró el ${formatArchiveDate(message.deletedAt)}`}
							</div>
						)}
						<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
							{people.filter(([, value]) => value).map(([label, value]) => (
								<div key={label} className="contents">
									<dt className="text-fg-muted">{label}</dt>
									<dd className="break-words text-fg-body">{value}</dd>
								</div>
							))}
						</dl>
						<MessageBody html={message.htmlBody} text={message.textBody} />
						{message.attachments.length > 0 && (
							<section aria-label="Adjuntos" className="flex flex-wrap gap-2">
								{message.attachments.map((attachment) => (
									<Button key={attachment.id} type="button" variant="outline" size="sm" className="max-w-full" onClick={() => void downloadAttachment(message.id, attachment.id, attachment.filename)}>
										<Paperclip className="h-4 w-4 shrink-0" />
										<span className="truncate">{attachment.filename}</span>
										<span className="shrink-0 text-fg-muted">{formatSize(attachment.size)}</span>
									</Button>
								))}
							</section>
						)}
						{message.hasOriginal && (
							<Button type="button" variant="outline" size="sm" onClick={() => download(originalUrl(message.id))}>
								<Download className="h-4 w-4" />
								Descargar correo original (.eml)
							</Button>
						)}
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
