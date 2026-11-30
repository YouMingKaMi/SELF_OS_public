import { maxBatchCommands } from "../../../packages/contracts/command-batch.ts";
import { applyPatch, fieldPatch } from "../../../packages/contracts/edit.ts";
import type { Data, Entity, EntityData } from "../../../packages/contracts/entities.ts";
import { schema } from "../../../packages/contracts/schema.ts";
import { solarOccurrence } from "./solar.ts";

export type CalendarEventData = EntityData<"calendarEvent">;
export type CalendarEvent = Pick<Entity<"calendarEvent">, "id" | "data"> & { deleted?: boolean };
export type CalendarEventRecord = CalendarEvent & { version: number };
export type CalendarOccurrence = {
  /** ID of the record providing the display fields. */
  sourceId: string;
  seriesId: string | null;
  /** Original recurrence date, even on a moved override or later slice of a multi-day event. */
  occurrenceDay: string;
  /** Effective dates of the entire occurrence, including a midnight end boundary. */
  startDay: string;
  endDay: string;
  day: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  isOverride: boolean;
  isRecurring: boolean;
  data: CalendarEventData;
};
export type CalendarOccurrenceTarget = Pick<CalendarOccurrence, "sourceId" | "seriesId" | "occurrenceDay">;
export type CalendarEditScope = "single" | "following" | "all";
type EditableFields = Omit<CalendarEventData, "seriesId" | "occurrenceDay" | "excludedDays">;
export type CalendarEventEdit = { [K in keyof EditableFields]?: EditableFields[K] | null };
export type CalendarWrite = {
  type: "calendarEvent";
  id: string;
  baseVersion: number;
} & (
  | { action: "put"; data: CalendarEventData }
  | { action: "patch"; data: Data }
  | { action: "delete" }
);

const dayMs = 86_400_000;
const minDay = "1900-01-01";
const maxDay = "9999-12-31";
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const recurrenceFields = ["repeatInterval", "repeatWeekdays", "repeatUntil", "excludedDays"] as const;

const ordinal = (day: string) => Date.parse(day + "T00:00:00Z") / dayMs;
const dayString = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
const minOrdinal = ordinal(minDay);
const maxOrdinal = ordinal(maxDay);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function validDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= minDay && day <= maxDay &&
    Number.isFinite(ordinal(day)) && dayString(ordinal(day)) === day;
}

export function isRepeatingEvent(event: CalendarEventData): boolean {
  return !event.seriesId && event.repeat !== undefined && event.repeat !== "none";
}

