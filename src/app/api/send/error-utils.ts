export function getSendErrorStatus(message: string): number {
	if (message === "Mailbox is required") return 400;
	// minube.biz (B-05): el dominio de SendGrid aún no puede enviar (SendingNotReadyError).
	if (message.includes("todavía no puede enviar: verifica sus registros DNS de SendGrid")) return 409;
	if (message.startsWith("Attachments exceed") || message.startsWith("Subject exceeds") || message.startsWith("Headers exceed") || message.startsWith("Message exceeds Cloudflare") || message.startsWith("A message can include at most")) return 400;
	if (
		message === "Mailbox not found" ||
		message === "Sender account not found" ||
		message === "You do not have permission to send from this mailbox" ||
		message === "Sender address does not match the selected mailbox"
	) {
		return 403;
	}
	return 500;
}
