import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  expandCalendarEvents, planDeleteOccurrence, planEditOccurrence,
  type CalendarEditScope, type CalendarEvent, type CalendarEventEdit, type CalendarEventRecord,
  type CalendarOccurrenceTarget, type CalendarWrite,
} from "../index.ts";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/calendar-events.json", import.meta.url), "utf8")) as {
  expansionCases: { name: string; events: CalendarEvent[]; rangeStart: string; rangeEnd: string; expected: (string | null)[][] }[];
  planning: {
    events: CalendarEventRecord[];
    cases: {
      name: string; target: CalendarOccurrenceTarget; scope: CalendarEditScope;
      edit?: CalendarEventEdit; newId?: string; expected: CalendarWrite[];
    }[];
  };
};
for (const { name, events, rangeStart, rangeEnd, expected } of vectors.expansionCases) {
  test(name, () => {
    for (const input of [events, events.toReversed()]) {
      const rows = expandCalendarEvents(input, rangeStart, rangeEnd);
      assert.deepEqual(rows.map(({ sourceId, seriesId, occurrenceDay, day, startTime, endTime }) =>
        [sourceId, seriesId, occurrenceDay, day, startTime, endTime]), expected);
      for (const row of rows) {
        assert.equal(row.isRecurring, row.seriesId !== null);
        assert.equal(row.isOverride, row.seriesId !== null && row.sourceId !== row.seriesId);
        assert.equal(row.data, events.find(({ id }) => id === row.sourceId)?.data);
      }
    }
  });
}

for (const { name, target, scope, edit, newId, expected } of vectors.planning.cases) {
  test(name, () => {
    const events = vectors.planning.events;
    assert.deepEqual(edit
      ? planEditOccurrence(events, target, scope, edit, newId)
      : planDeleteOccurrence(events, target, scope), expected);
  });
}

const root: CalendarEventRecord = {
  id: "root", version: 4,
  data: {
    title: "Root", startDay: "2026-11-01", endDay: "2026-11-02", startTime: "22:00", endTime: "01:00",
    repeat: "daily", repeatUntil: "2026-11-12", excludedDays: ["2026-11-03", "2026-11-11"],
  },
};
const target = (occurrenceDay: string, sourceId = root.id): CalendarOccurrenceTarget =>
  ({ sourceId, seriesId: root.id, occurrenceDay });
const override = (id: string, occurrenceDay: string, startDay: string): CalendarEventRecord =>
  ({ id, version: 7, data: { title: id, allDay: true, startDay, seriesId: root.id, occurrenceDay } });
const earlier = override("earlier", "2026-11-02", "2026-11-10");
const later = override("later", "2026-11-09", "2026-10-29");
const series = [later, root, earlier];
const write = (id: string, baseVersion: number) => ({ type: "calendarEvent", id, baseVersion });
const drop = (id: string, baseVersion: number) => ({ ...write(id, baseVersion), action: "delete" });
const patch = (id: string, baseVersion: number, data: object) => ({ ...write(id, baseVersion), action: "patch", data });

test("single edits use nominal occurrence dates and only write its exception", () => {
  const day = "2026-11-05";
  assert.deepEqual(planEditOccurrence(series, target(day), "single", { startDay: "2026-11-20", note: "moved" }, "new"), [
    { ...write("new", 0), action: "put", data: {
      title: "Root", startDay: "2026-11-20", endDay: "2026-11-21", note: "moved", startTime: "22:00", endTime: "01:00",
      occurrenceDay: day, seriesId: "root",
    } },
  ]);
  assert.deepEqual(planEditOccurrence(series, target("2026-11-09", "later"), "single", {
    startDay: "2026-11-15", allDay: false, startTime: "11:00",
  }), [patch("later", 7, { startDay: "2026-11-15", allDay: false, startTime: "11:00" })]);
  assert.deepEqual(planEditOccurrence(series, target(day), "single", {}), []);
  assert.throws(() => planEditOccurrence(series, target(day), "single", { repeat: "weekly" }, "new"), /CALENDAR_INVALID_REPEAT/);
  assert.throws(() => planEditOccurrence(series, target(day), "single", { title: "new" }, "LATER"), /CALENDAR_NEW_ID_REQUIRED/);
  assert.throws(() => planEditOccurrence(series, target("2026-11-09"), "single", { title: "stale" }, "new"), /CALENDAR_OCCURRENCE_NOT_FOUND/);
  assert.throws(() => planDeleteOccurrence(series, target("2026-11-03"), "single"), /CALENDAR_OCCURRENCE_NOT_FOUND/);
});