/** Shared by the pure planner and the server's write validation. */
export function validateCalendarEvent(event: CalendarEventData): void {
  const { startDay, endDay, startTime, endTime, allDay, seriesId, occurrenceDay, repeatUntil } = event;
  if (!event.title?.trim()) throw new Error("REQUIRED:title");
  const fields = schema.calendarEvent.fields;
  for (const field of ["title", "location", "note"] as const) {
    if ((event[field]?.length ?? 0) > fields[field].max) throw new Error("TOO_LONG:" + field);
  }
  for (const [field, day] of Object.entries({ startDay, endDay, repeatUntil, occurrenceDay })) {
    if (day !== undefined && !validDay(day)) throw new Error("INVALID_DATE:" + field);
  }
  if (!startDay) throw new Error("REQUIRED:startDay");
  if (endDay && endDay < startDay) throw new Error("CALENDAR_INVALID_DATE_ORDER");
  if (allDay && (startTime !== undefined || endTime !== undefined))
    throw new Error("CALENDAR_ALL_DAY_HAS_TIME");
  if (!allDay && (!startTime || !time.test(startTime))) throw new Error("INVALID_TIME:startTime");
  if (endTime !== undefined && !time.test(endTime)) throw new Error("INVALID_TIME:endTime");
  if (endTime !== undefined && startTime && (!endDay || endDay === startDay) && endTime <= startTime)
    throw new Error("CALENDAR_INVALID_TIME_ORDER");

  if (Boolean(seriesId) !== Boolean(occurrenceDay)) throw new Error("CALENDAR_INVALID_OCCURRENCE");
  const hasRecurrence = recurrenceFields.some((field) => event[field] !== undefined);
  if (!isRepeatingEvent(event)) {
    if (hasRecurrence || (seriesId && event.repeat !== undefined))
      throw new Error("CALENDAR_INVALID_REPEAT");
    return;
  }
  const { min, max } = fields.repeatInterval;
  if (event.repeatInterval !== undefined &&
      (!Number.isInteger(event.repeatInterval) || event.repeatInterval < min || event.repeatInterval > max))
    throw new Error("INVALID_NUMBER:repeatInterval");
  if (event.repeatWeekdays !== undefined &&
      (event.repeat !== "weekly" || !event.repeatWeekdays.length ||
        event.repeatWeekdays.some((day) => !/^[1-7]$/.test(day)) ||
        new Set(event.repeatWeekdays).size !== event.repeatWeekdays.length))
    throw new Error("CALENDAR_INVALID_WEEKDAYS");
  if (repeatUntil && repeatUntil < startDay) throw new Error("CALENDAR_INVALID_REPEAT_UNTIL");
  if (event.excludedDays?.some((day) => !validDay(day))) throw new Error("INVALID_DATE:excludedDays");
  if ((event.excludedDays?.length ?? 0) > 1000) throw new Error("INVALID_FIELD:excludedDays");
}

/** Monday = 0. UTC is used only for civil date arithmetic. */
const weekday = (day: number) => ((day + 3) % 7 + 7) % 7;

function nextOccurrence(event: CalendarEventData, from: number): number {
  const first = ordinal(event.startDay);
  const last = event.repeatUntil ? ordinal(event.repeatUntil) : maxOrdinal;
  from = Math.max(from, first);
  if (from > last) return Infinity;

  const interval = event.repeatInterval ?? 1;
  let next: number;
  switch (event.repeat) {
    case "daily":
      next = first + Math.ceil((from - first) / interval) * interval;
      break;
    case "weekly": {
      const anchor = first - weekday(first);
      const step = 7 * interval;
      const week = anchor + Math.floor((from - anchor) / step) * step;
      const weekdays = event.repeatWeekdays?.length ? event.repeatWeekdays.map((day) => Number(day) - 1) : [weekday(first)];
      next = Math.min(...weekdays.map((day) => week + day >= from ? week + day : week + step + day));
      break;
    }
    case "monthly":
    case "yearly": {
      const day = solarOccurrence(event.startDay, dayString(from), event.repeat === "monthly" ? "month" : "year", interval);
      next = day ? ordinal(day) : Infinity;
      break;
    }
    default:
      next = from === first ? first : Infinity;
  }
  return next <= last ? next : Infinity;
}

function isNominalOccurrence(event: CalendarEventData, day: string): boolean {
  return isRepeatingEvent(event) && validDay(day) && nextOccurrence(event, ordinal(day)) === ordinal(day);
}

/** Whether a repeat series can have an instance or an override on the original date. */
export function isCalendarOccurrence(event: CalendarEventData, day: string): boolean {
  return !event.excludedDays?.includes(day) && isNominalOccurrence(event, day);
}

const span = (event: CalendarEventData) => ordinal(event.endDay ?? event.startDay) - ordinal(event.startDay);

function overrideKey(seriesId: string, day: string): string {
  return seriesId + "/" + day;
}

