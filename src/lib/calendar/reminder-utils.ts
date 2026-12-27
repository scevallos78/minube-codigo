import { expandToolEvents } from "./tool-occurrences";
import type { calendarEvents } from "@/db/schema";

/** Offsets the event editor offers, in minutes before the start. */
export const REMINDER_MINUTE_OPTIONS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080] as const;

export const MAX_REMINDER_MINUTES = 10080;

/** Reminder offset from untrusted input: a whole number of minutes in range, otherwise no reminder. */
export function normalizeReminderMinutes(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER_MINUTES ? value : null;
}

type ReminderTextOptions = { locale?: string; allDay?: boolean; now?: Date };

/** The day and time of an occurrence as a person reads it. The day is left out when it is today, and the time when the event lasts all day. */
function reminderParts(startsAt: Date, timeZone: string, { locale = "en-US", allDay = false, now }: ReminderTextOptions): { today: boolean; day: string; time: string } {
	const day = (value: Date) => new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone }).format(value);
	return {
		today: now !== undefined && day(now) === day(startsAt),
		day: day(startsAt),
		time: allDay ? "" : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(startsAt),
	};
}

const isSpanish = (locale = "en-US") => locale.split("-")[0] === "es";

/** Push body: when the occurrence starts in `timeZone`, then the place if it has one. */
export function formatReminderBody(startsAt: Date, timeZone: string, location: string, options: ReminderTextOptions = {}): string {
	let when: string;
	try {
		const { today, day, time } = reminderParts(startsAt, timeZone, options);
		when = [today ? (isSpanish(options.locale) ? "Hoy" : "Today") : day, time].filter(Boolean).join(", ");
	} catch {
		when = startsAt.toISOString();
	}
	const place = location.trim();
	return place ? `${when} · ${place}` : when;
}

/**
 * The reminder a phone app shows. It passes through Google and Apple unencrypted, so it says when the event is and
 * never its title or place.
 */
export function privateReminderText(startsAt: Date, timeZone: string, options: ReminderTextOptions = {}): { title: string; body: string } {
	const { today, day, time } = reminderParts(startsAt, timeZone, options);
	if (isSpanish(options.locale)) {
		return { title: "Recordatorio de tu calendario", body: `Tienes un evento ${today ? "hoy" : `el ${day}`}${time ? ` a las ${time}` : ""}` };
	}
	return { title: "Calendar reminder", body: `You have an event ${today ? "today" : `on ${day}`}${time ? ` at ${time}` : ""}` };
}

/** The reminder cron period. An "at time of event" reminder has a zero-width window, so it also fires for starts up to this long ago, but only for events that existed (were last saved) before that start. */
export const REMINDER_GRACE_MS = 5 * 60_000;

/** Occurrences of `event` whose reminder is due at `now`, newer than `lastReminded` (ms), oldest first. */
export function dueReminderOccurrences(event: typeof calendarEvents.$inferSelect, now: Date, lastReminded: number, limit: number, overrides?: Array<{ occurrenceMs: number; startsAt: Date; endsAt: Date }>) {
	const lead = (event.reminderMinutes ?? 0) * 60_000;
	const grace = lead === 0 ? REMINDER_GRACE_MS : 0;
	return expandToolEvents([event], new Date(now.getTime() - grace), new Date(now.getTime() + lead + 1), 500, overrides ? new Map([[event.id, overrides]]) : undefined)
		.map((occurrence) => ({ ...occurrence, start: new Date(occurrence.startsAt) }))
		.filter((occurrence) => {
			const start = occurrence.start.getTime();
			// An occurrence already under way only counts if the event was not created or edited after it began.
			if (start <= now.getTime() && event.updatedAt.getTime() > start) return false;
			return start + grace > now.getTime() && start - lead <= now.getTime() && start > lastReminded;
		})
		.slice(0, limit);
}
