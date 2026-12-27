import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@mailflare/plugin-sdk/host/db";
import { calendarEventOverrides, calendarEvents } from "@mailflare/plugin-sdk/host/db/schema";
import { getEnv } from "@mailflare/plugin-sdk/host/lib/cloudflare";
import { createCalendarInvitation } from "@mailflare/plugin-sdk/host/lib/calendar/utils";
import { mailCalendarFile, removedAttendees, storedAttendees } from "../../../../system/lib/calendar/invite-mailer";
import { eventSender } from "../../../../system/lib/calendar/invite-sender";
import type { CalendarEventInput } from "../types";
import type { CalendarEventRouteParams } from "./types";
import { normalizeCalendarColor } from "@mailflare/plugin-sdk/host/lib/calendar/colors";
import { normalizeReminderMinutes } from "@mailflare/plugin-sdk/host/lib/calendar/reminder-utils";
import { normalizeRepeatInterval, normalizeRepeatWeek, normalizeRepeatWeekday, parseCalendarOccurrenceId, parseCalendarRepeatDays, parseExcludedOccurrences } from "@mailflare/plugin-sdk/host/lib/calendar/recurrence";
import { CUSTOM_DAY_LOCKED, editedTimeZone, endLegacySeries, parseRepeatUntil, resolveRepeat, shiftCustomSeries } from "../../../../system/lib/calendar/repeat-fields";
import { limitRrule, rruleEndedBefore } from "@mailflare/plugin-sdk/host/lib/calendar/rrule";
import { deleteOverridesFrom, deleteSeriesRows, shiftOverrides, splitSeriesRows } from "../../../../system/lib/calendar/series-rows";
import { newId } from "@mailflare/plugin-sdk/host/lib/ids";
import { getRequestTimeZone } from "@mailflare/plugin-sdk/host/lib/time/utils";
import { authorizeCalendarRequest, calendarKeyCanSendInvitations } from "@mailflare/plugin-sdk/host/lib/calendar/api-auth";
import { buildSplitAnnouncement } from "../../../../system/lib/calendar/split-announcement";
import { readJsonObject } from "@mailflare/plugin-sdk/host/lib/http/request";
import { appGate } from "@mailflare/plugin-sdk/host/lib/apps/gate";
import { cancelMeetingForEvent } from "@mailflare/plugin-sdk/host/lib/meetings/service";

type EventRow = typeof calendarEvents.$inferSelect;

/** The file that tells guests a whole event is gone. */
function cancellationFile(event: EventRow, organizer: string, attendees: string[], sequence: number): ArrayBuffer {
	return createCalendarInvitation({ title: event.title, description: event.description, location: event.location, startsAt: event.startsAt, endsAt: event.endsAt, uid: event.id, allDay: event.allDay, timeZone: event.timeZone, method: "CANCEL", organizer, attendees, sequence, reminderMinutes: null });
}

/** The file that describes a stored event as it is now: its repeat, the dates it skips and the ones that moved. */
async function currentFile(db: ReturnType<typeof getDb>, event: EventRow, organizer: string, attendees: string[]): Promise<ArrayBuffer> {
	const overrides = (await db.select().from(calendarEventOverrides).where(eq(calendarEventOverrides.eventId, event.id))).map((override) => ({ recurrenceId: new Date(override.occurrenceMs), startsAt: override.startsAt, endsAt: override.endsAt }));
	return createCalendarInvitation({ title: event.title, description: event.description, location: event.location, startsAt: event.startsAt, endsAt: event.endsAt, uid: event.id, allDay: event.allDay, timeZone: event.timeZone, organizer, attendees, sequence: event.eventSequence ?? 0, reminderMinutes: event.reminderMinutes, repeat: event.repeat, rrule: event.rrule, repeatDays: parseCalendarRepeatDays(event.repeatDays), repeatAnchorDay: event.repeatAnchorDay, repeatUntil: event.repeatUntil, repeatInterval: event.repeat === "weekdays" ? 1 : normalizeRepeatInterval(event.repeatInterval), repeatWeekday: event.repeatWeekday, repeatWeek: event.repeatWeek, excludedOccurrences: parseExcludedOccurrences(event.excludedOccurrences), overrides });
}