/** Expand a closed interval of civil days. A spanning event produces one slice per visible day. */
export function expandCalendarEvents(
  events: readonly CalendarEvent[], rangeStart: string, rangeEnd: string,
): CalendarOccurrence[] {
  if (!validDay(rangeStart) || !validDay(rangeEnd) || rangeStart > rangeEnd) return [];
  const from = ordinal(rangeStart);
  const until = ordinal(rangeEnd);
  const result: CalendarOccurrence[] = [];
  const roots = new Map(events.filter(({ deleted, data }) => !deleted && !data.seriesId).map((row) => [row.id, row]));
  const overrides = new Map<string, CalendarEvent>();
  for (const row of events) {
    const { seriesId, occurrenceDay } = row.data;
    if (row.deleted || !seriesId || !occurrenceDay) continue;
    const root = roots.get(seriesId);
    if (root && isCalendarOccurrence(root.data, occurrenceDay)) {
      const key = overrideKey(seriesId, occurrenceDay);
      const prior = overrides.get(key);
      if (!prior || row.id < prior.id) overrides.set(key, row);
    }
  }

  function append(row: CalendarEvent, start: number, occurrenceDay: string, seriesId: string | null) {
    const allDay = row.data.allDay === true;
    const last = start + span(row.data);
    // Midnight ending a timed span is the exclusive boundary of its previous day.
    const visibleEnd = !allDay && last > start && row.data.endTime === "00:00" ? last - 1 : last;
    const firstSlice = Math.max(from, start);
    const lastSlice = Math.min(until, visibleEnd);
    if (!(firstSlice <= lastSlice)) return;
    const startDay = dayString(start);
    const endDay = dayString(Math.min(last, maxOrdinal));
    for (let day = firstSlice; day <= lastSlice; day++) {
      result.push({
        sourceId: row.id, seriesId, occurrenceDay, startDay, endDay, day: dayString(day), allDay,
        startTime: allDay ? null : day === start ? row.data.startTime ?? null : "00:00",
        endTime: allDay ? null : day === last ? row.data.endTime ?? null : "24:00",
        isOverride: Boolean(row.data.seriesId), isRecurring: seriesId !== null, data: row.data,
      });
    }
  }

  for (const root of roots.values()) {
    const { data, id } = root;
    if (!isRepeatingEvent(data)) {
      append(root, ordinal(data.startDay), data.startDay, null);
      continue;
    }
    const excluded = new Set(data.excludedDays);
    for (let start = nextOccurrence(data, from - span(data)); start <= until;
      start = nextOccurrence(data, start + 1)) {
      const day = dayString(start);
      if (!excluded.has(day) && !overrides.has(overrideKey(id, day))) append(root, start, day, id);
    }
  }
  // Scan the actual dates independently of the nominal range, so moved exceptions can enter it.
  for (const row of overrides.values()) append(row, ordinal(row.data.startDay), row.data.occurrenceDay!, row.data.seriesId!);

  return result.sort((a, b) => compare(a.day, b.day) || Number(b.allDay) - Number(a.allDay) ||
    compare(a.startTime ?? "", b.startTime ?? "") || compare(a.sourceId, b.sourceId) ||
    compare(a.occurrenceDay, b.occurrenceDay));
}

function liveTarget(events: readonly CalendarEventRecord[], target: CalendarOccurrenceTarget) {
  const active = events.filter((event) => !event.deleted);
  const root = active.find(({ id, data }) => id === (target.seriesId ?? target.sourceId) && !data.seriesId);
  if (!root) throw new Error("CALENDAR_OCCURRENCE_NOT_FOUND");
  const overrides = active.filter(({ data }) => data.seriesId === root.id).sort((a, b) => compare(a.id, b.id));
  const override = overrides.find(({ data }) => data.occurrenceDay === target.occurrenceDay);
  const exists = target.seriesId
    ? isCalendarOccurrence(root.data, target.occurrenceDay) &&
      (override?.id ?? root.id) === target.sourceId
    : !isRepeatingEvent(root.data) && root.data.startDay === target.occurrenceDay;
  if (!exists) throw new Error("CALENDAR_OCCURRENCE_NOT_FOUND");
  return { root, overrides, override };
}

const identity = ({ id, version }: CalendarEventRecord) => ({ type: "calendarEvent" as const, id, baseVersion: version });
const remove = (event: CalendarEventRecord): CalendarWrite => ({ ...identity(event), action: "delete" });

