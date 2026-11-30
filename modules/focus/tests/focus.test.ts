import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AnyEntity, Data, Entity, EntityData, EntityType } from "../../../packages/contracts/entities.ts";
import { composeRules } from "../../../services/api/compose.ts";
import { client } from "../../../tests/support.ts";
import { MemoryStore, SyncService } from "../../kernel/server.ts";
import {
  focusBusinessDay,
  focusTimeSummary,
  habitProgress,
  longFocusProgress,
  reconcileAcceptanceItems,
  resolveAchievementProgress,
  shortFocusProgress,
  type FocusTask,
} from "../index.ts";

const now = Date.parse("2026-02-01T16:15:00Z"); // Monday, February 2 in Shanghai.
const asOf = "2026-02-01T16:15:00Z";
const focusData = { title: "合成焦点", kind: "short", status: "active" } as const;
const taskData = { title: "合成任务", status: "pending", scheduleKind: "unscheduled" } as const;
const habitData = { name: "合成习惯", kind: "quantity", status: "active" } as const;
const achievementData = { title: "合成成就", scope: "lifetime" } as const;

function entity<T extends EntityType>(type: T, id: string, data: EntityData<T>): Entity<T> {
  return { type, id, data, version: 1, updatedAt: asOf, deleted: false } as Entity<T>;
}

test("short focus counts each applicable acceptance item and task once", () => {
  const focus = entity("focus", "a", {
    ...focusData,
    acceptanceItems: ["一", "二", "三"],
    acceptanceIds: ["1", "2", "3"],
    checkedAcceptanceIds: ["1", "1", "stale"],
  });
  const tasks = [
    { id: "a", status: "completed", focusId: focus.id },
    { id: "b", status: "pending", focusId: focus.id },
    { id: "b", status: "pending", focusId: focus.id },
    { id: "c", status: "discarded", focusId: focus.id },
    { id: "d", status: "completed", focusId: focus.id, deleted: true },
    { id: "e", status: "completed", focusId: "other" },
  ] satisfies FocusTask[];
  assert.deepEqual(shortFocusProgress(focus, tasks), {
    current: 2, target: 5, ratio: 0.4,
    acceptance: { current: 1, target: 3, ratio: 1 / 3 },
    tasks: { current: 1, target: 2, ratio: 0.5 },
  });
  assert.equal(shortFocusProgress({ ...focus, data: focusData }, []).ratio, 0);
});

test("acceptance IDs survive reordering and duplicate labels and avoid collisions", () => {
  const previous = { acceptanceItems: ["一", "二", "一"], acceptanceIds: ["first", "acceptance-r2:0", "second"] };
  assert.deepEqual(reconcileAcceptanceItems(["二", "一", "三", "一", "一"], previous, 2),
    ["acceptance-r2:0", "first", "acceptance-r2:1", "second", "acceptance-r2:2"]);
  assert.deepEqual(reconcileAcceptanceItems(["旧"], { acceptanceItems: ["旧"] }), ["legacy:0"]);
});

const habit = entity("habit", "habit", habitData);
const habitRule = (id: string, effectiveFrom: string, data: Partial<EntityData<"habitRule">>) =>
  entity("habitRule", id, { habitId: habit.id, effectiveFrom, ...data });
const log = (day: string, value: number, ruleId?: string) =>
  entity("habitLog", day, { habitId: habit.id, day, value, ruleId });

test("habit progress follows snapshots, de-duplicates days and clips the annual streak to January 1", () => {
  const quantity = habitRule("quantity", "2025-01-01", { target: 2 });
  const later = habitRule("raised", "2026-01-01", { target: 4 });
  const saved = log("2026-01-01", 2, quantity.id);
  const history = {
    habitRules: [later, quantity],
    habitLogs: [
      log("2025-12-30", 2), log("2025-12-31", 2), saved,
      { ...saved, id: "stale", data: { ...saved.data, value: 0 }, version: 0 },
      log("2026-01-02", 4), log("2026-01-03", 1),
      log("2026-01-05", 4), log("2026-01-06", 50),
      { ...log("2026-01-04", 100), deleted: true },
    ],
  };
  const jan2 = Date.parse("2026-01-01T16:10:00Z");
  const jan5 = Date.parse("2026-01-04T16:10:00Z");
  assert.deepEqual(habitProgress(habit, history, jan2), {
    currentStreak: 4, annualBestStreak: 2, annualCompletedDays: 2, annualValue: 6,
    lifetimeCompletedDays: 4, lifetimeValue: 10,
  });
  assert.deepEqual(habitProgress(habit, history, jan5), {
    currentStreak: 1, annualBestStreak: 2, annualCompletedDays: 3, annualValue: 11,
    lifetimeCompletedDays: 5, lifetimeValue: 15,
  });
  assert.equal(habitProgress(habit, history, jan5, "2025").annualValue, 4);
  assert.equal(habitProgress(habit, history, Date.parse("2026-01-02T18:00:00Z")).currentStreak, 4);
  assert.equal(habitProgress(habit, history, Date.parse("2026-01-03T18:00:00Z")).currentStreak, 0);
});

