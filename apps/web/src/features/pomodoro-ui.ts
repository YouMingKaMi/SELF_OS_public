import { useEffect, useMemo, useState } from "react";
import {
  isPomodoro,
  pomodoroSummary,
  type PomodoroRecord,
  type PomodoroSummary,
} from "../../../../modules/practice/index.ts";
import type { AnyEntity as Entity } from "../data/entities.ts";

export type ScopedPomodoroStats = {
  dailyCounts: Record<string, number>;
  dailyMaxStreak: Record<string, number>;
  totalCompleted: number;
  bestDayCount: number;
  bestDay: string | null;
  maxStreak: number;
  records: PomodoroRecord[];
};

/**
 * Project a global PomodoroSummary onto a single domain (and optional sub-domain)
 * without re-running chain calculation on filtered sessions.
 */
export function projectPomodoroScope(
  global: PomodoroSummary,
  scope: { domainId: string; activityId?: string },
): ScopedPomodoroStats {
  const records = global.records.filter(
    (rec) =>
      rec.domainId === scope.domainId &&
      (!scope.activityId || rec.activityId === scope.activityId),
  );
  const dailyCounts: Record<string, number> = {};
  let bestDayCount = 0;
  let bestDay: string | null = null;
  for (const rec of records) {
    const count = (dailyCounts[rec.day] ?? 0) + 1;
    dailyCounts[rec.day] = count;
    if (count > bestDayCount) {
      bestDayCount = count;
      bestDay = rec.day;
    }
  }
  return {
    dailyCounts,
    dailyMaxStreak: {},
    totalCompleted: records.length,
    bestDayCount,
    bestDay,
    maxStreak: 0,
    records,
  };
}

const shanghaiClock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatShanghaiTime(iso: string | null): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  return Number.isFinite(at) ? shanghaiClock.format(at) : "";
}

function shiftDay(day: string, by: number): string {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

/** Sunday-top calendar grid of `weeks` columns ending on the week containing `todayIso`. */
export function buildPomodoroHeatGrid(todayIso: string, weeks: number): string[] {
  const weekday = new Date(todayIso + "T12:00:00Z").getUTCDay();
  const start = shiftDay(todayIso, -((weeks - 1) * 7 + weekday));
  return Array.from({ length: weeks * 7 }, (_, i) => shiftDay(start, i));
}

export function pomodoroHeatLevel(count: number, peak: number): number {
  return count <= 0 ? 0 : Math.min(4, 1 + Math.floor((count / Math.max(1, peak)) * 3.999));
}

export function formatPomodoroSpan(count: number): string {
  if (count <= 0) return "—";
  const mins = count * 25;
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

/**
 * Live Pomodoro summary with exact resting-window expiry, foreground refresh,
 * and gentle 15s tick only while a Pomodoro session is actively running or paused.
 */
export function usePomodoroSummary(
  allSessions: readonly Entity[],
  running?: Entity,
): PomodoroSummary {
  const [tick, setTick] = useState(0);
  const summary = useMemo(
    () => pomodoroSummary(allSessions, Date.now()),
    [allSessions, tick],
  );

  const restEndsAt =
    summary.live.state === "resting" ? summary.live.restEndsAt : null;
  useEffect(() => {
    if (restEndsAt === null) return;
    const delay = Math.max(250, restEndsAt - Date.now() + 250);
    const id = window.setTimeout(() => setTick((n) => n + 1), delay);
    return () => window.clearTimeout(id);
  }, [restEndsAt]);

  const runningPomodoro = Boolean(running && isPomodoro(running));
  useEffect(() => {
    if (!runningPomodoro) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(id);
  }, [runningPomodoro]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return summary;
}