async function patchHandler(request: Request, { params }: CalendarEventRouteParams) {
	const env = getEnv();
	const { user, key, error } = await authorizeCalendarRequest(env, request, "calendar:write");
	if (error) return error;
	const { eventId } = await params;
	const occurrence = parseCalendarOccurrenceId(eventId);
	const input = await readJsonObject<CalendarEventInput>(request);
	if (!input) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
	const startsAt = new Date(input.startsAt);
	const endsAt = new Date(input.endsAt);
	const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : occurrence?.startsAt;
	if (!input.title?.trim() || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) return NextResponse.json({ error: "Enter a title and valid event times" }, { status: 400 });
	if (effectiveFrom && Number.isNaN(effectiveFrom.getTime())) return NextResponse.json({ error: "Invalid repeat start" }, { status: 400 });
	const db = getDb(env);
	const [existing] = await db.select().from(calendarEvents).where(and(eq(calendarEvents.id, occurrence?.seriesId ?? eventId), eq(calendarEvents.userId, user.id))).limit(1);
	if (!existing) return NextResponse.json({ error: "Event not found" }, { status: 404 });
	// An invitation received by mail is never re-announced to its guests from here.
	const isInboundInvite = existing.responseStatus != null || existing.inviteMessageId != null;
	const timeZone = editedTimeZone(existing, input.repeat, input.timeZone ?? existing.timeZone ?? getRequestTimeZone(request, user.timeZone));
	if (occurrence && (existing.repeat === "none" || occurrence.startsAt < existing.startsAt || (existing.repeatUntil && occurrence.startsAt >= existing.repeatUntil))) return NextResponse.json({ error: "Occurrence not found" }, { status: 404 });
	if (existing.repeat !== "none" && effectiveFrom && existing.repeatUntil && effectiveFrom >= existing.repeatUntil) return NextResponse.json({ error: "No future occurrences remain" }, { status: 404 });
	// A custom series has no repeat_until: its end lives in the rule, so ask the rule.
	if (existing.rrule && effectiveFrom && rruleEndedBefore(existing.rrule, existing.startsAt, existing.timeZone, effectiveFrom)) return NextResponse.json({ error: "No future occurrences remain" }, { status: 404 });
	const attendees = (input.attendees ?? []).map((email) => email.trim()).filter((email) => /^\S+@\S+\.\S+$/.test(email));
	const previousAttendees = storedAttendees(existing.attendees);
	if ((attendees.length || previousAttendees.length) && existing.mailboxId && input.from && !calendarKeyCanSendInvitations(key, existing.mailboxId)) return NextResponse.json({ error: "Sending invitations requires mail send permission for this mailbox" }, { status: 403 });
	const inviteErrors: string[] = [];
	const mailer = existing.mailboxId && input.from && !isInboundInvite
		? { userId: user.id, mailboxId: existing.mailboxId, from: await eventSender(db, existing.mailboxId, input.from) }
		: null;
	// Edited from the calendar with no mailbox to send from: say so instead of leaving the guests out silently.
	if (!key && !existing.mailboxId && !isInboundInvite) inviteErrors.push(...attendees);
	if (input.moveOccurrenceToPast) {
		if (!occurrence || existing.repeat === "none" || startsAt >= new Date()) return NextResponse.json({ error: "Choose a past time for this occurrence" }, { status: 400 });
		const excluded = parseExcludedOccurrences(existing.excludedOccurrences);
		if (excluded.includes(occurrence.startsAt.getTime())) return NextResponse.json({ error: "Occurrence already moved" }, { status: 409 });
		const now = new Date();
		const moved = { ...existing, id: newId("evt"), eventSequence: 0, title: input.title.trim(), description: input.description?.trim() ?? "", location: input.location?.trim() ?? "", attendees: JSON.stringify(attendees), color: normalizeCalendarColor(input.color ?? existing.color), repeat: "none" as const, repeatDays: "[]", repeatAnchorDay: null, repeatUntil: null, repeatInterval: 1, repeatWeekday: null, repeatWeek: null, excludedOccurrences: "[]", rrule: null,
			// A moved occurrence of a DAV series stays part of that resource as an override row; otherwise it is a plain one-off.
			davObjectId: existing.davObjectId === existing.id ? existing.id : null, recurrenceId: existing.davObjectId === existing.id ? occurrence.startsAt : null, startsAt, endsAt, createdAt: now, updatedAt: now };
		const newExcluded = [...excluded, occurrence.startsAt.getTime()];
		// Guests track revisions per UID, so the series row moves to the sequence this update carries.
		const seriesSequence = (existing.eventSequence ?? 0) + 1;
		await db.insert(calendarEvents).values(moved);
		await db.update(calendarEvents).set({ excludedOccurrences: JSON.stringify(newExcluded), eventSequence: seriesSequence, updatedAt: now }).where(eq(calendarEvents.id, existing.id));
		if (mailer) {
			const movedFile = createCalendarInvitation({ title: moved.title, description: moved.description, location: moved.location, startsAt, endsAt, uid: moved.id, allDay: moved.allDay, timeZone: moved.timeZone, organizer: mailer.from, attendees, sequence: 0, reminderMinutes: moved.reminderMinutes });
			// The series keeps its UID: tell its guests it dropped this occurrence, with the same repeat/override context a PATCH resend carries.
			const series = { ...existing, excludedOccurrences: JSON.stringify(newExcluded), eventSequence: seriesSequence };
			inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees, kind: "update", event: moved, file: movedFile }));
			inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees: previousAttendees, kind: "update", event: series, file: await currentFile(db, series, mailer.from, previousAttendees) }));
		}
		return NextResponse.json(inviteErrors.length ? { ok: true, inviteErrors: [...new Set(inviteErrors)] } : { ok: true });
	}
	const repeatUntil = parseRepeatUntil(input.repeatUntil);
	if (repeatUntil === "invalid" || (repeatUntil && repeatUntil <= startsAt)) return NextResponse.json({ error: "Choose an end date after the event starts" }, { status: 400 });
	const repeatFields = resolveRepeat(existing, { ...input, repeatUntil });
	if (!repeatFields) return NextResponse.json({ error: "Choose at least one weekday" }, { status: 400 });
	const repeat = repeatFields.repeat;
	const repeatDays = parseCalendarRepeatDays(repeatFields.repeatDays);
	const repeatInterval = repeat === "weekdays" || repeat === "custom" ? 1 : (input.repeatInterval !== undefined ? normalizeRepeatInterval(input.repeatInterval) : normalizeRepeatInterval(existing.repeatInterval));
	// A listed-days repeat steps day by day, so its interval is always 1.
	let repeatWeekday = input.repeatWeekday !== undefined ? normalizeRepeatWeekday(input.repeatWeekday) : normalizeRepeatWeekday(existing.repeatWeekday);
	let repeatWeek = input.repeatWeek !== undefined ? normalizeRepeatWeek(input.repeatWeek) : normalizeRepeatWeek(existing.repeatWeek);
	if (repeat !== "monthly") {
		if ((input.repeatWeekday !== undefined && normalizeRepeatWeekday(input.repeatWeekday) != null) || (input.repeatWeek !== undefined && normalizeRepeatWeek(input.repeatWeek) != null)) return NextResponse.json({ error: "Weekday repeats are only valid for monthly events" }, { status: 400 });
		repeatWeekday = null;
		repeatWeek = null;
	} else if ((repeatWeekday == null) !== (repeatWeek == null)) return NextResponse.json({ error: "Set both a weekday and a week for this repeat" }, { status: 400 });
	const nextSequence = (existing.eventSequence ?? 0) + 1;
	const event = { ...existing, timeZone, eventSequence: nextSequence, title: input.title.trim(), description: input.description?.trim() ?? "", location: input.location?.trim() ?? "", attendees: JSON.stringify(attendees), color: normalizeCalendarColor(input.color ?? existing.color), ...repeatFields, allDay: typeof input.allDay === "boolean" ? input.allDay : existing.allDay, repeatInterval, repeatWeekday, repeatWeek, reminderMinutes: input.reminderMinutes === undefined ? existing.reminderMinutes : normalizeReminderMinutes(input.reminderMinutes), lastRemindedStart: null, startsAt, endsAt };
	// A kept custom rule is not editable here, so the series may change time of day only: its exclusions and moved occurrences move with it.
	const shifted = event.repeat === "custom" ? shiftCustomSeries(existing, startsAt, timeZone) : null;
	if (event.repeat === "custom" && !shifted) return NextResponse.json({ error: CUSTOM_DAY_LOCKED }, { status: 409 });
	// A custom rule that is kept is edited as a whole series: "this and following" cannot split a rule Mailflare cannot express.
	const splitAt = existing.repeat !== "none" && event.repeat !== "custom" ? effectiveFrom : null;
	if (splitAt && splitAt > existing.startsAt) {
		// The fork continues the series at and after the split; an older start would overlap the truncated original.
		if (startsAt < splitAt) return NextResponse.json({ error: "The new series must start at or after the split point" }, { status: 400 });
		const now = new Date();
		const forkId = newId("evt");
		// The new series is a Mailflare event of its own, never part of the DAV resource it was split from.
		await splitSeriesRows(db, user.id, existing, splitAt, { ...event, id: forkId, eventSequence: 0, davObjectId: null, recurrenceId: null, createdAt: now, updatedAt: now }, existing.rrule ? { rrule: limitRrule(existing.rrule, splitAt, existing.startsAt, existing.timeZone, existing.allDay), eventSequence: nextSequence, updatedAt: now } : { repeatUntil: splitAt, eventSequence: nextSequence, updatedAt: now });
		// Overrides at or after the split belong to the fork; earlier ones stay on the truncated original.
		const stored = await db.select().from(calendarEventOverrides).where(eq(calendarEventOverrides.eventId, existing.id));
		for (const override of stored) {
			if (override.occurrenceMs >= splitAt.getTime()) await db.update(calendarEventOverrides).set({ eventId: forkId, updatedAt: new Date() }).where(and(eq(calendarEventOverrides.eventId, existing.id), eq(calendarEventOverrides.occurrenceMs, override.occurrenceMs)));
		}
		if (mailer && (attendees.length || previousAttendees.length)) {
			const toOverrides = (rows: typeof stored) => rows.map((override) => ({ recurrenceId: new Date(override.occurrenceMs), startsAt: override.startsAt, endsAt: override.endsAt }));
			const { truncationFile, forkFile } = buildSplitAnnouncement({
				original: {
					uid: existing.id, allDay: existing.allDay, timeZone: existing.timeZone, title: existing.title, description: existing.description, location: existing.location,
					startsAt: existing.startsAt, endsAt: existing.endsAt,
					repeat: existing.repeat, rrule: existing.rrule ? limitRrule(existing.rrule, splitAt, existing.startsAt, existing.timeZone, existing.allDay) : null, repeatDays: parseCalendarRepeatDays(existing.repeatDays), repeatAnchorDay: existing.repeatAnchorDay,
					repeatUntil: existing.rrule ? null : splitAt, repeatInterval: existing.repeat === "weekdays" ? 1 : normalizeRepeatInterval(existing.repeatInterval),
					repeatWeekday: existing.repeatWeekday, repeatWeek: existing.repeatWeek,
					reminderMinutes: existing.reminderMinutes, excludedOccurrences: parseExcludedOccurrences(existing.excludedOccurrences),
					overrides: toOverrides(await db.select().from(calendarEventOverrides).where(eq(calendarEventOverrides.eventId, existing.id))),
					sequence: nextSequence,
				},
				fork: {
					uid: forkId, allDay: event.allDay, timeZone: event.timeZone, title: event.title, description: event.description, location: event.location,
					startsAt: event.startsAt, endsAt: event.endsAt,
					repeat: event.repeat, rrule: event.rrule, repeatDays, repeatAnchorDay: event.repeatAnchorDay ?? null,
					repeatUntil: event.repeatUntil, repeatInterval: event.repeatInterval,
					repeatWeekday: event.repeatWeekday, repeatWeek: event.repeatWeek,
					reminderMinutes: event.reminderMinutes, excludedOccurrences: parseExcludedOccurrences(event.excludedOccurrences),
					overrides: toOverrides(await db.select().from(calendarEventOverrides).where(eq(calendarEventOverrides.eventId, forkId))),
					sequence: 0,
				},
				organizer: mailer.from, attendees, originalAttendees: previousAttendees,
			});
			// Guests who stay get the new series in its own mail; for those left out, the dates from here on are cancelled.
			const leaving = removedAttendees(previousAttendees, attendees);
			inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees: removedAttendees(previousAttendees, leaving), kind: "update", event: existing, file: truncationFile }));
			inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees: leaving, kind: "cancelFuture", event: existing, file: truncationFile }));
			inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees, kind: "invite", event, file: forkFile }));
		}
		return NextResponse.json(inviteErrors.length ? { ok: true, inviteErrors: [...new Set(inviteErrors)] } : { ok: true });
	}
	await db.update(calendarEvents).set({ title: event.title, description: event.description, location: event.location, attendees: event.attendees, color: event.color, repeat: event.repeat, repeatDays: event.repeatDays, repeatAnchorDay: event.repeatAnchorDay, repeatInterval: event.repeatInterval, repeatWeekday: event.repeatWeekday, repeatWeek: event.repeatWeek, repeatUntil: event.repeatUntil, rrule: event.rrule, allDay: event.allDay, ...(shifted ? { excludedOccurrences: shifted.excludedOccurrences } : {}), eventSequence: nextSequence, reminderMinutes: event.reminderMinutes, lastRemindedStart: null, timeZone, startsAt, endsAt, updatedAt: new Date() }).where(eq(calendarEvents.id, existing.id));
	if (shifted?.moved) await shiftOverrides(db, user.id, existing.id, shifted.shift);
	if (mailer) {
		if (attendees.length) inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees, kind: "update", event, file: await currentFile(db, event, mailer.from, attendees) }));
		const leaving = removedAttendees(previousAttendees, attendees);
		if (leaving.length) inviteErrors.push(...await mailCalendarFile(env, { ...mailer, attendees: leaving, kind: "cancel", event: existing, file: cancellationFile(existing, mailer.from, leaving, nextSequence) }));
	}
	return NextResponse.json(inviteErrors.length ? { ok: true, inviteErrors: [...new Set(inviteErrors)] } : { ok: true });
}

