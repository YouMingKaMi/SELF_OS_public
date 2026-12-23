import type { Task, Schedule } from "./data/tasks.ts";
import {
  overdueDays,
  overlaps,
  validDay,
} from "../../../modules/tasks/index.ts";
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export function localDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function deadlineCountdown(
  task: Pick<Task, "status" | "schedule">,
  now = Date.now(),
): string | null {
  if (task.status !== "pending" || task.schedule.kind !== "deadline") {
    return null;
  }
  const dueDate = task.schedule.date;
  if (!validDay(dueDate)) return null;
  const today = new Date(now + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
  if (dueDate < today) return null;
  if (dueDate > today) {
    const days = Math.round(
      (Date.parse(dueDate + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) /
        DAY_MS,
    );
    return days > 0 ? `还剩 ${days} 天` : null;
  }
  const nextMidnight = Date.parse(today + "T00:00:00+08:00") + DAY_MS;
  const hours = Math.floor((nextMidnight - now) / HOUR_MS);
  return hours >= 1 ? `还剩 ${hours} 小时` : "不足 1 小时";
}
export function hasTodayDeadline(
  tasks: ReadonlyArray<Pick<Task, "status" | "schedule">>,
  todayDay: string,
): boolean {
  return tasks.some(
    (t) =>
      t.status === "pending" &&
      t.schedule.kind === "deadline" &&
      t.schedule.date === todayDay,
  );
}
export function sameSchedule(a?: Schedule, b?: Schedule) {
  return (
    JSON.stringify(a ?? { kind: "unscheduled" }) ===
    JSON.stringify(b ?? { kind: "unscheduled" })
  );
}
export function scheduleLabel(s: Schedule = { kind: "unscheduled" }) {
  switch (s.kind) {
    case "unscheduled":
      return "未定日期";
    case "recent":
      return "近期完成";
    case "day":
      return s.date;
    case "deadline":
      return "截止 " + s.date;
    case "range":
      return s.start + " — " + s.end;
  }
}
export function completionDay(task: Task) {
  return task.completedAt ? localDay(new Date(task.completedAt)) : null;
}
export function inPeriod(task: Task, month: string, day: string) {
  if (!month && !day) return true;
  const completed = task.status === "completed" ? completionDay(task) : null;
  if (completed) return day ? completed === day : completed.startsWith(month);
  const s = task.schedule ?? { kind: "unscheduled" };
  if (s.kind === "unscheduled" || s.kind === "recent") return false;
  const start = day || month + "-01";
  const end =
    day ||
    month +
      "-" +
      new Date(
        Number(month.slice(0, 4)),
        Number(month.slice(5, 7)),
        0,
      ).getDate();
  return validDay(start) && validDay(end) && overlaps(s, start, end);
}
export function groupTasks(tasks: Task[], today = localDay()) {
  const groups = new Map<
    string,
    { label: string; tasks: Task[]; sort: string }
  >();
  for (const task of tasks) {
    const completed = task.status === "completed" ? completionDay(task) : null;
    const s = task.schedule;
    const overdue = task.status === "pending" && overdueDays(s, today) > 0;
    const todayGroup = task.status === "pending" && inPeriod(task, "", today);
    const label = completed
      ? "完成于 " + completed
      : overdue
        ? "已逾期"
        : todayGroup
          ? "今天"
          : scheduleLabel(s);
    const sort = completed
      ? "0-" + String(99_999_999 - Number(completed.replaceAll("-", "")))
      : overdue
        ? "1"
        : todayGroup
          ? "2"
          : s.kind === "unscheduled"
            ? "6"
            : s.kind === "recent"
              ? "4"
              : (s.kind === "range" ? s.start : "date" in s ? s.date : "") <=
                  today
                ? "3" + label
                : "5" + label;
    const group = groups.get(label) ?? { label, tasks: [], sort };
    group.tasks.push(task);
    groups.set(label, group);
  }
  return [...groups.values()].sort((a, b) => a.sort.localeCompare(b.sort));
}
