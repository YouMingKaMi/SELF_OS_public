import { isPomodoro, pomodoroSeconds, type TimeSession } from "./time.ts";

export const pomodoroBreakWindowMs = 30 * 60_000;
const durationMs = pomodoroSeconds * 1000;

export type PomodoroRecord = {
  id: string;
  day: string;
  startedAt: string | null;
  endedAt: string | null;
  title: string;
  domainId: string | null;
  activityId: string | null;
  chainIndex: number;
  chainLength: number;
};

export type PomodoroLiveState =
  | { state: "idle"; completedInChain: 0; nextPosition: 1 }
  | { state: "resting"; completedInChain: number; nextPosition: number; restEndsAt: number }
  | { state: "running"; sessionId: string; completedInChain: number; chainPosition: number; pendingCompletion: boolean };

export type PomodoroSummary = {
  dailyCounts: Record<string, number>;
  dailyMaxStreak: Record<string, number>;
  totalCompleted: number;
  bestDayCount: number;
  bestDay: string | null;
  maxStreak: number;
  records: PomodoroRecord[];
  live: PomodoroLiveState;
};

const text = (value: unknown) => typeof value === "string" ? value : null;
const isoInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function instant(value: unknown): number | null {
  if (typeof value !== "string" || !isoInstant.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

function fallbackDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function timing(session: TimeSession, now: number) {
  const data = session.data;
  const pomodoro = isPomodoro(session);
  const active = data.status === "running" || data.status === "paused";
  const limit = pomodoro ? durationMs : Infinity;
  let closedMs = 0;
  let firstStart: number | null = null;
  let lastEnd: number | null = null;
  let longPause = false;
  for (const segment of Array.isArray(data.segments) ? data.segments : []) {
    if (closedMs >= limit) break;
    if (typeof segment !== "string") continue;
    const parts = segment.split("/");
    if (parts.length !== 2) continue;
    const start = instant(parts[0]);
    const end = instant(parts[1]);
    if (start === null || end === null || end <= start) continue;
    firstStart ??= start;
    if (lastEnd !== null && start - lastEnd > pomodoroBreakWindowMs) longPause = true;
    lastEnd = Math.min(end, start + limit - closedMs);
    closedMs += lastEnd - start;
  }
  const runningSince = data.status === "running" ? instant(data.runningSince) : null;
  const resumedAt = data.status === "paused" ? now : runningSince;
  if (resumedAt !== null && lastEnd !== null && resumedAt - lastEnd > pomodoroBreakWindowMs) longPause = true;
  const elapsed = data.elapsedSeconds;
  const recorded = typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
  const complete = pomodoro && data.status === "finished" && data.pomodoroPauseLimit !== "expired" && (
    recorded === null ? closedMs >= durationMs : recorded >= pomodoroSeconds
  );
  // Use the existing deadline formula with the same millisecond start as the timeline.
  const pendingCompletion = pomodoro && runningSince !== null &&
    now >= runningSince + Math.round(Math.max(0, pomodoroSeconds - (recorded ?? 0)) * 1000);
  return {
    session, pomodoro, active, complete, longPause, pendingCompletion,
    start: firstStart ?? instant(data.startedAt),
    end: active ? now : lastEnd ?? instant(data.endedAt),
  };
}

export function pomodoroSummary(
  sessions: readonly TimeSession[],
  now: number,
  timezone = "Asia/Shanghai",
): PomodoroSummary {
  const formatter = new Intl.DateTimeFormat("en", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const businessDay = (at: number) => {
    const parts = formatter.formatToParts(at);
    const value = (type: "year" | "month" | "day") => parts.find((part) => part.type === type)!.value;
    return `${value("year").padStart(4, "0")}-${value("month")}-${value("day")}`;
  };
  const history: {
    session: TimeSession; day: string; start: number | null; end: number | null;
    chain: number | null; chainIndex: number;
  }[] = [];
  const chainLengths: number[] = [];
  const ordered = sessions
    .filter(({ data }) => !data.manual && data.status !== "cancelled")
    .map((session) => timing(session, now))
    .sort((a, b) => (a.start ?? -Infinity) - (b.start ?? -Infinity));

  let previousEnd: number | null = null;
  let previousChain: number | null = null;
  let furthestEnd = -Infinity;
  let hasActive = false;
  let running: Extract<PomodoroLiveState, { state: "running" }> | undefined;
  for (const entry of ordered) {
    const { session, start, end, longPause, active, complete, pomodoro, pendingCompletion } = entry;
    const timed = start !== null && end !== null && start <= end;
    const follows = timed && previousEnd !== null && start >= furthestEnd &&
      start - previousEnd <= pomodoroBreakWindowMs && !longPause;
    let chain: number | null = follows ? previousChain : null;
    if (active) {
      hasActive = true;
      if (pomodoro) {
        const completedInChain = chain === null ? 0 : chainLengths[chain];
        running = {
          state: "running", sessionId: session.id, completedInChain, chainPosition: completedInChain + 1,
          pendingCompletion,
        };
      }
    }
    if (complete) {
      const day = end === null ? fallbackDay(session.data.day) : businessDay(end);
      if (day !== null) {
        if (timed) {
          if (chain === null) chain = chainLengths.push(0) - 1;
          chainLengths[chain]++;
        }
        history.push({
          session, day, start, end, chain,
          chainIndex: chain === null ? 1 : chainLengths[chain],
        });
      }
    }
    if (timed) {
      // An earlier offline session can still overlap after a shorter one has ended.
      furthestEnd = Math.max(furthestEnd, end);
      previousEnd = end;
      previousChain = complete ? chain : null;
    }
  }

  const dailyCounts: Record<string, number> = {};
  const dailyMaxStreak: Record<string, number> = {};
  let bestDayCount = 0;
  let bestDay: string | null = null;
  let maxStreak = 0;
  const records = history.sort((a, b) =>
    a.day === b.day
      ? (b.end ?? -Infinity) - (a.end ?? -Infinity)
      : a.day < b.day ? 1 : -1
  ).map(({ session, day, start, end, chain, chainIndex }) => {
    const count = (dailyCounts[day] ?? 0) + 1;
    dailyCounts[day] = count;
    dailyMaxStreak[day] = Math.max(dailyMaxStreak[day] ?? 0, chainIndex);
    maxStreak = Math.max(maxStreak, chainIndex);
    if (count > bestDayCount) {
      bestDayCount = count;
      bestDay = day;
    }
    const { title, domainId, activityId } = session.data;
    return {
      id: session.id, day, title: text(title) ?? "",
      startedAt: start === null ? null : new Date(start).toISOString(),
      endedAt: end === null ? null : new Date(end).toISOString(),
      domainId: text(domainId), activityId: text(activityId),
      chainIndex, chainLength: chain === null ? 1 : chainLengths[chain],
    };
  });

  let live: PomodoroLiveState = running ?? { state: "idle", completedInChain: 0, nextPosition: 1 };
  if (!hasActive && previousChain !== null && previousEnd !== null &&
      now >= previousEnd && now - previousEnd <= pomodoroBreakWindowMs) {
    const completedInChain = chainLengths[previousChain];
    live = { state: "resting", completedInChain, nextPosition: completedInChain + 1,
      restEndsAt: previousEnd + pomodoroBreakWindowMs };
  }
  return { dailyCounts, dailyMaxStreak, totalCompleted: records.length, bestDayCount, bestDay, maxStreak, records, live };
}
