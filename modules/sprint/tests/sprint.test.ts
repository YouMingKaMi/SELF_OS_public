import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp, developmentAuth } from "../../../services/api/app.ts";
import { composeRules } from "../../../services/api/compose.ts";
import { client } from "../../../tests/support.ts";
import { MemoryStore, SyncService } from "../../kernel/server.ts";
import {
  projectSprint,
  projectSprints,
  validateSprintEdit,
  sprintBasis,
  adjustSprintAmount,
  rules,
} from "../index.ts";

function setup() {
  const sync = new SyncService(new MemoryStore(), composeRules(), () => new Date("2026-04-01T00:00:00Z"));
  return { sync, c: client(sync, "sprint-owner") };
}

test("Sprint projection derives route progress from nodes and daily quantities", async () => {
  const { c, sync } = setup();
  const sprint = await c.create("sprint", {
    name: "春季学习",
    goal: "完成两条线",
    startDay: "2026-03-01",
    endDay: "2026-03-21",
    status: "active",
    domains: [],
  });
  const domain = await c.create("domain", { name: "编程", focused: true, order: 0 });
  const main = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "main",
    title: "主线",
    domainId: domain.id,
    total: 2,
    weight: 50,
  });
  const stage = await c.create("sprintStage", { lineId: main.id, title: "第一阶段", order: 0 });
  const first = await c.create("sprintNode", {
    stageId: stage.id,
    title: "节点一",
    planDay: 0,
    completedDay: 0,
    order: 0,
  });
  await c.create("sprintNode", { stageId: stage.id, title: "节点二", planDay: 2, order: 1 });
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "quantity",
    title: "读书",
    unit: "页",
    total: 14,
    daily: 2,
    weight: 50,
  });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-01", amount: 3 });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-02", amount: 1 });
  const rows = (
    await sync.readLive("sprint-owner", [
      "sprint",
      "sprintLine",
      "sprintStage",
      "sprintNode",
      "sprintEntry",
      "domain",
    ])
  ).rows;
  const projection = projectSprint(rows, sprint.id, "2026-03-02")!;
  assert.equal(projection.sprint.dayNo, 2);
  const lines = projection.lines as any[];
  assert.deepEqual(
    lines.map((line) => line.stats.done),
    [1, 4],
  );
  assert.equal(lines[0].domain, "编程");
  assert.equal((lines[0].stats as any).expected, 1);
  assert.equal((lines[1].stats as any).todayDone, 1);
  assert.deepEqual(
    projection.todayTasks.map((t) => t.lineId),
    [side.id],
  ); // tomorrow is not due
  assert.equal((projection.overall as any).pct, ((1 / 2) * 50 + (4 / 14) * 50) / 100);
  assert.equal((await projectSprints(rows, "2026-03-02")).active.length, 1);
  assert.equal(first.data.completedDay, 0);
});

test("Sprint rules reject duplicate main lines and duplicate day entries", async () => {
  const { c } = setup();
  const sprint = await c.create("sprint", {
    name: "测试",
    goal: "目标",
    startDay: "2026-03-01",
    endDay: "2026-03-21",
    status: "active",
  });
  await c.create("sprintLine", { sprintId: sprint.id, kind: "main", title: "主线", total: 1, weight: 1 });
  await assert.rejects(
    c.create("sprintLine", { sprintId: sprint.id, kind: "main", title: "重复", total: 1, weight: 1 }),
    /DUPLICATE_SPRINT_MAIN_LINE/,
  );
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "quantity",
    title: "副线",
    unit: "页",
    total: 7,
    daily: 1,
    weight: 1,
  });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-01", amount: 1 });
  await assert.rejects(
    c.create("sprintEntry", { lineId: side.id, day: "2026-03-01", amount: 2 }),
    /DUPLICATE_SPRINT_ENTRY/,
  );
  await assert.rejects(
    c.create("sprintEntry", { lineId: side.id, day: "2026-03-22", amount: 1 }),
    /SPRINT_ENTRY_OUT_OF_RANGE/,
  );
});

