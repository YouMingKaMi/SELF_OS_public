import assert from "node:assert/strict";
import test from "node:test";
import { pendingSummary } from "../../apps/web/src/features/pending-summary.ts";

test("a session field patch uses the server title and compares the two versions", () => {
  const summary = pendingSummary({
    entityId: "session-fixture", operationId: "operation-fixture", entityType: "session",
    sequence: 1, baseVersion: 2, state: "conflict", action: "patch", occurredAt: "2026-12-14T13:05:42Z",
    data: { status: "cancelled", endedAt: "2026-12-14T13:05:42.332Z" },
    server: {
      id: "session-fixture", type: "session", version: 4, deleted: false, updatedAt: "2026-12-14T08:37:54.220Z",
      data: { title: "单片机", status: "finished", elapsedSeconds: 1500, endedAt: "2026-12-14T08:37:53.399Z" },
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
