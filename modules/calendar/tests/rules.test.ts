import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { MemoryStore, SyncService } from "../../kernel/server.ts";
import { compose, composeRules } from "../../../services/api/compose.ts";
import type { Command, Data, Entity, EntityType } from "../../../packages/contracts/entities.ts";
import { expandCalendarEvents, planDeleteOccurrence, planEditOccurrence, type CalendarWrite } from "../index.ts";

const databaseUrl = process.env.SCHEDULE_TEST_DATABASE_URL;
const backend = databaseUrl ? await compose(databaseUrl) : undefined;
const sync = backend?.sync ?? new SyncService(new MemoryStore(), composeRules());
after(async () => { await backend?.pool.end(); });
const occurredAt = "2026-11-30T00:00:00Z";
const event = { title: "Series", startDay: "2026-12-01", allDay: true } as const;

function account() {
  const owner = "calendar-fixture-" + randomUUID();
  async function send(entityType: EntityType, action: Command["action"], data?: Data, id: string = randomUUID(), baseVersion = 0) {
    const receipt = await sync.execute(owner, "device", {
      entityType, action, data, entityId: id, baseVersion, operationId: randomUUID(), occurredAt,
    });
    assert.equal(receipt.outcome, "accepted");
    return receipt.entity;
  }
  return {
    put: (type: EntityType, data: Data, id?: string, version?: number) =>
      send(type, "put", data, id, version),
    event: (data: Data, id?: string) => send("calendarEvent", "put", data, id),
    patch: (type: EntityType, id: string, version: number, data: Data) =>
      send(type, "patch", data, id, version),
    delete: (type: EntityType, id: string, version: number) =>
      send(type, "delete", undefined, id, version),
    changes: () => sync.changes(owner),
    state: () => sync.state(owner),
    batch: (writes: CalendarWrite[]) => sync.executeBatch(owner, "device", {
      operationId: randomUUID(),
      commands: writes.map((write) => ({
        entityType: write.type, entityId: write.id, baseVersion: write.baseVersion,
        action: write.action, data: "data" in write ? write.data : undefined, occurredAt,
      })),
    }),
  };
}

test("calendar writes validate dates, clocks, all-day spans, and repeat fields", async () => {
  const a = account();
  const cases: [Data, string][] = [
    [{ startDay: "2026-02-29" }, "INVALID_DATE:startDay"],
    [{ endDay: "2026-11-30" }, "CALENDAR_INVALID_DATE_ORDER"],
    [{ allDay: false }, "INVALID_TIME:startTime"],
    [{ startTime: "09:00" }, "CALENDAR_ALL_DAY_HAS_TIME"],
    [{ allDay: false, startTime: "24:00" }, "INVALID_TIME:startTime"],
    [{ allDay: false, startTime: "09:00", endTime: "9:59" }, "INVALID_TIME:endTime"],
    [{ allDay: false, startTime: "09:00", endTime: "09:00" }, "CALENDAR_INVALID_TIME_ORDER"],
    [{ repeat: "none", repeatInterval: 2 }, "CALENDAR_INVALID_REPEAT"],
    [{ repeat: "weekly", repeatInterval: 366 }, "INVALID_NUMBER:repeatInterval"],
    [{ repeat: "weekly", repeatWeekdays: ["1", "1"] }, "CALENDAR_INVALID_WEEKDAYS"],
    [{ repeat: "weekly", repeatWeekdays: ["0"] }, "CALENDAR_INVALID_WEEKDAYS"],
    [{ repeat: "weekly", repeatWeekdays: [] }, "CALENDAR_INVALID_WEEKDAYS"],
    [{ repeat: "daily", repeatWeekdays: ["1"] }, "CALENDAR_INVALID_WEEKDAYS"],
    [{ repeat: "daily", repeatUntil: "2026-11-30" }, "CALENDAR_INVALID_REPEAT_UNTIL"],
    [{ repeat: "daily", excludedDays: ["2026-02-29"] }, "INVALID_DATE:excludedDays"],
    [{ occurrenceDay: event.startDay }, "CALENDAR_INVALID_OCCURRENCE"],
    [{ seriesId: randomUUID() }, "CALENDAR_INVALID_OCCURRENCE"],
  ];
  for (const [input, reason] of cases)
    await assert.rejects(a.event({ ...event, ...input }), { message: reason });
  const created = await a.event({
    ...event, title: "  Night  ", allDay: false, startTime: "23:30", endTime: "00:10", endDay: "2026-12-02",
    repeat: "weekly", repeatWeekdays: ["5", "1"], excludedDays: ["2026-12-03", "2026-12-02", "2026-12-03"],
  });
  assert.equal(created.data.title, "Night");
  assert.deepEqual(created.data.repeatWeekdays, ["1", "5"]);
  assert.deepEqual(created.data.excludedDays, ["2026-12-02", "2026-12-03"]);
});