test("Sprint read routes expose the projection and reject impossible calendar days", async () => {
  const { c, sync } = setup();
  const sprint = await c.create("sprint", {
    name: "接口测试",
    goal: "目标",
    startDay: "2026-03-01",
    endDay: "2026-03-21",
    status: "active",
  });
  const app = buildApp(sync, developmentAuth("sprint-token-012345678901234", "sprint-owner"));
  try {
    const headers = { authorization: "Bearer sprint-token-012345678901234" };
    const response = await app.inject({ method: "GET", url: "/v1/sprints?day=2026-03-02", headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().active[0].sprint.id, sprint.id);
    const invalid = await app.inject({ method: "GET", url: "/v1/sprints?day=2026-02-31", headers });
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().error, "INVALID_DAY");
  } finally {
    await app.close();
  }
});

async function fixture() {
  const { sync, c } = setup();
  const sprint = await c.create("sprint", {
    name: "一期",
    goal: "学习",
    status: "active",
    startDay: "2026-03-01",
    endDay: "2026-03-28",
  });
  const main = await c.create("sprintLine", { sprintId: sprint.id, title: "主线", kind: "main", weight: 70 });
  const stage = await c.create("sprintStage", { lineId: main.id, title: "阶段" });
  const view = async (day = "2026-03-02") =>
    projectSprint(
      (
        await sync.readLive(c.owner, [
          "sprint",
          "sprintLine",
          "sprintStage",
          "sprintNode",
          "sprintEntry",
          "session",
        ])
      ).rows,
      sprint.id,
      day,
    )!;
  const node = (title: string, planDay: number, completedDay?: number) =>
    c.create("sprintNode", { stageId: stage.id, title, planDay, completedDay });
  return { c, sync, sprint, main, stage, view, node };
}

test("one main reaches 100%, due list includes all outstanding and today's completions; practice never scores", async () => {
  const { c, sprint, view, node } = await fixture();
  await node("首日", 0, 0);
  assert.equal((await view()).overall.pct, 1);
  await node("逾期", 0);
  const task = await node("今日", 1);
  await node("明日", 2);
  const current = await view();
  assert.deepEqual(
    current.todayTasks.map((t) => t.title),
    ["逾期", "今日"],
  );
  assert.equal(current.todayTasks[0].overdue, true);
  assert.equal(current.overall.expectedPct, 0.75);
  const domain = await c.create("domain", { name: "英语", focused: true, order: 0 });
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "读",
    kind: "quantity",
    domainId: domain.id,
    total: 5,
    daily: 3,
    weight: 30,
  });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-01", amount: 4 });
  const rows = (await view()).lines;
  assert.equal(rows[1].stats.todayTarget, 1);
  assert.ok(Math.abs((await view()).overall.pct - 0.415) < 1e-10);
  const done = await c.update(task, { completedDay: 1 });
  assert.equal((await view()).overall.todayDoneCount, 1);
  await c.update(done, { completedDay: null });
  assert.equal((await view()).overall.todayDoneCount, 0);
  const entry = await c.create("sprintEntry", { lineId: side.id, day: "2026-03-02", amount: 8 });
  assert.equal((await view()).lines[1].stats.pct, 1);
  assert.equal(
    (await view("2026-03-03")).todayTasks.some((t) => t.kind === "quantity"),
    false,
  );
  assert.equal((await view("2026-02-28")).todayTasks.length, 0);
  assert.equal((await view("2026-03-29")).todayTasks.length, 0);
  assert.equal((await view("2026-03-01")).lines[1].stats.done, 4);
  const session = {
    id: "time",
    type: "session" as const,
    version: 1,
    deleted: false,
    updatedAt: "",
    data: {
      domainId: domain.id,
      manual: true,
      status: "finished",
      day: "2026-03-02",
      elapsedSeconds: 60,
    },
  };
  const timed = projectSprint(
    [
      sprint,
      side,
      entry,
      session,
      { ...session, id: "cancel", data: { ...session.data, status: "cancelled" } },
    ],
    sprint.id,
    "2026-03-02",
  )!;
  assert.equal(timed.practice.seconds, 60);
  assert.equal(timed.overall.pct, 1);
});

