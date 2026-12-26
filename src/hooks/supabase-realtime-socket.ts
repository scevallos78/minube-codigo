/**
 * minube.biz: en Vercel no hay WebSockets propios, así que el aviso de correo nuevo llega por Supabase
 * Realtime (Broadcast, canal privado `user:<id>`). Esta clase imita lo que use-message-polling usa de un
 * WebSocket (readyState, send, close y los manejadores on*) y habla el protocolo Phoenix de Realtime.
 * El token de acceso lo emite /api/realtime/supabase-token con la sesión de la app.
 */
const HEARTBEAT_MS = 25_000;

type Handler<E> = ((event: E) => void) | null;
type Frame = { topic: string; event: string; payload: Record<string, unknown>; ref: string | null };

export function isSupabaseRealtime(): boolean {
	return process.env.NEXT_PUBLIC_MAILFLARE_REALTIME === "supabase" && !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

export function supabaseRealtimeUrl(baseUrl: string, anonKey: string): string {
	const url = new URL("/realtime/v1/websocket", baseUrl);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	url.searchParams.set("apikey", anonKey);
	url.searchParams.set("vsn", "1.0.0");
	return url.toString();
}

export class SupabaseRealtimeSocket {
	readyState: number = WebSocket.CONNECTING;
	onopen: Handler<Event> = null;
	onmessage: Handler<MessageEvent> = null;
	onerror: Handler<Event> = null;
	onclose: Handler<CloseEvent> = null;
	private socket: WebSocket | null = null;
	private heartbeat: number | null = null;
	private ref = 0;
	private topic = "";
	private closed = false;

	constructor(private readonly tokenUrl = "/api/realtime/supabase-token") {
		void this.start();
	}

	private nextRef() {
		this.ref += 1;
		return String(this.ref);
	}

	private push(frame: Omit<Frame, "ref">) {
		if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ ...frame, ref: this.nextRef() }));
	}

	private async start() {
		try {
			const response = await fetch(this.tokenUrl, { credentials: "same-origin", cache: "no-store" });
			if (!response.ok) throw new Error(`token ${response.status}`);
			const { token, topic } = (await response.json()) as { token: string; topic: string };
			if (this.closed) return;
			this.topic = `realtime:${topic}`;
			const socket = new WebSocket(supabaseRealtimeUrl(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!));
			this.socket = socket;
			socket.onopen = () => {
				this.push({ topic: this.topic, event: "phx_join", payload: { config: { broadcast: { self: false }, private: true }, access_token: token } });
				this.heartbeat = window.setInterval(() => this.push({ topic: "phoenix", event: "heartbeat", payload: {} }), HEARTBEAT_MS);
			};
			socket.onmessage = (message) => {
				let frame: Frame;
				try { frame = JSON.parse(String(message.data)) as Frame; } catch { return; }
				if (frame.topic !== this.topic) return;
				if (frame.event === "phx_reply" && this.readyState === WebSocket.CONNECTING) {
					if ((frame.payload as { status?: string }).status === "ok") {
						this.readyState = WebSocket.OPEN;
						this.onopen?.(new Event("open"));
					} else this.fail();
					return;
				}
				if (frame.event === "broadcast") {
					const inner = frame.payload as { event?: string; payload?: unknown };
					if (inner.event === "notify" && inner.payload) this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(inner.payload) }));
				}
				if (frame.event === "phx_error" || frame.event === "phx_close") this.fail();
			};
			socket.onerror = () => this.fail();
			socket.onclose = () => this.finish();
		} catch {
			this.fail();
		}
	}

	private fail() {
		this.onerror?.(new Event("error"));
		this.close();
	}

	private finish() {
		if (this.readyState === WebSocket.CLOSED) return;
		this.readyState = WebSocket.CLOSED;
		if (this.heartbeat !== null) window.clearInterval(this.heartbeat);
		this.onclose?.(new CloseEvent("close"));
	}

	/** Los pings de revisión del hook no tienen equivalente en Broadcast; el sondeo de respaldo los cubre. */
	send(_data: string) {}

	close() {
		this.closed = true;
		if (this.socket && this.socket.readyState <= WebSocket.OPEN) this.socket.close();
		else this.finish();
	}
}