test("habit cadence uses Shanghai weeks and months and honors quantity, binary and checklist rules", () => {
  const checklist = entity("habit", "checklist", { ...habitData, kind: "checklist", items: ["a", "b"] });
  const binary = entity("habit", "binary", { ...habitData, kind: "binary" });
  const focus = entity("focus", "cadence", {
    ...focusData, kind: "long", habitIds: [habit.id, habit.id, checklist.id, binary.id],
    cadencePeriod: "week", cadenceUnit: "times", cadenceTarget: 3,
  });
  const context = {
    now,
    habits: [habit, checklist, binary],
    habitRules: [habitRule("rule", "2026-01-01", { target: 3 })],
    habitLogs: [
      log("2026-01-31", 20), log("2026-02-01", 3), log("2026-02-02", 2),
      log("2026-02-03", 100),
      entity("habitLog", "checklist-log", { habitId: checklist.id, day: "2026-02-02", items: ["a", "a", "obsolete"] }),
      entity("habitLog", "binary-log", { habitId: binary.id, day: "2026-02-02", value: 1, hidden: true }),
    ],
  };
  assert.equal(focusBusinessDay(now), "2026-02-02");
  assert.deepEqual(longFocusProgress(focus, context), {
    period: "week", startDay: "2026-02-02", throughDay: "2026-02-02",
    unit: "times", current: 1, target: 3, ratio: 1 / 3,
  });
  assert.equal(longFocusProgress(focus, context, "month").current, 2);
  const valueFocus = { ...focus, data: { ...focus.data, cadenceUnit: "value" as const, cadenceTarget: 5 } };
  assert.deepEqual(longFocusProgress(valueFocus, context, "month"), {
    period: "month", startDay: "2026-02-01", throughDay: "2026-02-02",
    unit: "value", current: 7, target: 5, ratio: 1,
  });
});

test("focus time unions overlapping segments across Shanghai month and week boundaries", () => {
  const focus = entity("focus", "minutes", {
    ...focusData, kind: "long", cadenceUnit: "minutes", cadenceTarget: 60,
  });
  const session = (id: string, fields: Partial<EntityData<"session">>) =>
    entity("session", id, {
      domainId: "d", title: "时间", status: "finished", day: "2026-02-01",
      focusId: focus.id, ...fields,
    });
  const running = session("running", { runningSince: "2026-02-01T16:05:00Z", status: "running" });
  const context = {
    now,
    sessions: [
      session("month", { day: "2026-01-31", segments: ["2026-01-31T15:30:00Z/2026-01-31T16:30:00Z"] }),
      session("week", { segments: ["2026-02-01T15:30:00Z/2026-02-01T16:10:00Z"] }),
      running, running,
      session("manual", { day: "2026-02-02", manual: true, elapsedSeconds: 300 }),
      session("unlocated", { elapsedSeconds: 300 }),
      session("cancelled", { status: "cancelled", manual: true, elapsedSeconds: 900 }),
      session("future", { day: "2026-02-03", manual: true, elapsedSeconds: 900 }),
      session("unlinked", { manual: true, elapsedSeconds: 900, focusId: "other" }),
      { ...session("deleted", { manual: true, elapsedSeconds: 900 }), deleted: true },
    ],
  };
  assert.equal(longFocusProgress(focus, context).current, 20);
  assert.equal(longFocusProgress(focus, context, "month").current, 85);
  assert.deepEqual(focusTimeSummary(focus.id, context),
    { weekSeconds: 1200, monthSeconds: 5100, totalSeconds: 6900 });
});