test("single delete removes the exception before excluding the original day", () => {
  assert.deepEqual(planDeleteOccurrence(series, target("2026-11-09", "later"), "single"), [
    drop("later", 7), patch("root", 4, { excludedDays: ["2026-11-03", "2026-11-09", "2026-11-11"] }),
  ]);
  assert.deepEqual(planDeleteOccurrence(series, target("2026-11-05"), "single"), [
    patch("root", 4, { excludedDays: ["2026-11-03", "2026-11-05", "2026-11-11"] }),
  ]);
});

test("following splits before the nominal cutoff and reparents already edited days atomically", () => {
  assert.deepEqual(planEditOccurrence(series, target("2026-11-06"), "following", {}), []);
  assert.deepEqual(planEditOccurrence(series, target("2026-11-06"), "following", { title: "Future" }, "new"), [
    { ...write("new", 0), action: "put", data: {
      ...root.data, title: "Future", startDay: "2026-11-06", endDay: "2026-11-07", excludedDays: ["2026-11-11"],
    } },
    patch("later", 7, { seriesId: "new" }),
    patch("root", 4, { repeatUntil: "2026-11-05", excludedDays: ["2026-11-03"] }),
  ]);
  assert.deepEqual(planDeleteOccurrence(series, target("2026-11-06"), "following"), [
    drop("later", 7), patch("root", 4, { repeatUntil: "2026-11-05", excludedDays: ["2026-11-03"] }),
  ]);
  assert.deepEqual(planEditOccurrence(series, target("2026-11-01"), "following", { title: "All" }), [
    patch("root", 4, { title: "All" }),
  ]);
  assert.deepEqual(planDeleteOccurrence(series, target("2026-11-01"), "following"),
    planDeleteOccurrence(series, target("2026-11-06"), "all"));
});

test("effective occurrence dates stay attached to clipped slices and moved overrides", () => {
  const rows = expandCalendarEvents(series, "2026-11-10", "2026-11-10");
  const moved = rows.find(({ sourceId }) => sourceId === earlier.id)!;
  assert.deepEqual([moved.occurrenceDay, moved.startDay, moved.endDay],
    ["2026-11-02", "2026-11-10", "2026-11-10"]);
  const clipped = expandCalendarEvents([root], "2026-11-02", "2026-11-02")
    .find(({ occurrenceDay }) => occurrenceDay === "2026-11-01")!;
  assert.deepEqual([clipped.day, clipped.startDay, clipped.endDay],
    ["2026-11-02", "2026-11-01", "2026-11-02"]);
});

test("splitting a clamped monthly occurrence preserves the anchor until explicitly rescheduled", () => {
  const monthly: CalendarEventRecord = { id: "month", version: 1, data: {
    title: "Monthly", allDay: true, startDay: "2026-01-31", repeat: "monthly",
  } };
  const selected = expandCalendarEvents([monthly], "2026-02-28", "2026-02-28")[0];
  const [created] = planEditOccurrence([monthly], selected, "following", { title: "Future" }, "future");
  assert.equal(created.action, "put");
  assert.equal(created.data.startDay, "2026-01-31");
  assert.deepEqual(created.data.excludedDays, ["2026-01-31"]);
  assert.deepEqual(expandCalendarEvents([created], "2026-01-01", "2026-03-31").map(({ day }) => day),
    ["2026-02-28", "2026-03-31"]);
  const [moved] = planEditOccurrence([monthly], selected, "following", { startDay: "2026-03-01" }, "moved");
  assert.equal(moved.action, "put");
  assert.deepEqual(expandCalendarEvents([moved], "2026-01-01", "2026-04-30").map(({ day }) => day),
    ["2026-03-01", "2026-04-01"]);
});

