import type { Rules } from "../kernel/index.ts";
import { fieldPatch } from "../../packages/contracts/edit.ts";
import {
  isCalendarOccurrence, isRepeatingEvent, validateCalendarEvent, type CalendarEventData,
} from "./domain/events.ts";

function recurrence(event: CalendarEventData) {
  const { startDay, repeat, repeatInterval, repeatWeekdays, repeatUntil, excludedDays } = event;
  return { startDay, repeat, repeatInterval, repeatWeekdays, repeatUntil, excludedDays };
}

export const calendarRules = (validLunarDate: (year: number, month: number, day: number) => boolean): Rules => ({
  calendarEvent: {
    validate: validateCalendarEvent,
    prepare({ data }) {
      return {
        ...data,
        title: data.title.trim(),
        repeatWeekdays: data.repeatWeekdays && [...data.repeatWeekdays].sort(),
        excludedDays: data.excludedDays && [...new Set(data.excludedDays)].sort(),
      };
    },
    async check({ id, data, current, refs }, reader) {
      const eq = { seriesId: id.toLowerCase() };
      if (data.seriesId) {
        const root = refs.seriesId?.data as CalendarEventData | undefined;
        if (data.seriesId === eq.seriesId || !root || !isRepeatingEvent(root))
          throw new Error("CALENDAR_INVALID_SERIES");
        if (!isCalendarOccurrence(root, data.occurrenceDay!))
          throw new Error("CALENDAR_INVALID_OCCURRENCE");
        if ((current?.deleted || current?.data.seriesId !== data.seriesId ||
            current.data.occurrenceDay !== data.occurrenceDay) &&
            await reader.count("calendarEvent", { eq: { seriesId: data.seriesId, occurrenceDay: data.occurrenceDay! } }))
          throw new Error("CALENDAR_DUPLICATE_OVERRIDE");
      }
      if (!current || current.deleted || !isRepeatingEvent(current.data)) return;
      if (!isRepeatingEvent(data)) {
        if (await reader.count("calendarEvent", { eq }))
          throw new Error("CALENDAR_SERIES_HAS_OVERRIDES");
        return;
      }
      if (!Object.keys(fieldPatch(recurrence(current.data), recurrence(data))).length) return;
      // Parent edits must also keep every live exception on the revised series. This
      // catches an exception added by another device after a split was planned.
      for (let upper = "9999-12-31";;) {
        const child = await reader.latest("calendarEvent", { eq, lte: { occurrenceDay: upper } }, "occurrenceDay");
        const day = child?.data.occurrenceDay;
        if (!day) break;
        if (!isCalendarOccurrence(data, day)) throw new Error("CALENDAR_SERIES_HAS_OVERRIDES");
        if (day === "1900-01-01") break;
        // Live keys are unique; walk backwards one date at a time through the index.
        const before = new Date(day + "T00:00:00Z");
        before.setUTCDate(before.getUTCDate() - 1);
        upper = before.toISOString().slice(0, 10);
      }
    },
    async checkDelete({ id }, reader) {
      if (await reader.count("calendarEvent", { eq: { seriesId: id.toLowerCase() } }))
        throw new Error("CALENDAR_SERIES_HAS_OVERRIDES");
    },
  },
  importantDay: {
    validate(data) {
      if (data.calendar === "solar" && !data.date)
        throw new Error("REQUIRED:date");
      if (
        data.calendar === "lunar" &&
        (data.lunarYear === undefined ||
          data.lunarMonth === undefined ||
          data.lunarDay === undefined ||
          !validLunarDate(data.lunarYear, data.leap ? -data.lunarMonth : data.lunarMonth, data.lunarDay))
      )
        throw new Error("INVALID_LUNAR_DATE");
      if (data.repeat === "custom" && data.interval === undefined)
        throw new Error("INVALID_INTERVAL");
    },
  },
});