test("achievement progress is derived by scope and keeps a completed result locked", () => {
  const focus = entity("focus", "f", { ...focusData, status: "completed", completedAt: "2026-02-02" });
  const context = {
    now, habits: [habit], focuses: [focus],
    habitRules: [habitRule("rule", "2025-01-01", { target: 2 })],
    habitLogs: [log("2025-12-31", 2), log("2026-01-01", 2), log("2026-01-02", 2), log("2026-02-01", 1)],
    sessions: [
      entity("session", "s", {
        title: "一小时", day: "2026-01-01", domainId: "d", focusId: focus.id, status: "finished",
        segments: ["2025-12-31T15:30:00Z/2025-12-31T16:30:00Z"],
      }),
    ],
  };
  const annual = { ...achievementData, scope: "annual", year: "2026" } as const;
  const auto = { ...annual, autoSource: "habit_days", sourceHabitId: habit.id, target: 2 } as const;
  assert.deepEqual(resolveAchievementProgress(auto, context), {
    current: 2, target: 2, ratio: 1, readyToClaim: true, autoSynced: true, sourceLabel: habit.data.name,
  });
  assert.deepEqual(resolveAchievementProgress({ ...auto, completed: true }, { now }), {
    current: 2, target: 2, ratio: 1, readyToClaim: false, autoSynced: false, sourceLabel: "",
  });
  assert.equal(resolveAchievementProgress({ ...auto, scope: "lifetime" }, context).current, 3);
  assert.equal(resolveAchievementProgress({ ...auto, autoSource: "habit_streak" }, context).current, 2);
  assert.equal(resolveAchievementProgress({ ...auto, autoSource: "habit_streak", scope: "lifetime" }, context).current, 0);
  assert.equal(resolveAchievementProgress({ ...auto, autoSource: "habit_sum" }, context).current, 5);
  assert.equal(resolveAchievementProgress({ ...auto, sourceHabitId: "missing", current: 99 }, context).readyToClaim, false);
  assert.deepEqual(resolveAchievementProgress({ ...achievementData, current: 3, target: 2 }, context), {
    current: 3, target: 2, ratio: 1, readyToClaim: true, autoSynced: false, sourceLabel: "",
  });
  assert.equal(resolveAchievementProgress({ ...annual, autoSource: "focus_hours", sourceFocusId: focus.id }, context).current, 0.5);
  assert.equal(resolveAchievementProgress({ ...achievementData, autoSource: "focus_hours", sourceFocusId: focus.id }, context).current, 1);
  assert.equal(resolveAchievementProgress({ ...annual, autoSource: "focus_done", sourceFocusId: focus.id }, context).current, 1);
  assert.equal(resolveAchievementProgress({ ...annual, year: "2025", autoSource: "focus_done", sourceFocusId: focus.id }, context).current, 0);
});

function setup() {
  const sync = new SyncService(new MemoryStore(), composeRules());
  const c = client(sync, "focus-owner");
  const patch = (row: AnyEntity, data: Data) =>
    c.send({ ...c.command(row.type, row.id, row.version, data), action: "patch" });
  return { c, patch, sync };
}

