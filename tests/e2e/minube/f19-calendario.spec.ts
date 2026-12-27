/** F19: calendario. Invitaciones por correo de ida y vuelta, series y avisos a los invitados que salen. */
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { ANA, BETO, CARLA, ENTRADA, SENDGRID_LOG, TOKEN, cookiesDe, esperarSql, id, prepararMundo, sesion, sql, unico } from "./mundo";

type Envio = {
	from: { email: string };
	subject: string;
	personalizations: { to: { email: string }[] }[];
	content: { value: string }[];
	headers: Record<string, string>;
	attachments?: { type: string; filename: string; content: string }[];
};

const envios = (): Envio[] => (existsSync(SENDGRID_LOG) ? readFileSync(SENDGRID_LOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line).body) : []);
const para = (envio: Envio) => envio.personalizations[0].to[0].email;
const ics = (envio: Envio) => Buffer.from(envio.attachments![0].content, "base64").toString().replace(/\r\n /g, "");

/** Los correos con este título que salen mientras corre `accion`. */
async function enviosDe(titulo: string, accion: () => Promise<unknown>): Promise<Envio[]> {
	const antes = envios().length;
	await accion();
	return envios().slice(antes).filter((envio) => envio.subject.includes(titulo));
}

/** Lleva un correo que minube envió hasta el buzón de quien lo recibe, como haría Internet. */
async function entregar(envio: Envio) {
	const boundary = `mime-${randomUUID()}`;
	const [adjunto] = envio.attachments!;
	const raw = [
		`From: <${envio.from.email}>`, `To: <${para(envio)}>`, `Subject: =?utf-8?B?${Buffer.from(envio.subject).toString("base64")}?=`,
		`Message-ID: ${envio.headers["Message-ID"]}`, `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
		`--${boundary}`, "Content-Type: text/plain; charset=utf-8", "", envio.content[0].value,
		`--${boundary}`, `Content-Type: ${adjunto.type}; name="${adjunto.filename}"`, `Content-Disposition: attachment; filename="${adjunto.filename}"`, "Content-Transfer-Encoding: base64", "",
		adjunto.content.replace(/.{76}/g, "$&\r\n"), `--${boundary}--`, "",
	].join("\r\n");
	const form = new FormData();
	form.set("envelope", JSON.stringify({ to: [para(envio)], from: envio.from.email }));
	form.set("email", raw);
	expect((await fetch(`${ENTRADA}/${TOKEN}`, { method: "POST", body: form })).status).toBe(200);
}

const copiaDe = (persona: { email: string }, titulo: string, columnas: string) =>
	`select ${columnas} from calendar_events where title='${titulo}' and user_id='${id.cuenta(persona.email)}'`;

/** Un lunes futuro a las 20:00 de Ecuador, que en UTC ya es martes. */
function lunesDeNoche(): Date {
	const fecha = new Date(Date.now() + 3 * 86_400_000);
	fecha.setUTCHours(1, 0, 0, 0);
	while (fecha.getUTCDay() !== 2) fecha.setUTCDate(fecha.getUTCDate() + 1);
	return fecha;
}

function evento(titulo: string, extra: Record<string, unknown> = {}) {
	const startsAt = lunesDeNoche();
	return {
		title: titulo, startsAt, endsAt: new Date(+startsAt + 3_600_000), location: "Sala 4", description: "Traer el informe",
		attendees: [BETO.email], mailboxId: id.buzon(ANA.email), from: ANA.email, timeZone: "America/Guayaquil", ...extra,
	};
}

let ana: APIRequestContext;
let beto: APIRequestContext;

test.beforeAll(async () => {
	await prepararMundo();
	ana = await sesion(ANA);
	beto = await sesion(BETO);
});

test("una invitación semanal llega, se acepta, se cambia y se cancela en los dos calendarios", async () => {
	test.setTimeout(120_000);
	const titulo = unico("Reunión");
	const datos = evento(titulo, { repeat: "weekly", reminderMinutes: 10 });
	let eventoId = "";
	const [invitacion] = await enviosDe(titulo, async () => {
		const response = await ana.post("/api/calendar/events", { data: datos });
		expect(response.status()).toBe(200);
		eventoId = (await response.json()).event.id;
	});
	expect(invitacion.subject).toBe(`Invitación: ${titulo}`);
	expect(invitacion.content[0].value).toMatch(/Cuándo: lunes, .*20:00.*America\/Guayaquil\), se repite\nDónde: Sala 4\n\nTraer el informe/);
	expect(invitacion.attachments![0].type).toContain("method=REQUEST");
	expect(ics(invitacion)).toMatch(/DTSTART;TZID=America\/Guayaquil:\d{8}T200000/);

	await entregar(invitacion);
	expect(await esperarSql(copiaDe(BETO, titulo, "response_status||' '||repeat||' '||reminder_minutes||' '||time_zone"))).toBe("needs-action weekly 10 America/Guayaquil");
	expect(sql(copiaDe(BETO, titulo, "starts_at"))).toBe(sql(`select starts_at from calendar_events where id='${eventoId}'`));

	const mensaje = sql(copiaDe(BETO, titulo, "invite_message_id"));
	const [respuesta] = await enviosDe(titulo, async () => expect((await beto.post(`/api/messages/${mensaje}/invite`, { data: { response: "accepted" } })).status()).toBe(200));
	expect(respuesta.subject).toBe(`Aceptada: ${titulo}`);
	expect(respuesta.content[0].value).toContain(`${BETO.email} aceptó: ${titulo}`);
	await entregar(respuesta);
	expect(await esperarSql(`select attendee_responses from calendar_events where id='${eventoId}' and attendee_responses like '%accepted%'`)).toContain(BETO.email);

	const nuevo = `${titulo} v2`;
	const [cambio] = await enviosDe(nuevo, () => ana.patch(`/api/calendar/events/${eventoId}`, { data: { ...datos, title: nuevo } }));
	expect(cambio.subject).toBe(`Invitación actualizada: ${nuevo}`);
	await entregar(cambio);
	expect(await esperarSql(copiaDe(BETO, nuevo, "response_status"))).toBe("accepted");

	// Terminar la serie desde una fecha: el invitado conserva las anteriores y pierde las siguientes.
	const corte = new Date(+datos.startsAt + 10 * 86_400_000);
	const [fin] = await enviosDe(nuevo, async () => expect((await ana.delete(`/api/calendar/events/${eventoId}`, { data: { from: ANA.email, effectiveFrom: corte } })).status()).toBe(200));
	expect(fin.subject).toBe(`Próximas fechas canceladas: ${nuevo}`);
	await entregar(fin);
	expect(await esperarSql(copiaDe(BETO, nuevo, "repeat_until"))).not.toBe("");

	const [baja] = await enviosDe(nuevo, async () => expect((await ana.delete(`/api/calendar/events/${eventoId}`, { data: { from: ANA.email } })).status()).toBe(200));
	expect(baja.subject).toBe(`Evento cancelado: ${nuevo}`);
	expect(baja.attachments![0].type).toContain("method=CANCEL");
	await entregar(baja);
	await expect.poll(() => sql(copiaDe(BETO, nuevo, "count(*)")), { timeout: 30_000 }).toBe("0");
});

test("quitar un invitado le avisa a esa persona y los demás reciben el cambio", async () => {
	const titulo = unico("Entrega");
	const datos = evento(titulo, { attendees: [BETO.email, CARLA.email] });
	const { event } = await (await ana.post("/api/calendar/events", { data: datos })).json();
	const correos = await enviosDe(titulo, () => ana.patch(`/api/calendar/events/${event.id}`, { data: { ...datos, attendees: [CARLA.email] } }));
	expect(correos.map((correo) => [para(correo), correo.subject]).sort()).toEqual([
		[BETO.email, `Evento cancelado: ${titulo}`],
		[CARLA.email, `Invitación actualizada: ${titulo}`],
	]);
});

test("editar desde otro buzón sale igual, desde el buzón del evento", async () => {
	const titulo = unico("Llamada");
	const datos = evento(titulo);
	const { event } = await (await ana.post("/api/calendar/events", { data: datos })).json();
	const [cambio] = await enviosDe(titulo, async () => {
		const response = await ana.patch(`/api/calendar/events/${event.id}`, { data: { ...datos, from: "otro@minube.biz" } });
		expect(await response.json()).toEqual({ ok: true });
	});
	expect(cambio.from.email).toBe(ANA.email);
});

test("sin buzón de salida, el evento se guarda y avisa que la invitación no salió", async () => {
	const response = await ana.post("/api/calendar/events", { data: evento(unico("Sin buzón"), { mailboxId: undefined, from: "" }) });
	expect((await response.json()).inviteErrors).toEqual([BETO.email]);
});

test.describe("en la pantalla", () => {
	const PANTALLAS = [["computadora", { width: 1280, height: 900 }], ["teléfono", { width: 390, height: 844 }]] as const;

	async function abrir(browser: Browser, viewport: { width: number; height: number }) {
		const context = await browser.newContext({ storageState: await cookiesDe(ANA), viewport, timezoneId: "America/Guayaquil", locale: "es-EC" });
		const page = await context.newPage();
		await page.goto("/calendar");
		await expect(page.getByRole("button", { name: "Evento nuevo" })).toBeVisible();
		return page;
	}

	for (const [nombre, viewport] of PANTALLAS) {
		test(`la semana abre en el día de hoy y el botón de evento nuevo se ve entero (${nombre})`, async ({ browser }) => {
			const page = await abrir(browser, viewport);
			const hoy = new Intl.DateTimeFormat("es", { dateStyle: "short" }).format(new Date());
			await expect(page.getByRole("button", { name: `Añadir evento el ${hoy}` })).toBeInViewport();
			const opciones = await page.getByRole("button", { name: "Opciones del calendario" }).boundingBox();
			expect(opciones!.x + opciones!.width).toBeLessThanOrEqual(viewport.width);
			await page.context().close();
		});

		test(`crear una serie con recordatorio y fin, y verla repetida (${nombre})`, async ({ browser }) => {
			const titulo = unico("Serie");
			const page = await abrir(browser, viewport);
			await page.getByRole("button", { name: "Evento nuevo" }).click();
			const editor = page.getByRole("dialog", { name: "Crear evento" });
			await editor.getByLabel("Nombre del evento").fill(titulo);
			await editor.locator("input[type=date]").first().fill("2027-02-01");
			await editor.locator("input[type=time]").nth(0).fill("20:00");
			await editor.locator("input[type=time]").nth(1).fill("21:00");
			await editor.getByRole("combobox", { name: "Repetir" }).click();
			await page.getByRole("option", { name: "Personalizado…" }).click();
			const repeticion = page.getByRole("dialog", { name: "Repetición personalizada" });
			await repeticion.getByRole("spinbutton", { name: "Repetir cada" }).fill("2");
			await repeticion.getByRole("radio", { name: /Después de/ }).check();
			await repeticion.getByRole("spinbutton", { name: "Después de" }).fill("3");
			await repeticion.getByRole("button", { name: "Listo" }).click();
			await editor.getByRole("combobox", { name: "Recordatorio" }).click();
			await page.getByRole("option", { name: "10 minutos antes" }).click();
			await editor.getByRole("button", { name: "Guardar" }).click();
			await expect(editor).toBeHidden();
			// Cada dos semanas, tres veces: 1 de febrero, 15 de febrero y 1 de marzo.
			const [repeat, intervalo, aviso, hasta] = sql(`select repeat, repeat_interval, reminder_minutes, repeat_until from calendar_events where title='${titulo}'`).split("|");
			expect([repeat, intervalo, aviso]).toEqual(["weekly", "2", "10"]);
			expect(+hasta).toBeGreaterThan(Date.parse("2027-03-02T01:00:00Z") / 1000);
			expect(+hasta).toBeLessThanOrEqual(Date.parse("2027-03-16T01:00:00Z") / 1000);
			await page.context().close();
		});
	}

	test("cambiar una serie en curso deja intactas las fechas pasadas", async ({ browser }) => {
		const titulo = unico("Clase");
		const startsAt = new Date(Date.now() - 7 * 86_400_000);
		startsAt.setUTCHours(15, 0, 0, 0);
		const { event } = await (await ana.post("/api/calendar/events", { data: evento(titulo, { attendees: [], repeat: "daily", startsAt, endsAt: new Date(+startsAt + 3_600_000) }) })).json();
		const page = await abrir(browser, { width: 1280, height: 900 });
		await page.getByRole("button", { name: new RegExp(titulo) }).first().click();
		const editor = page.getByRole("dialog", { name: "Editar evento" });
		await editor.getByLabel("Nombre del evento").fill(`${titulo} nueva`);
		await editor.getByRole("button", { name: "Guardar" }).click();
		await expect(editor).toBeHidden();
		expect(sql(`select title from calendar_events where id='${event.id}' and repeat_until is not null`)).toBe(titulo);
		expect(sql(`select repeat from calendar_events where title='${titulo} nueva' and starts_at > ${Math.floor(Date.now() / 1000) - 60}`)).toBe("daily");
		await page.context().close();
	});

	test("arrastrar un evento lo cambia de día y conserva la hora", async ({ browser }) => {
		const titulo = unico("Mover");
		// Mediodía del miércoles de la semana que viene, lejos de los bordes de la semana.
		const startsAt = new Date(Date.now() + 7 * 86_400_000);
		startsAt.setUTCDate(startsAt.getUTCDate() - startsAt.getUTCDay() + 3);
		startsAt.setUTCHours(17, 0, 0, 0);
		const { event } = await (await ana.post("/api/calendar/events", { data: evento(titulo, { attendees: [], startsAt, endsAt: new Date(+startsAt + 3_600_000) }) })).json();
		const page = await abrir(browser, { width: 1280, height: 1100 });
		await page.getByRole("button", { name: "Semana siguiente" }).click();
		const dia = await page.getByRole("button", { name: /^Añadir evento el/ }).first().boundingBox();
		const bloque = page.locator("[draggable=true]", { hasText: titulo }).first();
		const caja = (await bloque.boundingBox())!;
		await page.mouse.move(caja.x + 30, caja.y + 10);
		await page.mouse.down();
		await page.mouse.move(caja.x + 30 + dia!.width / 2, caja.y + 10, { steps: 5 });
		await page.mouse.move(caja.x + 30 + dia!.width, caja.y + 10, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => sql(`select starts_at from calendar_events where id='${event.id}'`)).toBe(String(startsAt.getTime() / 1000 + 86_400));
		await page.context().close();
	});
});
