// minube.biz: el correo nuevo aparece en la bandeja abierta por Supabase Realtime, sin recargar.
// Uso (tras rebanada.e2e.mjs, con NEXT_PUBLIC_SUPABASE_URL/ANON_KEY en .env.local): node tests/multidominio/en-vivo.e2e.mjs
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
const context = await browser.newContext();
const r = await context.request.post("http://localhost:3000/api/auth/login", { data: { email: "ventas@cartelera.digital", password: "Otra-Clave-2026" }, headers: { Origin: "http://localhost:3000" } });
if (r.status() !== 200) throw new Error("login " + r.status());
const loginBody = await r.json();
const sessionToken = loginBody.token ?? loginBody.sessionToken ?? "1";
await context.addInitScript(([key, value]) => localStorage.setItem(key, value), ["mailflare-session-token", sessionToken]);
console.log("claves login:", Object.keys(loginBody).join(","));
const page = await context.newPage();
let tokenCalls = 0; page.on("request", (r) => { if (r.url().includes("/api/realtime/supabase-token")) tokenCalls++; });
const wsUrls = []; page.on("websocket", (ws) => wsUrls.push(ws.url().replace(/apikey=[^&]+/, "apikey=…")));
await page.goto("http://localhost:3000/inbox", { timeout: 120000 });
await page.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(5000);
page.on("console", (m) => { if (/realtime|supabase|WebSocket/i.test(m.text())) console.log("consola:", m.text().slice(0, 200)); });
console.log("antes: token", tokenCalls, "ws", wsUrls.join(" | "));
const subject = `Vivo navegador ${Date.now()}`;

execFileSync("node", ["scripts/local/simular-sendgrid.mjs", "--to", "ventas@cartelera.digital", "--subject", subject, "--message-id", `<nav-${Date.now()}@x>`], { stdio: "ignore" });
const t0 = Date.now();
await page.getByText(subject).first().waitFor({ timeout: 60000 });
console.log("token:", tokenCalls, "ws:", wsUrls.join(" | "), "apareció en", Date.now() - t0, "ms");
if (!wsUrls.some((u) => u.includes("/realtime/v1/websocket"))) throw new Error("No se conectó a Supabase Realtime");
if (Date.now() - t0 > 10000) throw new Error("El aviso tardó más de 10 s (¿sondeo en vez de Realtime?)");
await page.screenshot({ path: "/tmp/capturas-rebanada/vivo.png" });
console.log("En vivo OK");
await browser.close();