test("focus rules align stable IDs, validate placement and resolve linked arrays for the current owner", async () => {
  const { c, patch, sync } = setup();
  const domain = await c.create("domain", { name: "领域" });
  const activity = await c.create("activity", { name: "活动", domainId: domain.id });
  const otherDomain = await c.create("domain", { name: "另一领域" });
  const otherOwner = client(sync, "another-owner");
  const unrelatedHabit = await otherOwner.create("habit", habitData);
  const habit = await c.create("habit", habitData);
  const achievement = await c.create("achievement", achievementData);
  const focus = await c.create("focus", {
    ...focusData, domainId: domain.id, activityId: activity.id,
    acceptanceItems: ["一", "二"], habitIds: [habit.id, habit.id.toUpperCase()], achievementIds: [achievement.id],
  });
  assert.deepEqual(focus.data.acceptanceIds, ["acceptance-r1:0", "acceptance-r1:1"]);
  assert.deepEqual(focus.data.habitIds, [habit.id]);
  const updated = await c.update(focus, {
    acceptanceItems: ["二", "一", "三"], acceptanceIds: undefined,
    checkedAcceptanceIds: ["acceptance-r1:1", "acceptance-r1:1"],
  });
  assert.deepEqual(updated.data.acceptanceIds, ["acceptance-r1:1", "acceptance-r1:0", "acceptance-r2:0"]);
  assert.deepEqual(updated.data.checkedAcceptanceIds, ["acceptance-r1:1"]);
  await assert.rejects(patch(updated, { acceptanceIds: ["dup", "dup", "one"] }), /INVALID_FOCUS_ACCEPTANCE_ITEMS/);
  await assert.rejects(patch(updated, { acceptanceIds: ["1", "2"] }), /INVALID_FOCUS_ACCEPTANCE_ITEMS/);
  await assert.rejects(patch(updated, { checkedAcceptanceIds: ["missing"] }), /INVALID_FOCUS_ACCEPTANCE_SELECTION/);
  await assert.rejects(patch(updated, { domainId: otherDomain.id }), /INVALID_ACTIVITY_DOMAIN/);
  await assert.rejects(patch(updated, { domainId: null }), /INVALID_ACTIVITY_DOMAIN/);
  await assert.rejects(patch(updated, { habitIds: ["bad"] }), /INVALID_REFERENCE:habitIds/);
  await assert.rejects(patch(updated, { achievementIds: Array.from({ length: 11 }, () => randomUUID()) }), /TOO_LONG:achievementIds/);
  await assert.rejects(patch(updated, { habitIds: [unrelatedHabit.id] }), /MISSING_REFERENCE:habitIds/);
  await assert.rejects(patch(updated, { achievementIds: [habit.id] }), /MISSING_REFERENCE:achievementIds/);
});

test("same-owner live refs and source pairing are enforced for tasks, practice, and achievements", async () => {
  const { c, patch } = setup();
  const domain = await c.create("domain", { name: "领域" });
  const focus = await c.create("focus", focusData);
  const habit = await c.create("habit", habitData);
  const sessionData = { title: "计时", status: "finished", day: "2026-02-01", domainId: domain.id } as const;
  const progressData = { body: "进度", day: "2026-02-01", domainId: domain.id } as const;
  const missing = randomUUID();

  await assert.rejects(c.create("task", { ...taskData, focusId: missing }), /MISSING_REFERENCE:focusId/);
  await assert.rejects(c.create("session", { ...sessionData, focusId: missing }), /MISSING_REFERENCE:focusId/);
  await assert.rejects(c.create("progress", { ...progressData, focusId: missing }), /MISSING_REFERENCE:focusId/);
  await assert.rejects(c.create("achievement", {
    ...achievementData, autoSource: "habit_streak", sourceHabitId: missing,
  }), /MISSING_REFERENCE:sourceHabitId/);
  await assert.rejects(c.create("achievement", {
    ...achievementData, autoSource: "focus_done", sourceFocusId: missing,
  }), /MISSING_REFERENCE:sourceFocusId/);
  for (const fields of [
    { sourceHabitId: habit.id },
    { autoSource: "manual", sourceFocusId: focus.id },
    { autoSource: "habit_days", sourceFocusId: focus.id },
    { autoSource: "focus_hours", sourceFocusId: focus.id, sourceHabitId: habit.id },
    { autoSource: "habit_sum" },
    { autoSource: "focus_done" },
  ] satisfies Partial<EntityData<"achievement">>[]) {
    await assert.rejects(c.create("achievement", { ...achievementData, ...fields }), /INVALID_ACHIEVEMENT_SOURCE/);
  }
  const achievement = await c.create("achievement", {
    ...achievementData, autoSource: "habit_streak", sourceHabitId: habit.id,
  });
  assert.equal((await patch(achievement, {
    autoSource: "focus_done", sourceHabitId: null, sourceFocusId: focus.id,
  })).outcome, "accepted");
});