test("splitting a yearly leap series after several clamped occurrences preserves leap day", () => {
  const leap: CalendarEventRecord = { id: "year", version: 1, data: {
    title: "Leap", allDay: true, startDay: "2024-02-29", repeat: "yearly",
  } };
  const selected = expandCalendarEvents([leap], "2027-02-28", "2027-02-28")[0];
  const [created] = planEditOccurrence([leap], selected, "following", { note: "Future" }, "future");
  assert.equal(created.action, "put");
  assert.deepEqual(created.data.excludedDays, ["2024-02-29", "2025-02-28", "2026-02-28"]);
  assert.deepEqual(expandCalendarEvents([created], "2024-01-01", "2028-03-01").map(({ day }) => day),
    ["2027-02-28", "2028-02-29"]);
});

test("all edits rebase date changes and keep overrides that still belong to the series", () => {
  assert.deepEqual(planEditOccurrence(series, target("2026-11-09", "later"), "all", { title: "All", endTime: "02:00" }), [
    patch("root", 4, { title: "All", endTime: "02:00" }),
  ]);
  assert.deepEqual(planEditOccurrence(series, target("2026-11-05"), "all", {
    startDay: "2026-11-07", endDay: "2026-11-09", allDay: true, repeat: "weekly", repeatWeekdays: ["5"],
  }), [
    patch("earlier", 7, { seriesId: null, occurrenceDay: null }),
    patch("later", 7, { seriesId: null, occurrenceDay: null }),
    patch("root", 4, { startDay: "2026-11-03", endDay: "2026-11-05", allDay: true,
      startTime: null, endTime: null, repeat: "weekly", repeatWeekdays: ["5"], excludedDays: null }),
  ]);
  assert.deepEqual(planDeleteOccurrence(series, target("2026-11-06"), "all"), [
    drop("earlier", 7), drop("later", 7), drop("root", 4),
  ]);
  assert.deepEqual(planEditOccurrence(series, target("2026-11-06"), "all", { repeat: null }), [
    patch("earlier", 7, { seriesId: null, occurrenceDay: null }),
    patch("later", 7, { seriesId: null, occurrenceDay: null }),
    patch("root", 4, { repeat: null, repeatUntil: null, excludedDays: null }),
  ]);
});

test("standalone writes preserve span, skip no-ops, and support clearing optional times", () => {
  const event: CalendarEventRecord = { id: "one", version: 2, data: {
    title: "One", startDay: "2026-11-02", startTime: "09:00", endTime: "10:00",
  } };
  const selected = { sourceId: "one", seriesId: null, occurrenceDay: "2026-11-02" };
  for (const scope of ["single", "following", "all"] as const) {
    assert.deepEqual(planEditOccurrence([event], selected, scope, { endTime: null }), [patch("one", 2, { endTime: null })]);
    assert.deepEqual(planEditOccurrence([event], selected, scope, {}), []);
    assert.deepEqual(planDeleteOccurrence([event], selected, scope), [drop("one", 2)]);
  }
  assert.deepEqual(expandCalendarEvents([event], "2026-11-31", "2026-12-01"), []);
  assert.deepEqual(expandCalendarEvents([event], "2026-12-01", "2026-11-01"), []);
});

test("calendar planning rejects work beyond the atomic command limit", () => {
  const daily = { ...root, data: { ...root.data, repeatUntil: undefined } };
  const children = Array.from({ length: 40 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 10, index + 1)).toISOString().slice(0, 10);
    return override("child-" + index, day, day);
  });
  assert.throws(() => planDeleteOccurrence([daily, ...children], target("2026-11-01", "child-0"), "all"),
    /CALENDAR_BATCH_TOO_LARGE/);
});