test("parent deletion, invalid moves, shifting recorded dates and shrinking over work are blocked", async () => {
  const { c, sprint, stage, main, node } = await fixture();
  const late = await node("末日", 27, 0);
  await assert.rejects(c.remove(stage), /REFERENCED_BY_LIVE_RECORD/);
  await assert.rejects(c.remove(main), /REFERENCED_BY_LIVE_RECORD/);
  await assert.rejects(c.remove(sprint), /REFERENCED_BY_LIVE_RECORD/);
  await assert.rejects(c.update(sprint, { endDay: "2026-03-21" }), /INVALID_SPRINT_PLAN_DAY/);
  await assert.rejects(c.update(sprint, { startDay: "2026-03-02" }), /SPRINT_START_LOCKED/);
  await assert.rejects(
    c.create("sprintEntry", { lineId: main.id, day: "2026-03-02", amount: 1 }),
    /INVALID_SPRINT_LINE_KIND/,
  );
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "定量",
    kind: "quantity",
    daily: 1,
    total: 3,
    weight: 1,
  });
  await assert.rejects(c.create("sprintStage", { lineId: side.id, title: "错" }), /INVALID_SPRINT_LINE_KIND/);
  const next = await c.create("sprintStage", { lineId: main.id, title: "后续", order: 2 });
  const moved = await c.update(late, { stageId: next.id, order: 1 });
  await c.remove(stage);
  await c.remove(moved);
  await c.remove(next);
  await c.remove(main);
});

test("one active sprint, atomic rollover, early finish, frozen history and reopening", async () => {
  const { sync, c, sprint, view, node } = await fixture();
  const task = await node("复盘", 0, 1);
  await assert.rejects(c.create("sprint", sprint.data), /DUPLICATE_ACTIVE_SPRINT/);
  const next = { ...sprint.data, name: "二期", startDay: "2026-03-03", endDay: "2026-03-23" };
  const end = c.command("sprint", sprint.id, sprint.version, {
    ...sprint.data,
    status: "completed",
    closedDay: "2026-03-02",
    closeBasis: (await view()).reviewBasis,
    result: "完成",
  });
  const create = c.command("sprint", randomUUID(), 0, next);
  const batch = async (second: typeof create) =>
    sync.executeBatch(c.owner, "device", { operationId: randomUUID(), commands: [end, second] });
  await assert.rejects(
    batch({ ...create, data: { ...next, endDay: next.startDay } }),
    /INVALID_SPRINT_DURATION/,
  );
  assert.equal((await view()).sprint.status, "active");
  const result = await batch(create);
  assert.equal(result.outcome, "accepted");
  if (result.outcome !== "accepted") return;
  const closed = result.effects[0].entity;
  const history = await view("2026-03-25");
  assert.equal(history.sprint.dayNo, 2);
  assert.equal(history.overall.pct, 1);
  assert.deepEqual(history.todayTasks, []);
  await assert.rejects(c.update(task, { completedDay: null }), /SPRINT_CLOSED/);
  await assert.rejects(c.remove(task), /SPRINT_CLOSED/);
  await assert.rejects(c.update(closed, { status: "active" }), /DUPLICATE_ACTIVE_SPRINT/);
  await c.remove(result.effects[1].entity);
  const archived = await c.update(closed, { status: "archived" });
  await c.update(archived, { status: "active" });
  assert.equal((await view()).sprint.closedDay, undefined);
});

test("empty sprint deletion is child-first and a concurrent node rolls it all back", async () => {
  const { c, sync, sprint, main, stage, node, view } = await fixture();
  const remove = () =>
    sync.executeBatch(c.owner, "device", {
      operationId: randomUUID(),
      commands: [stage, main, sprint].map((r) => c.command(r.type, r.id, r.version)),
    });
  const added = await node("同期新增", 1);
  await assert.rejects(remove(), /REFERENCED_BY_LIVE_RECORD/);
  assert.equal((await view()).lines[0].stages[0].nodes.length, 1);
  await c.remove(added);
  assert.equal((await remove()).outcome, "accepted");
  assert.equal((await sync.readLive(c.owner, ["sprint", "sprintLine", "sprintStage"])).rows.length, 0);
});

test("period edits fail locally before they strand a planned day, completion or entry", async () => {
  const { c, sprint, main, stage, node } = await fixture();
  const short = { ...sprint.data, endDay: "2026-03-21" };
  const moved = { ...sprint.data, startDay: "2026-03-02" };
  const future = await node("计划", 22);
  const done = await node("已完成", 0, 0);
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "quantity",
    title: "阅读",
    daily: 1,
    total: 3,
    weight: 30,
  });
  const entry = await c.create("sprintEntry", {
    lineId: side.id,
    day: "2026-03-01",
    amount: 1,
  });
  assert.throws(() => validateSprintEdit(sprint, short, [main, stage, future]), /INVALID_SPRINT_PLAN_DAY/);
  assert.throws(() => validateSprintEdit(sprint, moved, [main, stage, done]), /SPRINT_START_LOCKED/);
  assert.throws(() => validateSprintEdit(sprint, moved, [side, entry]), /SPRINT_ENTRY_OUT_OF_RANGE/);
  validateSprintEdit(sprint, short, [main, stage, { ...future, deleted: true }, done, side, entry]);
});

