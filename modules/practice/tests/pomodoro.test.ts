import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  pomodoroBreakWindowMs, pomodoroSummary, type PomodoroSummary, type TimeSession,
} from "../index.ts";

const vectors: {
  name: string;
  now: string;
  timezone?: string;
  sessions: TimeSession[];
  expected: PomodoroSummary;
}[] = JSON.parse(readFileSync(new URL("../../../fixtures/pomodoro-stats-vectors.json", import.meta.url), "utf8"));

for (const vector of vectors) {
  test(`pomodoro summary · ${vector.name}`, () => {
    assert.equal(pomodoroBreakWindowMs, 1_800_000);
    assert.deepEqual(pomodoroSummary(vector.sessions, Date.parse(vector.now), vector.timezone), vector.expected);
  });
}
