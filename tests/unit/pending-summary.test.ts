import assert from "node:assert/strict";
import test from "node:test";
import { pendingSummary } from "../../apps/web/src/features/pending-summary.ts";

test("a session field patch uses the server title and compares the two versions", () => {
  const summary = pendingSummary({
    entityId: "session-fixture",
    operationId: "operation-fixture",
    entityType: "session",
    sequence: 1,
    baseVersion: 2,
    state: "conflict",
    action: "patch",
    occurredAt: "2026-12-14T13:05:42Z",
    data: { status: "cancelled", endedAt: "2026-12-14T13:05:42.332Z" },
    server: {
      id: "session-fixture",
      type: "session",
      version: 4,
      deleted: false,
      updatedAt: "2026-12-14T08:37:54.220Z",
      data: {
        title: "单片机",
        status: "finished",
        elapsedSeconds: 1500,
        endedAt: "2026-12-14T08:37:53.399Z",
      },
    },
  });
  assert.equal(summary.title, "计时记录 · 单片机");
  assert.match(summary.metadata, /^修改 · \d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(summary.local[0], "状态：已取消");
  assert.match(summary.local[1], /^结束时间：\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.match(summary.server?.metadata ?? "", /^v4 · \d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(summary.server?.lines[0], "状态：已完成");
  assert.equal(summary.server?.lines[2], "时长：25 分钟");
});

test("Sprint conflicts compare day totals in the original unit and omit internal close metadata", () => {
  const pending = {
    entityId: "sprint-fixture",
    operationId: "operation-fixture",
    entityType: "sprintEntry",
    sequence: 1,
    baseVersion: 1,
    state: "conflict",
    action: "patch",
    occurredAt: "2024-02-05T13:05:42Z",
  } as const;
  const summary = pendingSummary(
    {
      ...pending,
      data: { amount: 3.125 },
      server: {
        id: pending.entityId,
        type: "sprintEntry",
        version: 2,
        deleted: false,
        updatedAt: pending.occurredAt,
        data: { day: "2024-02-05", amount: 4, recordedUnit: "页", lineId: "q" },
      },
    },
    { day: "2024-02-05", amount: 3.125, recordedUnit: "页", lineId: "q" },
  );
  assert.deepEqual(summary.local, ["日期：2024-02-05", "当日数量：3.125", "记录单位：页"]);
  assert.deepEqual(summary.server?.lines, ["日期：2024-02-05", "当日数量：4", "记录单位：页"]);

  const draft = "保留这一段".repeat(60) + "结尾";
  const review = pendingSummary({
    ...pending,
    entityType: "sprint",
    data: { status: "completed", closeBasis: "v1|abc@123", closedDay: "2024-02-05", result: draft },
  });
  assert.deepEqual(review.local, ["状态：已完成", "实际结束日：2024-02-05", "复盘：" + draft]);
  assert.doesNotMatch(JSON.stringify(review), /closeBasis|abc@123/);
});
