import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { purgeOwner } from "../../modules/kernel/server.ts";
import type { SprintProjection } from "../../modules/sprint/index.ts";
import type { CommandBatch } from "../../packages/contracts/command-batch.ts";
import { buildApp, developmentAuth } from "../../services/api/app.ts";
import { compose } from "../../services/api/compose.ts";
import { client } from "../support.ts";

const { pool, sync } = await compose(process.env.DATABASE_URL);
const owner = "sprint-" + randomUUID();
const mac = client(sync, owner, "test-mac");
const phone = client(sync, owner, "test-phone");
const app = buildApp(sync, developmentAuth("synthetic-sprint", owner));
after(async () => {
  await app.close();
  await purgeOwner(pool, owner);
  await pool.end();
});

async function detail(id: string, day = "2024-02-05") {
  const response = await app.inject({
    method: "GET",
    url: "/v1/sprints/" + id + "?day=" + day,
    headers: { authorization: "Bearer synthetic-sprint" },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<SprintProjection>();
}

test("Sprint retains the offline business date and units, and seals only the reviewed database state", async () => {
  const domain = await mac.create("domain", { name: "自测", focused: true, order: 0 });
  const plan = {
    name: "闰月练习",
    goal: "完成第一阶段",
    domains: [domain.id],
    status: "active" as const,
    startDay: "2024-02-01",
    endDay: "2024-02-29",
  };
  const sprint = await mac.create("sprint", plan);
  await assert.rejects(phone.remove(domain), /REFERENCED_BY_LIVE_RECORD:sprint/);
  const main = await mac.create("sprintLine", {
    sprintId: sprint.id,
    title: "课程",
    kind: "main",
    weight: 2,
  });
  const stage = await mac.create("sprintStage", { lineId: main.id, title: "阶段一" });
  const node = await mac.create("sprintNode", { stageId: stage.id, title: "练习", planDay: 1 });
  const line = await mac.create("sprintLine", {
    sprintId: sprint.id,
    title: "阅读",
    kind: "quantity",
    total: 50,
    daily: 2,
    weight: 1,
    unit: "页",
  });
  const check = {
    ...phone.command("sprintNode", node.id, 1, { completedDay: 4, completedOn: "2024-02-05" }),
    action: "patch" as const,
    occurredAt: "2024-02-04T16:00:00.000Z",
  };
  const moved = await mac.update(sprint, { startDay: "2024-02-03" });
  const result = await phone.send(check);
  assert.equal(result.outcome, "accepted");
  assert.equal(result.entity.data.completedOn, "2024-02-05");
  assert.equal(result.entity.data.completedDay, 2);
  assert.deepEqual(await phone.send(check), result);
  assert.equal((await detail(sprint.id, "2024-02-04")).overall.pct, 0);
  const before = await detail(sprint.id);
  assert.equal(before.days[2].completed, 1);
  const attempts = await Promise.allSettled(
    [mac, phone].map((device, i) =>
      device.create("sprintEntry", {
        lineId: line.id,
        day: "2024-02-05",
        amount: 2.125 + i,
        recordedUnit: "页",
      }),
    ),
  );
  const winner = attempts.find((x) => x.status === "fulfilled");
  assert.ok(winner);
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  assert.match(String(attempts.find((x) => x.status === "rejected")?.reason), /DUPLICATE_SPRINT_ENTRY/);
  const next = randomUUID();
  const finish = (closeBasis: string): CommandBatch => ({
    operationId: randomUUID(),
    commands: [
      {
        entityType: "sprint",
        entityId: sprint.id,
        baseVersion: moved.version,
        action: "patch",
        data: { status: "completed", closedDay: "2024-02-05", closeBasis },
        occurredAt: check.occurredAt,
      },
      {
        entityType: "sprint",
        entityId: next,
        baseVersion: 0,
        action: "put",
        data: { ...plan, name: "接续", startDay: "2024-02-05" },
        occurredAt: check.occurredAt,
      },
    ],
  });
  const watermark = (await sync.state(owner)).watermark;
  await assert.rejects(
    sync.executeBatch(owner, "test-mac", finish(before.reviewBasis)),
    /SPRINT_REVIEW_REQUIRED/,
  );
  assert.equal((await sync.state(owner)).watermark, watermark);
  assert.deepEqual(
    (await sync.readLive(owner, ["sprint"])).rows.map((r) => r.id),
    [sprint.id],
  );
  const reviewed = await detail(sprint.id);
  const entry = reviewed.lines.find((l) => l.id === line.id)!.entries[0];
  assert.equal(entry.amount, winner.value.data.amount);
  assert.equal(entry.recordedUnit, "页");
  const batch = finish(reviewed.reviewBasis);
  const receipt = await sync.executeBatch(owner, "test-mac", batch);
  assert.equal(receipt.outcome, "accepted");
  assert.deepEqual(await sync.executeBatch(owner, "test-mac", batch), receipt);
  await assert.rejects(phone.update(winner.value, { amount: 4 }), /SPRINT_CLOSED/);

  // A later practice correction on the shared boundary day is visible in
  // both views. It does not create two sessions or change either score.
  await phone.create("session", {
    domainId: domain.id,
    title: "同期练习",
    day: "2024-02-05",
    manual: true,
    status: "finished",
    elapsedSeconds: 1800,
  });
  const closed = await detail(sprint.id);
  const current = await detail(next);
  assert.equal(closed.sprint.closedDay, "2024-02-05");
  assert.equal(closed.reviewBasis, reviewed.reviewBasis);
  assert.equal(closed.overall.pct, reviewed.overall.pct);
  assert.equal(current.overall.pct, 0);
  assert.equal(closed.practice.seconds, 1800);
  assert.equal(current.practice.seconds, 1800);
  assert.equal((await sync.readLive(owner, ["session"])).rows.length, 1);
});