function applyChanges(event: CalendarEventRecord, data: CalendarEventData): CalendarWrite[] {
  const patch = fieldPatch(event.data, data);
  return Object.keys(patch).length ? [{ ...identity(event), action: "patch", data: patch }] : [];
}

function add(events: readonly CalendarEventRecord[], id: string | undefined, data: CalendarEventData): CalendarWrite {
  if (!id || events.some((row) => row.id.toLowerCase() === id.toLowerCase()))
    throw new Error("CALENDAR_NEW_ID_REQUIRED");
  return { type: "calendarEvent", id, baseVersion: 0, action: "put", data };
}

function atomic(writes: CalendarWrite[]): CalendarWrite[] {
  if (writes.length > maxBatchCommands) throw new Error("CALENDAR_BATCH_TOO_LARGE");
  return writes;
}

function shiftedDay(day: string, offset: number): string {
  const shifted = ordinal(day) + offset;
  if (shifted < minOrdinal || shifted > maxOrdinal) throw new Error("CALENDAR_INVALID_DATE_ORDER");
  return dayString(shifted);
}

function occurrenceData(event: CalendarEventData, startDay: string): CalendarEventData {
  return {
    ...event, startDay, ...(event.endDay ? { endDay: shiftedDay(startDay, span(event)) } : {}),
  };
}

function standalone({
  seriesId, occurrenceDay, repeat, repeatInterval, repeatWeekdays, repeatUntil, excludedDays, ...data
}: CalendarEventData): CalendarEventData {
  return data;
}

function edited(base: CalendarEventData, changes: CalendarEventEdit, anchor = base.startDay): CalendarEventData {
  const { startDay, endDay, ...details } = changes;
  if (startDay !== undefined && (!startDay || !validDay(startDay))) throw new Error("INVALID_DATE:startDay");
  if (endDay != null && !validDay(endDay)) throw new Error("INVALID_DATE:endDay");
  const delta = startDay === undefined ? 0 : ordinal(startDay) - ordinal(base.startDay);
  const next = applyPatch(base, details) as CalendarEventData;
  next.startDay = shiftedDay(anchor, delta);
  if (endDay === null) delete next.endDay;
  else if (endDay !== undefined) next.endDay = shiftedDay(endDay, ordinal(anchor) - ordinal(base.startDay));
  else if (base.endDay) next.endDay = shiftedDay(next.startDay, span(base));

  // A switch to all-day or a different recurrence kind removes its former settings.
  if (changes.allDay === true) {
    if (changes.startTime === undefined) delete next.startTime;
    if (changes.endTime === undefined) delete next.endTime;
  }
  if (!next.seriesId && !isRepeatingEvent(next)) {
    for (const field of recurrenceFields) {
      if (field === "excludedDays" || changes[field] === undefined) delete next[field];
    }
  }
  if (next.repeat !== "weekly" && changes.repeatWeekdays === undefined) delete next.repeatWeekdays;
  validateCalendarEvent(next);
  return next;
}

function firstOccurrence(root: CalendarEventData, day: string): boolean {
  return nextOccurrence(root, ordinal(root.startDay)) === ordinal(day);
}

function withExclusions(data: CalendarEventData, days: readonly string[]): CalendarEventData {
  const next = { ...data };
  const relevant = [...new Set(days)].filter((day) => isNominalOccurrence(next, day)).sort();
  if (relevant.length) next.excludedDays = relevant;
  else delete next.excludedDays;
  validateCalendarEvent(next);
  return next;
}

function truncated(root: CalendarEventRecord, day: string): CalendarWrite[] {
  return applyChanges(root, withExclusions(
    { ...root.data, repeatUntil: shiftedDay(day, -1) }, root.data.excludedDays ?? [],
  ));
}

