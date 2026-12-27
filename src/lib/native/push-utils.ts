/** Las pantallas que un aviso puede abrir además de un mensaje. Cualquier otra dirección se ignora. */
const PUSH_SCREENS = ["/calendar"];

export type PushTarget = { accountId: string | null } & ({ messageId: string } | { url: string });

/** A dónde lleva un aviso: Android entrega los datos planos y Apple los trae dentro de `mf`. */
export function readPushTarget(data: unknown): PushTarget | null {
	if (!data || typeof data !== "object") return null;
	const record = data as Record<string, unknown>;
	const source = (record.mf && typeof record.mf === "object" ? record.mf : record) as Record<string, unknown>;
	const accountId = typeof source.accountId === "string" ? source.accountId : null;
	if (typeof source.messageId === "string") return /^[\w-]{1,200}$/.test(source.messageId) ? { messageId: source.messageId, accountId } : null;
	return typeof source.url === "string" && PUSH_SCREENS.includes(source.url) ? { url: source.url, accountId } : null;
}
