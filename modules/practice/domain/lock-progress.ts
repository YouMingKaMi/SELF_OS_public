import {
  intervalsFor,
  unionSeconds,
  pomodoroSeconds,
  type TimeSession,
  type Interval,
} from "./time.ts";
import { pomodoroSummary } from "./pomodoro.ts";

export type AppLockScope = { appID: string; domains: string[] };
export type AppLockProgress = { pomodoros: number; seconds: number };

// The agent supplies Shanghai midnight. Project only today's non-manual
// intervals, not titles or notes, into the scoped counts sent back to macOS.
export function appLockProgress(
  sessions: readonly TimeSession[],
  scopes: readonly AppLockScope[],
  start: number,
  now: number,
) {
  const active = [...new Map(sessions.map((s) => [s.id, s])).values()].filter(
    ({ data }) =>
      !data.manual &&
      ["running", "paused", "finished"].includes(String(data.status)),
  );
  const timed = active
    .map((s) => ({ s, spans: intervalsFor(s, now) }))
    .filter(({ spans }) => spans.some((r) => r.end >= start && r.start < now));
  const completed = new Set(
    pomodoroSummary(
      timed.map((t) => t.s),
      now,
    )
      .records.filter((r) => {
        const end = Date.parse(r.endedAt ?? "");
        return end >= start && end <= now;
      })
      .map((r) => r.id),
  );
  const byScope = new Map<string, AppLockProgress>();
  return Object.fromEntries(
    scopes.map(({ appID, domains }) => {
      const key = JSON.stringify([...domains].sort());
      const cached = byScope.get(key);
      if (cached) return [appID, cached];
      const daily: Interval[] = [],
        tomatoes: Interval[] = [];
      let count = 0;
      for (const { s, spans } of timed) {
        if (domains.length && !domains.includes(String(s.data.domainId)))
          continue;
        if (completed.has(s.id)) {
          // A full session belongs to its finish day, even across midnight.
          tomatoes.push(...spans);
          count++;
        }
        for (const r of spans)
          daily.push({
            start: Math.max(start, r.start),
            end: Math.min(now, r.end),
          });
      }
      const progress = {
        seconds: Math.floor(unionSeconds(daily)),
        // Parallel timers from offline devices must not multiply credit.
        pomodoros: Math.min(
          count,
          Math.floor(unionSeconds(tomatoes) / pomodoroSeconds),
        ),
      };
      byScope.set(key, progress);
      return [appID, progress];
    }),
  ) as Record<string, AppLockProgress>;
}
