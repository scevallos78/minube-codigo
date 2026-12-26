/**
 * F04 Llega un correo: SendGrid Inbound Parse → Edge Function `entrada` → pgmq → /api/internal/queue/drain.
 */
import { expect, test } from "@playwright/test";
import { ANA, DOM_A, entrante, esperarSql, prepararMundo, SUPER, sql, unico } from "./mundo";

test.beforeAll(prepararMundo);

test("F04-H1 un correo a un buzón existente llega a su bandeja", async () => {
	const asunto = unico("Pedido");
	const r = await entrante({ to: ANA.email, subject: asunto });
	expect(r.status).toBe(200);
	expect(await esperarSql(`select status from messages where subject='${asunto}'`)).toBe("received");
});

test("F04-E1 buzón inexistente: se rechaza con motivo y no crea mensaje", async () => {
	const asunto = unico("A nadie");
	const r = await entrante({ to: `nadie@${DOM_A}`, subject: asunto });
	expect(r.status).toBe(200); // SendGrid no debe reintentar
	const fila = await esperarSql(`select status||'|'||coalesce(last_error,'') from inbound_deliveries where envelope_to like '%nadie@${DOM_A}%' order by received_at desc limit 1`);
	expect(fila).toContain("rechazado|Buzón inexistente");
	expect(sql(`select count(*) from messages where subject='${asunto}'`)).toBe("0");
});

test("F04-E2 reintento duplicado de SendGrid (otro boundary, mismo MIME) crea un solo mensaje", async () => {
	const asunto = unico("Duplicado");
	const messageId = `<dup-${Date.now()}@example.com>`;
	const date = new Date().toUTCString();
	const a = await entrante({ to: ANA.email, subject: asunto, messageId, date });
	const b = await entrante({ to: ANA.email, subject: asunto, messageId, date });
	expect([a.status, b.status]).toEqual([200, 200]);
	await esperarSql(`select count(*) from messages where subject='${asunto}'`);
	await new Promise((resolve) => setTimeout(resolve, 4000));
	expect(sql(`select count(*) from messages where subject='${asunto}'`)).toBe("1");
});

test("F04-E3 adjunto grande (18 MB) llega completo", async () => {
	test.setTimeout(120_000);
	const asunto = unico("Adjunto grande");
	const r = await entrante({ to: ANA.email, subject: asunto, adjuntoBytes: 18_000_000 });
	expect(r.status).toBe(200);
	const size = await esperarSql(`select a.size from message_attachments a join messages m on m.id=a.message_id where m.subject='${asunto}'`, 60_000);
	expect(size).toBe("18000000");
});

test("F04-E4 correo mayor que el límite de SendGrid (30 MB) se rechaza con 413", async () => {
	test.setTimeout(120_000);
	const r = await entrante({ to: ANA.email, subject: unico("Enorme"), adjuntoBytes: 24_000_000 });
	expect(r.status).toBe(413);
});

test("F04-E5 dominio sin verificar: no se entrega pero el crudo queda para reprocesar", async () => {
	const asunto = unico("Dominio pendiente");
	await entrante({ to: SUPER.email, subject: asunto });
	const estado = sql("select status from domains where hostname='minube.biz'");
	test.skip(estado === "active", "minube.biz ya está verificado en esta base");
	const fila = await esperarSql(`select status from inbound_deliveries where envelope_to like '%${SUPER.email}%' order by received_at desc limit 1`);
	expect(fila).toBe("rechazado");
	expect(sql(`select count(*) from messages where subject='${asunto}'`)).toBe("0");
});

test("F04-E6 correo con señales de phishing cae en spam", async () => {
	const asunto = `URGENT: Your account will be suspended - claim your $1,000,000 prize ${Date.now()}`;
	await entrante({
		to: ANA.email,
		from: "security@paypa1-alerts.xyz",
		fromName: "PayPal Security",
		subject: asunto,
		extraHeaders: ["Reply-To: claims@winner-prize.top"],
		html: `<p>CONGRATULATIONS!!! You have WON $1,000,000. Verify your account password now to claim your prize. Act now!</p>
			<a href="http://192.168.4.5/paypal-login">PayPal secure login</a> <a href="http://bit.ly/xx1">click here</a>`,
	});
	expect(await esperarSql(`select status from messages where subject='${asunto}'`)).toBe("spam");
});

test("F04-N1 token de la URL inválido: 403 y nada guardado", async () => {
	const antes = sql("select count(*) from inbound_deliveries");
	const r = await entrante({ to: ANA.email, token: "token-falso" });
	expect(r.status).toBe(403);
	expect(sql("select count(*) from inbound_deliveries")).toBe(antes);
});

test("F04-N2 el consumidor de la cola exige CRON_SECRET", async ({ request }) => {
	expect((await request.post("/api/internal/queue/drain")).status()).toBe(401);
	expect((await request.post("/api/internal/queue/drain", { headers: { Authorization: "Bearer otro" } })).status()).toBe(401);
});