function splitData(root: CalendarEventData, next: CalendarEventData, cutoff: string): CalendarEventData {
  const excluded = (root.excludedDays ?? []).filter((day) => day >= cutoff);
  const { repeat, repeatInterval = 1 } = root;
  if (next.startDay === cutoff && repeat === next.repeat && repeatInterval === (next.repeatInterval ?? 1) &&
      (repeat === "monthly" || repeat === "yearly")) {
    // A clamped day cannot represent the original anchor. Start at the closest
    // earlier unclamped occurrence and mask the dates up to the split point.
    const anchorDay = root.startDay.slice(-2);
    const month = new Date(cutoff + "T00:00:00Z");
    let startDay = cutoff;
    while (startDay.slice(-2) !== anchorDay) {
      month.setUTCDate(1);
      month.setUTCMonth(month.getUTCMonth() - repeatInterval * (repeat === "monthly" ? 1 : 12));
      startDay = solarOccurrence(root.startDay, month.toISOString().slice(0, 10),
        repeat === "monthly" ? "month" : "year", repeatInterval)!;
      excluded.push(startDay);
    }
    if (startDay !== cutoff) next = occurrenceData(next, startDay);
  }
  return withExclusions(next, excluded);
}

/**
 * Plan versioned writes in dependency order. Pass the full live series (including overrides
 * outside the displayed range) and a caller-generated ID for single overrides or a split.
 * Broad edits use the nominal occurrence's dates and leave other explicit edits intact.
 */
export function planEditOccurrence(
  events: readonly CalendarEventRecord[], target: CalendarOccurrenceTarget, scope: CalendarEditScope,
  changes: CalendarEventEdit, newId?: string,
): CalendarWrite[] {
  const { root, override, overrides } = liveTarget(events, target);
  if (!target.seriesId) return applyChanges(root, edited(root.data, changes));
  const day = target.occurrenceDay;
  const nominal = occurrenceData(root.data, day);

  if (scope === "single") {
    const base = override?.data ?? { ...standalone(nominal), seriesId: root.id, occurrenceDay: day };
    const next = edited(base, changes);
    if (!Object.keys(fieldPatch(base, next)).length) return [];
    return override ? applyChanges(override, next) : [add(events, newId, next)];
  }

  const split = scope === "following" && !firstOccurrence(root.data, day);
  const next = edited(nominal, changes, split ? day : root.data.startDay);
  if (split && !Object.keys(fieldPatch(nominal, next)).length) return [];
  const updated = split ? splitData(root.data, next, day) : withExclusions(next, root.data.excludedDays ?? []);
  if (!split) {
    return atomic([
      ...overrides.flatMap((row) => isCalendarOccurrence(updated, row.data.occurrenceDay!)
        ? [] : applyChanges(row, standalone(row.data))),
      ...applyChanges(root, updated),
    ]);
  }

  const future = overrides.filter(({ data }) => data.occurrenceDay! >= day);
  return atomic([
    add(events, newId, updated),
    ...future.flatMap((row) => applyChanges(row, isCalendarOccurrence(updated, row.data.occurrenceDay!)
      ? { ...row.data, seriesId: newId! } : standalone(row.data))),
    ...truncated(root, day),
  ]);
}

/** Removing one occurrence records an exclusion even when a moved override supplied its display. */
export function planDeleteOccurrence(
  events: readonly CalendarEventRecord[], target: CalendarOccurrenceTarget, scope: CalendarEditScope,
): CalendarWrite[] {
  const { root, override, overrides } = liveTarget(events, target);
  const day = target.occurrenceDay;
  if (!target.seriesId || scope === "all" || (scope === "following" && firstOccurrence(root.data, day)))
    return atomic([...overrides.map(remove), remove(root)]);
  if (scope === "following")
    return atomic([...overrides.filter(({ data }) => data.occurrenceDay! >= day).map(remove), ...truncated(root, day)]);
  return [
    ...(override ? [remove(override)] : []),
    ...applyChanges(root, withExclusions(root.data, [...(root.data.excludedDays ?? []), day])),
  ];
}