test("series and focus references use live same-owner records and unique occurrence keys", async () => {
  const a = account();
  const b = account();
  const focus = await a.put("focus", { title: "Focus", kind: "short", status: "active" });
  const series = await a.event({ ...event, repeat: "daily", focusId: focus.id });
  await assert.rejects(b.event({ ...event, focusId: focus.id }), { message: "MISSING_REFERENCE:focusId" });
  const child = { ...event, occurrenceDay: "2026-12-02", seriesId: series.id, focusId: focus.id };
  await assert.rejects(b.event({ ...child, focusId: null }), { message: "MISSING_REFERENCE:seriesId" });
  const [first, second] = await Promise.allSettled([a.event(child), a.event(child)]);
  const accepted = [first, second].filter((result) => result.status === "fulfilled");
  const rejected = [first, second].filter((result) => result.status === "rejected");
  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.message, "CALENDAR_DUPLICATE_OVERRIDE");
  const override = accepted[0].value;
  await assert.rejects(a.event({ ...child, repeat: "none" }), { message: "CALENDAR_INVALID_REPEAT" });
  await assert.rejects(a.event({ ...child, seriesId: override.id }), { message: "CALENDAR_INVALID_SERIES" });
  await assert.rejects(a.event({ ...child, occurrenceDay: "2026-11-29" }), { message: "CALENDAR_INVALID_OCCURRENCE" });
  await assert.rejects(a.patch("calendarEvent", series.id, 1, { seriesId: series.id, occurrenceDay: child.occurrenceDay, repeat: null }),
    { message: "CALENDAR_INVALID_SERIES" });
  await assert.rejects(a.delete("focus", focus.id, 1), { message: "FOCUS_IN_USE_ARCHIVE_INSTEAD:calendarEvent" });
  const archived = await a.patch("focus", focus.id, 1, { status: "archived" });
  assert.equal(archived.data.status, "archived");
  await assert.rejects(a.delete("calendarEvent", series.id, 1), { message: "CALENDAR_SERIES_HAS_OVERRIDES" });
  await assert.rejects(a.patch("calendarEvent", series.id, 1, { repeat: null }), { message: "CALENDAR_SERIES_HAS_OVERRIDES" });
  await assert.rejects(a.patch("calendarEvent", series.id, 1, { repeatUntil: "2026-12-01" }),
    { message: "CALENDAR_SERIES_HAS_OVERRIDES" });
  await assert.rejects(a.patch("calendarEvent", series.id, 1, { excludedDays: [child.occurrenceDay] }),
    { message: "CALENDAR_SERIES_HAS_OVERRIDES" });
  const edited = await a.patch("calendarEvent", override.id, 1, { title: "Updated" });
  assert.equal(edited.data.title, "Updated");
  await a.delete("calendarEvent", override.id, 2);
  const replacement = await a.event(child);
  await assert.rejects(a.put("calendarEvent", child, override.id, 3),
    { message: "CALENDAR_DUPLICATE_OVERRIDE" });
  await a.delete("calendarEvent", replacement.id, 1);
  await a.patch("calendarEvent", series.id, 1, { excludedDays: [child.occurrenceDay] });
  await assert.rejects(a.event(child), { message: "CALENDAR_INVALID_OCCURRENCE" });
  await a.delete("calendarEvent", series.id, 2);
  await a.delete("focus", focus.id, 2);
  await assert.rejects(a.event({ ...event, focusId: focus.id }), { message: "MISSING_REFERENCE:focusId" });
});

test("split and delete plans commit together and a newly added exception blocks a stale split", async () => {
  const a = account();
  const root = await a.event({ ...event, repeat: "daily" });
  await a.event({ ...event, startDay: "2026-11-29", occurrenceDay: "2026-12-05", seriesId: root.id });
  const read = async () => (await a.changes()).changes.map(({ entity }) => entity)
    .filter(({ type }) => type === "calendarEvent") as Entity<"calendarEvent">[];
  const start = "2026-12-04";
  const target = expandCalendarEvents(await read(), start, start)[0];
  const nextId = randomUUID();
  const stale = planEditOccurrence(await read(), target, "following", { title: "Future" }, nextId);
  await a.event({ ...event, occurrenceDay: "2026-12-06", seriesId: root.id });
  const before = await a.state();
  await assert.rejects(a.batch(stale), { message: "CALENDAR_SERIES_HAS_OVERRIDES" });
  assert.deepEqual(await a.state(), before);
  assert.ok(!(await read()).some(({ id }) => id === nextId));

  const split = planEditOccurrence(await read(), target, "following", { title: "Future" }, nextId);
  assert.equal((await a.batch(split)).outcome, "accepted");
  const rows = await read();
  const first = expandCalendarEvents(rows, start, start)[0];
  assert.equal(first.seriesId, nextId);
  assert.equal(first.data.title, "Future");
  assert.equal(rows.find(({ id }) => id === root.id)?.data.repeatUntil, "2026-12-03");
  assert.equal(rows.filter(({ data }) => data.seriesId === nextId).length, 2);
  const removed = planDeleteOccurrence(rows, first, "all");
  assert.equal((await a.batch(removed)).outcome, "accepted");
  assert.deepEqual((await read()).filter(({ deleted }) => !deleted).map(({ id }) => id), [root.id]);
});

test("legacy task replacements preserve duration and patch null clears it", async () => {
  const a = account();
  const base = { title: "Task", scheduleKind: "unscheduled", status: "pending" };
  const task = await a.put("task", { ...base, scheduleDuration: 5 });
  assert.equal(task.data.scheduleDuration, 5);
  const legacy = await a.put("task", { ...base, title: "Legacy" }, task.id, 1);
  assert.equal(legacy.data.scheduleDuration, 5);
  const maximum = await a.patch("task", task.id, 2, { scheduleDuration: 1440 });
  assert.equal(maximum.data.scheduleDuration, 1440);
  await assert.rejects(a.patch("task", task.id, 3, { scheduleDuration: 1441 }), { message: "INVALID_NUMBER:scheduleDuration" });
  await assert.rejects(a.patch("task", task.id, 3, { scheduleDuration: 4 }), { message: "INVALID_NUMBER:scheduleDuration" });
  await assert.rejects(a.patch("task", task.id, 3, { scheduleDuration: 5.5 }), { message: "INVALID_NUMBER:scheduleDuration" });
  const cleared = await a.patch("task", task.id, 3, { scheduleDuration: null });
  assert.ok(!Object.hasOwn(cleared.data, "scheduleDuration"));
});
