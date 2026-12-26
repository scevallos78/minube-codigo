/** El mensaje al que lleva un aviso: Android entrega los datos planos y Apple los trae dentro de `mf`. */
export function readPushTarget(data: unknown): { messageId: string; accountId: string | null } | null {
	if (!data || typeof data !== "object") return null;
	const record = data as Record<string, unknown>;
	const source = (record.mf && typeof record.mf === "object" ? record.mf : record) as Record<string, unknown>;
	if (typeof source.messageId !== "string" || !/^[\w-]{1,200}$/.test(source.messageId)) return null;
	return { messageId: source.messageId, accountId: typeof source.accountId === "string" ? source.accountId : null };
}
