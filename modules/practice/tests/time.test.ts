import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { intervalsFor, pomodoroDeadline, pomodoroPauseDeadline, pomodoroSummary, sessionElapsedSeconds, timeSummary } from "../index.ts";
const session = (
  id: string,
  segments: string[],
  extra: Record<string, unknown> = {},
) => ({ id, data: { status: "finished", segments, ...extra } });
test("cross-midnight splits at business midnight and excludes cancelled time", () => {
  const s = timeSummary(
    [
      session("a", ["2026-11-06T15:50:00Z/2026-11-06T16:10:00Z"]),
      session("b", [], {
        status: "cancelled",
        day: "2026-11-07",
        elapsedSeconds: 100,
      }),
    ],
    0,
  );
  assert.deepEqual(s.daily, { "2026-11-06": 600, "2026-11-07": 600 });
});
test("total merges overlaps, manual durations remain separately reported", () => {
  const s = timeSummary(
    [
      session("a", ["2026-11-07T00:00:00Z/2026-11-07T01:00:00Z"]),
      session("b", ["2026-11-07T00:30:00Z/2026-11-07T01:30:00Z"]),
      session("c", [], {
        manual: true,
        day: "2026-11-07",
        elapsedSeconds: 600,
      }),
    ],
    0,
  );
  assert.equal(s.totalSeconds, 6000);
  assert.equal(s.overlapSeconds, 1800);
  assert.equal(s.manualSeconds, 600);
});
test("running session uses elapsed instants even while page was hidden", () => {
  assert.equal(
    timeSummary(
      [
        session("a", [], {
          status: "running",
          runningSince: "2026-11-07T00:00:00Z",
        }),
      ],
      Date.parse("2026-11-07T02:00:00Z"),
    ).totalSeconds,
    7200,
  );
});
test("DST day is a calendar day rather than fixed 24 hours", () => {
  const s = timeSummary(
    [session("a", ["2026-03-08T05:00:00Z/2026-03-09T04:00:00Z"])],
    0,
    "America/New_York",
  );
  assert.deepEqual(s.daily, { "2026-03-08": 23 * 3600 });
});

test("pomodoro deadline caps both totals and timeline and excludes paused gaps", () => {
  const runningSince = "2026-11-06T15:58:00.500Z";
  const start = Date.parse(runningSince);
  const deadline = start + 20 * 60_000;
  const now = deadline + 2 * 3600_000;
  const timer = session("p", ["2026-11-06T15:05:00Z/2026-11-06T15:10:00Z"], {
    status: "running", timerMode: "pomodoro", elapsedSeconds: 300, runningSince,
  });
  assert.equal(pomodoroDeadline(timer), deadline);
  assert.equal(sessionElapsedSeconds(timer, start + 90000), 390);
  assert.equal(sessionElapsedSeconds(timer, now), 1500);
  assert.equal(intervalsFor(timer, now).at(-1)?.end, deadline);
  assert.deepEqual(timeSummary([timer], now).daily, {
    "2026-11-06": 419.5, "2026-11-07": 1080.5,
  });
  const paused = { ...timer, data: { ...timer.data, status: "paused" } };
  assert.equal(pomodoroDeadline(paused), undefined);
  assert.equal(sessionElapsedSeconds(paused, now), 300);
});

const pauseVectors: {
  name: string;
  data: Record<string, unknown>;
  deadline?: string;
  timeSeconds: number;
}[] = JSON.parse(readFileSync(new URL("../../../fixtures/pomodoro-pause-vectors.json", import.meta.url), "utf8"));
for (const vector of pauseVectors) {
  test(vector.name, () => {
    const session = { id: "pomodoro", data: vector.data };
    const now = Date.parse("2026-12-05T13:00:00Z");
    assert.equal(pomodoroPauseDeadline(session), vector.deadline && Date.parse(vector.deadline));
    assert.equal(timeSummary([session], now).totalSeconds, vector.timeSeconds);
    assert.equal(pomodoroSummary([session], now).totalCompleted, 0);
  });
}
