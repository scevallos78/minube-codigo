import { normalizeTimeZone } from "../time/utils";
import type { InviteResponse } from "./invite";

/**
 * The words of the mail that carries a calendar file: what an invitation, its updates and its answers say to someone
 * whose mail app does not show the file. Written in the sender's language: Spanish, or English for any other.
 */
export type InviteMailKind = "invite" | "update" | "cancel" | "cancelFuture";

export type InviteMailEvent = {
	title: string;
	description?: string;
	location?: string;
	startsAt: Date;
	endsAt: Date;
	allDay?: boolean;
	timeZone?: string | null;
	repeat?: string;
};

const TEXTS = {
	es: {
		subject: { invite: "Invitación", update: "Invitación actualizada", cancel: "Evento cancelado", cancelFuture: "Próximas fechas canceladas" },
		intro: { invite: "Tienes una invitación a", update: "Este evento cambió", cancel: "Este evento se canceló", cancelFuture: "Este evento ya no se repetirá. Se cancelaron sus próximas fechas" },
		when: "Cuándo", where: "Dónde", repeats: "se repite", allDay: "todo el día",
		answer: { accepted: "Aceptada", tentative: "Aceptada como tentativa", declined: "Rechazada", counter: "Nueva hora propuesta" },
		verb: { accepted: "aceptó", tentative: "aceptó como tentativa", declined: "rechazó", counter: "propuso otra hora para" },
		proposed: "Hora propuesta",
	},
	en: {
		subject: { invite: "Invitation", update: "Updated invitation", cancel: "Cancelled", cancelFuture: "Upcoming dates cancelled" },
		intro: { invite: "You are invited to", update: "This event has been updated", cancel: "This event has been cancelled", cancelFuture: "This event no longer repeats. Its upcoming dates were cancelled" },
		when: "When", where: "Where", repeats: "repeats", allDay: "all day",
		answer: { accepted: "Accepted", tentative: "Tentatively accepted", declined: "Declined", counter: "New time proposed" },
		verb: { accepted: "accepted", tentative: "tentatively accepted", declined: "declined", counter: "proposed a new time for" },
		proposed: "Proposed time",
	},
};

const language = (locale: string) => (locale.split("-")[0] === "es" ? "es" : "en");

/** "lunes, 2 de noviembre de 2026, 15:00 – 16:00 (America/Guayaquil)"; an all-day event shows its days, without a zone. */
export function formatInviteWhen(event: Pick<InviteMailEvent, "startsAt" | "endsAt" | "allDay" | "timeZone">, locale: string): string {
	const lang = language(locale);
	const timeZone = normalizeTimeZone(event.timeZone);
	const date = { weekday: "long", day: "numeric", month: "long", year: "numeric" } as const;
	if (event.allDay) {
		// The stored end is the midnight after the last day.
		const last = new Date(Math.max(event.startsAt.getTime(), event.endsAt.getTime() - 1));
		return `${new Intl.DateTimeFormat(lang, { ...date, timeZone }).formatRange(event.startsAt, last)}, ${TEXTS[lang].allDay}`;
	}
	const range = new Intl.DateTimeFormat(lang, { ...date, hour: "numeric", minute: "2-digit", timeZone }).formatRange(event.startsAt, event.endsAt);
	return `${range} (${timeZone})`;
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export function inviteMail(kind: InviteMailKind, event: InviteMailEvent, locale: string): { subject: string; text: string } {
	const texts = TEXTS[language(locale)];
	const title = oneLine(event.title);
	const repeats = event.repeat && event.repeat !== "none" && kind !== "cancelFuture" ? `, ${texts.repeats}` : "";
	const lines = [
		`${texts.intro[kind]}: ${title}`,
		"",
		// The series start says nothing about which dates are gone.
		...(kind === "cancelFuture" ? [] : [`${texts.when}: ${formatInviteWhen(event, locale)}${repeats}`]),
		...(event.location?.trim() ? [`${texts.where}: ${oneLine(event.location)}`] : []),
		...(event.description?.trim() && (kind === "invite" || kind === "update") ? ["", event.description.trim()] : []),
	];
	return { subject: `${texts.subject[kind]}: ${title}`, text: lines.join("\n").trim() };
}

/** The subject and verb of an answer; `buildReplyText` writes the sentence. */
export function inviteAnswerWords(answer: InviteResponse | "counter", locale: string): { subject: string; verb: string; proposed: string } {
	const texts = TEXTS[language(locale)];
	return { subject: texts.answer[answer], verb: texts.verb[answer], proposed: texts.proposed };
}
