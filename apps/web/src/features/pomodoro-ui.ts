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

/** Month labels aligned to the week column where each month begins (skipping colliding leading ticks). */
export function buildHeatMonthTicks(
  cells: readonly string[],
  todayIso: string,
): { week: number; label: string }[] {
  const weeks = Math.floor(cells.length / 7);
  const raw: { week: number; label: string }[] = [];
  for (let w = 0; w < weeks; w++) {
    const slice = cells.slice(w * 7, w * 7 + 7);
    const firstOfMonth = slice.find((d) => d.endsWith("-01") && d <= todayIso);
    if (firstOfMonth) {
      raw.push({ week: w, label: `${Number(firstOfMonth.slice(5, 7))}月` });
    } else if (w === 0 && slice[0] && slice[0] <= todayIso) {
      raw.push({ week: 0, label: `${Number(slice[0].slice(5, 7))}月` });
    }
  }
  if (raw.length >= 2 && raw[0]!.week === 0 && raw[1]!.week < 3) {
    raw.shift();
  }
  return raw;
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

export type PracticeOverviewMode = "all" | "time" | "pomodoro";

export function normalizePracticeOverviewMode(value: unknown): PracticeOverviewMode {
  return value === "time" || value === "pomodoro" ? value : "all";
}

export function formatPadCount(count: number): string {
  const safe = Math.max(0, Math.floor(count));
  return safe < 10 ? `0${safe}` : String(safe);
}

/**
 * Computes brightness levels (0..4) for 5 fixed micro-slots.
 * Each full lap of 5 slots upgrades the brightness tier so larger counts
 * (e.g., 10 vs 20 vs 30 vs 40 in a month) visibly glow brighter within 5 slots.
 */
export function pomodoroDotLevels(
  count: number,
  step: number,
  baseTier: 1 | 2 = 1,
): number[] {
  if (count <= 0) return [0, 0, 0, 0, 0];
  const slots = 5;
  const maxTiers = 4 - baseTier + 1;
  const units = Math.min(slots * maxTiers, Math.ceil(count / Math.max(1, step)));
  const fullLaps = Math.floor(units / slots);
  const rem = units % slots;
  return Array.from({ length: slots }, (_, i) => {
    const passes = fullLaps + (i < rem ? 1 : 0);
    return passes === 0 ? 0 : Math.min(4, baseTier + passes - 1);
  });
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