test("decimal progress finishes on the tenth day without an eleventh task", async () => {
  const { c, sprint, view } = await fixture();
  const side = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "quantity",
    title: "练习",
    daily: 0.1,
    total: 1,
    weight: 30,
  });
  for (let i = 1; i <= 10; i++)
    await c.create("sprintEntry", {
      lineId: side.id,
      day: "2026-03-" + String(i).padStart(2, "0"),
      amount: 0.1,
    });
  const day = await view("2026-03-11");
  assert.equal(day.overall.pct, 1);
  assert.equal(day.lines[1].stats.remaining, 0);
  assert.equal(day.todayTasks.length, 0);
});

test("a delayed completion keeps its date through a start edit, retry and undo", async () => {
  const { c, sync, sprint, node, view } = await fixture();
  const phone = client(sync, c.owner, "phone");
  const task = await node("写作", 4);
  const delayed = {
    ...phone.command("sprintNode", task.id, task.version, { completedOn: "2026-03-05", completedDay: 4 }),
    action: "patch" as const,
    occurredAt: "2026-03-05T12:00:00Z",
  };
  await c.update(sprint, { startDay: "2026-03-03" });
  await assert.rejects(
    phone.send({ ...delayed, operationId: randomUUID(), data: { completedDay: 4 } }),
    /SPRINT_DATE_REVIEW_REQUIRED/,
  );
  await assert.rejects(
    phone.send({
      ...delayed,
      operationId: randomUUID(),
      data: { completedOn: "2026-03-02", completedDay: 1 },
    }),
    /SPRINT_ENTRY_OUT_OF_RANGE/,
  );
  const receipt = await phone.send(delayed);
  assert.equal(receipt.outcome, "accepted");
  if (receipt.outcome !== "accepted") return;
  assert.deepEqual(await phone.send(delayed), receipt);
  assert.equal(receipt.entity.data.completedOn, "2026-03-05");
  assert.equal(receipt.entity.data.completedDay, 2);
  assert.deepEqual(
    (await view("2026-03-10")).days.filter((d) => d.completed).map((d) => d.day),
    ["2026-03-05"],
  );
  const { completedOn, ...legacy } = receipt.entity.data;
  const old = await c.send(
    c.command("sprintNode", task.id, receipt.entity.version, { ...legacy, title: "改名" }),
  );
  if (old.outcome !== "accepted") assert.fail("legacy rename failed");
  assert.equal(old.entity.data.completedOn, completedOn);
  const reset = await c.update(old.entity, { completedOn: null, completedDay: null });
  assert.equal((await view("2026-03-10")).overall.pct, 0);
  await c.update(reset, { completedOn: "2026-03-06" });
  assert.equal((await view("2026-03-06")).days[3].completed, 1);
});

test("quantities preserve units in either arrival order, including legacy device writes", async () => {
  const { c, sprint, view } = await fixture();
  const line = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "读",
    kind: "quantity",
    daily: 1,
    total: 100,
    weight: 1,
    unit: "页",
  });
  const data = { lineId: line.id, amount: 20, day: "2026-03-04" };
  const hours = await c.update(line, { unit: "小时" });
  await assert.rejects(c.create("sprintEntry", { ...data, recordedUnit: "页" }), /SPRINT_UNIT_CHANGED/);
  await assert.rejects(c.create("sprintEntry", data), /SPRINT_UNIT_REVIEW_REQUIRED/);
  await c.create("sprintEntry", { ...data, recordedUnit: "小时" });
  await assert.rejects(c.update(hours, { unit: "页" }), /SPRINT_UNIT_LOCKED/);
  await c.update(hours, { total: 200, title: "精读" });
  const result = (await view("2026-03-04")).lines[1];
  assert.equal(result.stats.done, 20);
  assert.equal(result.stats.plannedShortfall, 172);
  assert.equal(result.unit, "小时");
  assert.equal(adjustSprintAmount(adjustSprintAmount(1.1234, 1), -1), 1.1234);
  assert.equal(adjustSprintAmount(0.2, 0.1), 0.3);
});

