import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp, developmentAuth } from "../../../services/api/app.ts";
import { composeRules } from "../../../services/api/compose.ts";
import { client } from "../../../tests/support.ts";
import { MemoryStore, SyncService } from "../../kernel/server.ts";
import { projectSprint, projectSprints } from "../index.ts";

function setup() {
  const sync = new SyncService(new MemoryStore(), composeRules());
  return { sync, c: client(sync, "sprint-owner") };
}

test("Sprint projection derives route progress from nodes and daily quantities", async () => {
  const { c, sync } = setup();
  const sprint = await c.create("sprint", {
    name: "春季学习", goal: "完成两条线", startDay: "2026-03-01", endDay: "2026-03-21",
    status: "active", domains: ["编程", "英语"],
  });
  const domain = await c.create("domain", { name: "编程", focused: true, order: 0 });
  const main = await c.create("sprintLine", {
    sprintId: sprint.id, kind: "main", title: "主线", domainId: domain.id, total: 2, weight: 50,
  });
  const stage = await c.create("sprintStage", { lineId: main.id, title: "第一阶段", order: 0 });
  const first = await c.create("sprintNode", { stageId: stage.id, title: "节点一", planDay: 0, completedDay: 0, order: 0 });
  await c.create("sprintNode", { stageId: stage.id, title: "节点二", planDay: 2, order: 1 });
  const side = await c.create("sprintLine", {
    sprintId: sprint.id, kind: "quantity", title: "读书", unit: "页", total: 14, daily: 2, weight: 50,
  });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-01", amount: 3 });
  await c.create("sprintEntry", { lineId: side.id, day: "2026-03-02", amount: 1 });
  const rows = (await sync.readLive("sprint-owner", ["sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry", "domain"])).rows;
  const projection = projectSprint(rows, sprint.id, "2026-03-02")!;
  assert.equal(projection.sprint.dayNo, 2);
  const lines = projection.lines as any[];
  assert.deepEqual(lines.map((line) => line.stats.done), [1, 4]);
  assert.equal(lines[0].domain, "编程");
  assert.equal((lines[0].stats as any).expected, 1);
  assert.equal((lines[1].stats as any).todayDone, 1);
  assert.equal((projection.todayTasks as any[]).length, 2);
  assert.equal((projection.overall as any).pct, ((1 / 2) * 50 + (4 / 14) * 50) / 100);
  assert.equal((await projectSprints(rows, "2026-03-02")).active.length, 1);
  assert.equal(first.data.completedDay, 0);
});

test("Sprint rules reject duplicate main lines and duplicate day entries", async () => {
  const { c } = setup();
  const sprint = await c.create("sprint", {
    name: "测试", goal: "目标", startDay: "2026-03-01", endDay: "2026-03-21", status: "active",
  });
  await c.create("sprintLine", { sprintId: sprint.id, kind: "main", title: "主线", total: 1, weight: 1 });
  await assert.rejects(
    c.create("sprintLine", { sprintId: sprint.id, kind: "main", title: "重复", total: 1, weight: 1 }),
    /DUPLICATE_SPRINT_MAIN_LINE/,
  );
  const side = await c.create("sprintLine", {
    sprintId: sprint.id, kind: "quantity", title: "副线", unit: "页", total: 7, daily: 1, weight: 1,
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
    name: "接口测试", goal: "目标", startDay: "2026-03-01", endDay: "2026-03-21", status: "active",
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

