#!/usr/bin/env node
// Prueba local de correo en vivo por Supabase Realtime: inicia sesión, pide el token del canal privado,
// se une a él y espera el aviso de un correo simulado por SendGrid. Uso (con dev.sh y MAILFLARE_REALTIME=supabase):
//   node scripts/local/probar-realtime.mjs ventas@cartelera.digital 'Otra-Clave-2026'
import { execFileSync } from "node:child_process";
import WebSocket from "ws";

const [email, password] = process.argv.slice(2);
const app = process.env.APP_URL ?? "http://localhost:3000";
const login = await fetch(`${app}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: app }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!login.ok || !cookie) throw new Error(`login ${login.status}: ${await login.text()}`);
const tokenResponse = await fetch(`${app}/api/realtime/supabase-token`, { headers: { cookie } });
const { token, topic } = await tokenResponse.json();
if (!token) throw new Error(`token ${tokenResponse.status}`);
const url = new URL("/realtime/v1/websocket", process.env.SUPABASE_URL);
url.protocol = "ws:"; url.searchParams.set("apikey", process.env.SUPABASE_ANON_KEY); url.searchParams.set("vsn", "1.0.0");
const socket = new WebSocket(url);
const fullTopic = `realtime:${topic}`;
const timer = setTimeout(() => { console.error("Sin aviso en 20 s"); process.exit(1); }, 20_000);
socket.on("open", () => socket.send(JSON.stringify({ topic: fullTopic, event: "phx_join", payload: { config: { broadcast: { self: false }, private: true }, access_token: token }, ref: "1" })));
socket.on("message", (data) => {
	const frame = JSON.parse(String(data));
	if (frame.event === "phx_reply" && frame.ref === "1") {
		if (frame.payload.status !== "ok") { console.error("Unión rechazada", JSON.stringify(frame.payload)); process.exit(1); }
		console.log(`Unido a ${topic}; simulando un correo…`);
		execFileSync("node", ["scripts/local/simular-sendgrid.mjs", "--to", email, "--subject", `En vivo ${Date.now()}`, "--message-id", `<vivo-${Date.now()}@x>`], { stdio: "ignore" });
	}
	if (frame.event === "broadcast" && frame.payload.event === "notify") {
		console.log("Aviso recibido:", JSON.stringify(frame.payload.payload).slice(0, 200));
		clearTimeout(timer); socket.close(); process.exit(0);
	}
});