test("a removed day can be logged anew with an explicitly confirmed new unit", async () => {
  const { c, sprint } = await fixture();
  const line = await c.create("sprintLine", {
    sprintId: sprint.id,
    kind: "quantity",
    title: "练习",
    weight: 1,
    total: 50,
    daily: 1,
    unit: "页",
  });
  const entry = await c.create("sprintEntry", {
    lineId: line.id,
    day: "2026-03-01",
    recordedUnit: "页",
    amount: 5,
  });
  const deleted = await c.remove(entry);
  await c.update(line, { unit: "分钟" });
  await assert.rejects(c.update(deleted, { amount: 9 }), /SPRINT_UNIT_CHANGED/);
  const restored = await c.update<"sprintEntry">(deleted, { amount: 9, recordedUnit: "分钟" });
  assert.equal(restored.data.recordedUnit, "分钟");
  assert.equal(restored.data.amount, 9);
});

test("closing verifies all child versions, missing children and archived edits", async () => {
  const { c, view, sprint, node } = await fixture();
  const task = await node("计划", 1);
  const before = await view();
  const finish = { status: "completed", closedDay: "2026-03-02" };
  await c.update(task, { title: "换标题" });
  await assert.rejects(c.update(sprint, finish), /SPRINT_REVIEW_REQUIRED/);
  await assert.rejects(
    c.update(sprint, { ...finish, closeBasis: before.reviewBasis }),
    /SPRINT_REVIEW_REQUIRED/,
  );
  await assert.rejects(
    c.update(sprint, { ...finish, closeBasis: sprintBasis([]) }),
    /SPRINT_REVIEW_REQUIRED/,
  );
  const closed = await c.update(sprint, { ...finish, closeBasis: (await view()).reviewBasis });
  const archived = await c.update(closed, { status: "archived", result: "以后再读" });
  await assert.rejects(c.update(archived, { goal: "重写目标" }), /SPRINT_CLOSED/);
  await assert.rejects(c.update(archived, { status: "active", name: "新名字" }), /SPRINT_CLOSED/);
  await assert.rejects(c.remove(archived), /SPRINT_CLOSED/);
  const open = await c.update(archived, { status: "active" });
  assert.equal(open.data.closeBasis, undefined);
  assert.equal(open.data.closedDay, undefined);
});

test("historical review does not invent a future day; linked domains are protected", async () => {
  const { c, sprint } = await fixture();
  const current = { ...sprint, data: { ...sprint.data, status: "completed" as const } };
  const prepared = rules.sprint!.prepare!({
    current,
    data: { ...current.data, result: "复盘" },
    occurredAt: "2026-03-05T08:00:00.000Z",
  });
  assert.equal(prepared.closedDay, undefined);
  await assert.rejects(c.update(sprint, { domains: [randomUUID()] }), /MISSING_REFERENCE:domainId/);
  const domain = await c.create("domain", { name: "读书", focused: true, order: 0 });
  await c.update(sprint, { domains: [domain.id] });
  await assert.rejects(c.remove(domain), /REFERENCED_BY_LIVE_RECORD:sprint/);
});

test("a malformed history is isolated from the active projection", async () => {
  const { sprint } = await fixture();
  const broken = { ...sprint, id: "bad", data: { ...sprint.data, endDay: "2026-03-19", status: "archived" } };
  const views = projectSprints([sprint, broken], "2026-03-05");
  assert.equal(views.active.length, 1);
  assert.deepEqual(views.issues, [{ id: "bad", code: "INVALID_SPRINT_DURATION" }]);
});

test("shared Sprint vectors: absolute and legacy completions, leap day, fractions and a short daily plan", async () => {
  const { readFile } = await import("node:fs/promises");
  const fixture = JSON.parse(
    await readFile(new URL("../../../fixtures/sprint-vectors.json", import.meta.url), "utf8"),
  ) as {
    rows: import("../../../packages/contracts/entities.ts").AnyEntity[];
    checks: { day: string; actual: number; expected: number; tasks: string[]; done: number }[];
    basis: string;
  };
  const rows = fixture.rows.map((row) => ({ ...row, version: 1, deleted: false, updatedAt: "" }));
  for (const check of fixture.checks) {
    const plan = projectSprint(rows, "period", check.day)!;
    assert.equal(plan.reviewBasis, fixture.basis);
    assert.ok(Math.abs(plan.overall.pct - check.actual) < 1e-12, check.day);
    assert.ok(Math.abs(plan.overall.expectedPct - check.expected) < 1e-12, check.day);
    assert.deepEqual(
      plan.todayTasks.map((task) => task.nodeId ?? task.lineId),
      check.tasks,
    );
    assert.equal(plan.overall.todayDoneCount, check.done);
    assert.equal(plan.lines.find((l) => l.id === "q2")?.stats.plannedShortfall, 79);
    assert.equal(plan.days[9].completed, check.day < "2024-02-29" ? 0 : 1);
    assert.equal(plan.days[11].completed, 0);
  }
});