test("legacy task and practice puts preserve focus links until a patch explicitly clears them", async () => {
  const { c, patch, sync } = setup();
  const legacy = client(sync, c.owner, "legacy-iphone");
  const domain = await c.create("domain", { name: "领域" });
  const focus = await c.create("focus", focusData);
  const sessionData = { title: "推进", status: "finished", day: "2026-02-01", domainId: domain.id } as const;
  const progressData = { body: "进展", day: "2026-02-01", domainId: domain.id };
  const cases = [
    [await c.create("task", { ...taskData, focusId: focus.id }), { ...taskData, title: "旧端编辑任务" }],
    [await c.create("session", { ...sessionData, focusId: focus.id }), { ...sessionData, title: "旧端编辑推进" }],
    [await c.create("progress", { ...progressData, focusId: focus.id }), { ...progressData, body: "旧端编辑进展" }],
  ] as const;
  for (const [row, oldData] of cases) {
    const replace = (version: number) => legacy.send(legacy.command(row.type, row.id, version, oldData));
    const preserved = await replace(row.version);
    assert.equal(preserved.outcome, "accepted", row.type);
    assert.deepEqual(preserved.entity.data, { ...row.data, ...oldData }, row.type);

    const cleared = await patch(preserved.entity, { focusId: null });
    assert.equal(cleared.outcome, "accepted", row.type);
    assert.ok(!Object.hasOwn(cleared.entity.data, "focusId"), row.type);

    const later = await replace(cleared.entity.version);
    assert.equal(later.outcome, "accepted", row.type);
    assert.deepEqual(later.entity.data, cleared.entity.data, row.type);
  }
});

test("legacy achievement puts preserve either automatic source until an explicit patch clears it", async () => {
  const { c, patch, sync } = setup();
  const legacy = client(sync, c.owner, "legacy-iphone");
  const focus = await c.create("focus", focusData);
  const habit = await c.create("habit", habitData);
  for (const source of [
    { autoSource: "habit_days", sourceHabitId: habit.id },
    { autoSource: "focus_hours", sourceFocusId: focus.id },
  ] as const) {
    const row = await c.create("achievement", { ...achievementData, ...source });
    const oldData = { ...achievementData, title: "旧端编辑成就" };
    const replace = (version: number) => legacy.send(legacy.command(row.type, row.id, version, oldData));
    const preserved = await replace(row.version);
    assert.equal(preserved.outcome, "accepted");
    assert.deepEqual(preserved.entity.data, { ...oldData, ...source });

    const cleared = await patch(preserved.entity, {
      autoSource: null, sourceHabitId: null, sourceFocusId: null,
    });
    assert.equal(cleared.outcome, "accepted");
    assert.deepEqual(cleared.entity.data, oldData);

    const later = await replace(cleared.entity.version);
    assert.equal(later.outcome, "accepted");
    assert.deepEqual(later.entity.data, oldData);
  }
});

test("focus deletion checks every live backlink while archiving and explicit unlinking remain available", async () => {
  const { c, patch } = setup();
  const domain = await c.create("domain", { name: "领域" });
  const focus = await c.create("focus", focusData);
  const task = await c.create("task", { ...taskData, focusId: focus.id });
  const session = await c.create("session", {
    title: "计时", day: "2026-02-01", status: "finished", domainId: domain.id, focusId: focus.id,
  });
  const progress = await c.create("progress", {
    body: "进度", day: "2026-02-01", domainId: domain.id, focusId: focus.id,
  });
  const achievement = await c.create("achievement", {
    ...achievementData, autoSource: "focus_done", sourceFocusId: focus.id,
  });
  const archived = await c.update(focus, { status: "archived", achievementIds: [achievement.id] });
  await assert.rejects(c.remove(archived), /FOCUS_IN_USE_ARCHIVE_INSTEAD:task/);
  const unlinked = await patch(task, { focusId: null });
  assert.equal(unlinked.outcome, "accepted");
  assert.equal(unlinked.entity.data.focusId, undefined);
  await assert.rejects(c.remove(archived), /FOCUS_IN_USE_ARCHIVE_INSTEAD:session/);
  await c.remove(session);
  await assert.rejects(c.remove(archived), /FOCUS_IN_USE_ARCHIVE_INSTEAD:progress/);
  await c.remove(progress);
  await assert.rejects(c.remove(archived), /FOCUS_IN_USE_ARCHIVE_INSTEAD:achievement/);
  await c.remove(achievement);
  assert.equal((await c.remove(archived)).deleted, true);
  await assert.rejects(c.create("task", { ...taskData, focusId: focus.id }), /MISSING_REFERENCE:focusId/);
});
