import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deadlineCountdown,
  hasTodayDeadline,
  inPeriod,
  groupTasks,
  localDay,
} from "../../apps/web/src/scheduling.ts";
import type { Task } from "../../apps/web/src/data/tasks.ts";
const task: Task = {
  id: "x",
  title: "x",
  status: "pending",
  version: 1,
  note: "",
  scheduleTime: "",
  listId: "",
  prerequisiteIds: [],
  schedule: { kind: "range", start: "2026-11-28", end: "2026-12-03" },
};
test("month/day filters intersect intervals and exclude undated from calendar searches", () => {
  assert.equal(inPeriod(task, "2026-12", ""), true);
  assert.equal(inPeriod(task, "2026-12", "2026-12-04"), false);
  assert.equal(
    inPeriod({ ...task, schedule: { kind: "recent" } }, "2026-12", ""),
    false,
  );
  assert.equal(
    inPeriod(
      { ...task, schedule: { kind: "unscheduled" } },
      "2026-12",
      "2026-12-01",
    ),
    false,
  );
});
test("completed tasks use completion day even after plan changes", () => {
  const done = {
    ...task,
    status: "completed" as const,
    completedAt: "2026-11-02T04:00:00Z",
    schedule: { kind: "day" as const, date: "2026-12-05" },
  };
  assert.equal(inPeriod(done, "2026-11", ""), true);
  assert.equal(inPeriod(done, "2026-12", ""), false);
  assert.match(groupTasks([done])[0].label, /2026-11-02/);
});

test("completion date uses business timezone across midnight", () => {
  assert.equal(localDay(new Date("2026-11-01T20:00:00Z")), "2026-11-02");
});

test("deadlineCountdown shows remaining days for future dates and remaining hours on the due day", () => {
  const due = (date: string, status: Task["status"] = "pending") => ({
    status,
    schedule: { kind: "deadline" as const, date },
  });
  const dec15Evening = Date.parse("2026-12-15T19:27:00+08:00");
  assert.equal(deadlineCountdown(due("2026-12-16"), dec15Evening), "还剩 1 天");
  assert.equal(deadlineCountdown(due("2026-12-20"), dec15Evening), "还剩 5 天");
  assert.equal(
    deadlineCountdown(due("2027-01-02"), Date.parse("2026-12-31T10:00:00+08:00")),
    "还剩 2 天",
  );
  assert.equal(
    deadlineCountdown(due("2028-03-01"), Date.parse("2028-02-28T10:00:00+08:00")),
    "还剩 2 天",
  );
  // Same day (Shanghai UTC+8, regardless of host timezone)
  assert.equal(
    deadlineCountdown(due("2026-12-15"), Date.parse("2026-12-15T00:00:00+08:00")),
    "还剩 24 小时",
  );
  assert.equal(
    deadlineCountdown(due("2026-12-15"), Date.parse("2026-12-15T00:00:01+08:00")),
    "还剩 23 小时",
  );
  assert.equal(deadlineCountdown(due("2026-12-15"), dec15Evening), "还剩 4 小时");
  assert.equal(
    deadlineCountdown(due("2026-12-15"), Date.parse("2026-12-15T22:59:59+08:00")),
    "还剩 1 小时",
  );
  assert.equal(
    deadlineCountdown(due("2026-12-15"), Date.parse("2026-12-15T23:00:01+08:00")),
    "不足 1 小时",
  );
  assert.equal(
    deadlineCountdown(due("2026-12-15"), Date.parse("2026-12-15T23:59:59+08:00")),
    "不足 1 小时",
  );
  // Overdue, completed, discarded, non-deadline, invalid date return null
  assert.equal(deadlineCountdown(due("2026-12-14"), dec15Evening), null);
  assert.equal(deadlineCountdown(due("2026-12-15", "completed"), dec15Evening), null);
  assert.equal(deadlineCountdown(due("2026-12-20", "discarded"), dec15Evening), null);
  assert.equal(
    deadlineCountdown({ status: "pending", schedule: { kind: "day", date: "2026-12-20" } }, dec15Evening),
    null,
  );
  assert.equal(deadlineCountdown(due("2026-02-30"), dec15Evening), null);
  assert.equal(hasTodayDeadline([due("2026-12-15")], "2026-12-15"), true);
  assert.equal(hasTodayDeadline([due("2026-12-15", "completed"), due("2026-12-16")], "2026-12-15"), false);
});