test("only explicit pre-date backups can seal without inventing a day", async () => {
  const { c, sprint, main, stage, view } = await fixture();
  const close = { status: "archived", closeBasis: (await view()).reviewBasis };
  await assert.rejects(c.update(sprint, close), /INVALID_SPRINT_CLOSED_DAY/);
  const archived = await c.update(sprint, { ...close, closeBasis: sprintBasis([main, stage], true) });
  const later = await c.update(archived, { result: "补记" });
  assert.equal(later.data.closedDay, undefined);
  assert.equal((await view()).sprint.closedDay, undefined);
  await assert.rejects(c.update(later, { closedDay: "2026-03-02" }), /SPRINT_CLOSED/);
});

test("a near-complete line cannot become a completed period by rounding the weighted sum", async () => {
  const { c, sprint, view } = await fixture();
  const line = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "读书",
    kind: "quantity",
    weight: 70,
    daily: 1,
    total: 1,
  });
  const entry = await c.create("sprintEntry", {
    lineId: line.id,
    day: "2026-03-01",
    amount: 0.9999999999999999,
  });
  const before = await view("2026-03-01");
  assert.equal(before.overall.todayDoneCount, 0);
  assert.ok(before.overall.pct < 1);
  assert.ok(before.days[0].pct < 1);
  assert.equal(before.lines[1].stats.remaining, 1e-16);
  await c.update(entry, { amount: 1 });
  assert.equal((await view()).overall.pct, 1);
});

test("day totals, milestones, history and the curve agree when the sum rounds to the goal", async () => {
  const { c, sprint, view, sync } = await fixture();
  const line = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "阅读",
    kind: "quantity",
    daily: 1,
    total: 1,
    weight: 1,
    milestoneValues: ["0.5", "1"],
    milestoneLabels: ["过半", "完成"],
  });
  await c.create("sprintEntry", { lineId: line.id, day: "2026-03-01", amount: 0.09999999999999998 });
  await c.create("sprintEntry", { lineId: line.id, day: "2026-03-02", amount: 0.9 });
  const draft = await view();
  assert.equal(draft.lines[1].stats.remaining, 2e-17);
  assert.deepEqual(
    draft.lines[1].milestones.map((m) => m.reached),
    [true, false],
  );
  assert.equal(draft.todayTasks[0].remaining, 2e-17);
  assert.equal(draft.overall.todayDoneCount, 0);
  assert.ok(draft.lines[1].stats.todayPct < 1 && draft.overall.todayPct < 1);
  assert.equal(draft.days[1].pct, draft.overall.pct);
  assert.ok(draft.overall.pct < 1);
  await c.update(sprint, { status: "completed", closedDay: "2026-03-02", closeBasis: draft.reviewBasis });
  const { rows } = await sync.readLive(c.owner, [
    "sprint",
    "sprintLine",
    "sprintNode",
    "sprintStage",
    "sprintEntry",
  ]);
  const history = projectSprints(rows, "2026-03-02").history[0];
  assert.equal(history.ratio, draft.overall.pct);
  assert.ok(history.pct < 100);
});

test("a large target never rounds away the final small task", async () => {
  const { c, sprint, view } = await fixture();
  const line = await c.create("sprintLine", {
    sprintId: sprint.id,
    title: "测量",
    kind: "quantity",
    weight: 1,
    total: 1e12,
    daily: 1e12,
  });
  await c.create("sprintEntry", { lineId: line.id, day: "2026-03-01", amount: 999999999999.999 });
  const second = await view();
  assert.equal(second.lines[1].stats.remaining, 0.001);
  assert.equal(second.todayTasks[0].target, 0.001);
  assert.equal(second.todayTasks[0].remaining, 0.001);
  assert.equal(second.lines[1].stats.delta, -0.001);
  assert.equal((await view("2026-03-01")).todayTasks[0].remaining, 0.001);
  await c.create("sprintEntry", { lineId: line.id, day: "2026-03-02", amount: 0.001 });
  assert.equal((await view()).lines[1].stats.remaining, 0);
});