async function deleteHandler(request: Request, { params }: CalendarEventRouteParams) {
	const env = getEnv();
	const { user, key, error } = await authorizeCalendarRequest(env, request, "calendar:write");
	if (error) return error;
	const { eventId } = await params;
	const occurrence = parseCalendarOccurrenceId(eventId);
	const input = await request.json().catch(() => ({})) as CalendarEventInput;
	const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : occurrence?.startsAt;
	if (effectiveFrom && Number.isNaN(effectiveFrom.getTime())) return NextResponse.json({ error: "Invalid repeat start" }, { status: 400 });
	const db = getDb(env);
	const [existing] = await db.select().from(calendarEvents).where(and(eq(calendarEvents.id, occurrence?.seriesId ?? eventId), eq(calendarEvents.userId, user.id))).limit(1);
	if (!existing) return NextResponse.json({ error: "Event not found" }, { status: 404 });
	if (occurrence && (existing.repeat === "none" || occurrence.startsAt < existing.startsAt || (existing.repeatUntil && occurrence.startsAt >= existing.repeatUntil))) return NextResponse.json({ error: "Occurrence not found" }, { status: 404 });
	// An invitation received by mail is never announced to its guests from here; cancelling one only removes the row.
	const isInboundInvite = existing.responseStatus != null || existing.inviteMessageId != null;
	if (existing.mailboxId && input.from && !calendarKeyCanSendInvitations(key, existing.mailboxId)) return NextResponse.json({ error: "Sending invitations requires mail send permission for this mailbox" }, { status: 403 });
	const attendees = storedAttendees(existing.attendees);
	const mailer = existing.mailboxId && input.from && !isInboundInvite && attendees.length
		? { userId: user.id, mailboxId: existing.mailboxId, from: await eventSender(db, existing.mailboxId, input.from), attendees }
		: null;
	const nextSequence = (existing.eventSequence ?? 0) + 1;
	// The event is already gone when a mail fails, so a failure is reported and never turned into an error.
	const answer = (inviteErrors: string[]) => NextResponse.json(inviteErrors.length ? { ok: true, inviteErrors } : { ok: true });
	if (existing.repeat !== "none" && effectiveFrom && effectiveFrom > existing.startsAt) {
		const end = existing.rrule
			? { rrule: limitRrule(existing.rrule, effectiveFrom, existing.startsAt, existing.timeZone, existing.allDay) }
			: { repeatUntil: endLegacySeries(existing.repeatUntil, effectiveFrom) };
		const alreadyOver = existing.rrule ? rruleEndedBefore(existing.rrule, existing.startsAt, existing.timeZone, effectiveFrom) : existing.repeatUntil !== null && existing.repeatUntil <= effectiveFrom;
		const ended = { ...existing, ...end, eventSequence: nextSequence, updatedAt: new Date() };
		await db.update(calendarEvents).set({ ...end, eventSequence: ended.eventSequence, updatedAt: ended.updatedAt }).where(eq(calendarEvents.id, existing.id));
		// Moved occurrences of a DAV series that fall in the part being deleted go with it.
		if (existing.davObjectId === existing.id) await deleteOverridesFrom(db, user.id, existing.id, effectiveFrom);
		if (!mailer || alreadyOver) return answer([]);
		return answer(await mailCalendarFile(env, { ...mailer, kind: "cancelFuture", event: ended, file: await currentFile(db, ended, mailer.from, attendees) }));
	}
	await deleteSeriesRows(db, user.id, existing.id);
	// The room goes with the event. Not being able to close it never stops the delete.
	await cancelMeetingForEvent(env, user.id, existing.id).catch((cause) => console.error("Cancelling the meeting failed", cause));
	if (!mailer) return answer([]);
	return answer(await mailCalendarFile(env, { ...mailer, kind: "cancel", event: existing, file: cancellationFile(existing, mailer.from, attendees, nextSequence) }));
}

export const PATCH = appGate("app-calendar", patchHandler);
export const DELETE = appGate("app-calendar", deleteHandler);
