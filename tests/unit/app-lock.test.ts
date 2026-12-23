import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { appLockProgress } from "../../modules/practice/index.ts";

const day = Date.parse("2026-12-16T16:00:00Z");
const iso = (seconds: number) => new Date(day + seconds * 1000).toISOString();
function session(
  id: string,
  from: number,
  to: number,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    data: {
      domainId: "a",
      timerMode: "pomodoro",
      status: "finished",
      elapsedSeconds: to - from,
      segments: [iso(from) + "/" + iso(to)],
      ...extra,
    },
  };
}
const both = [
  { appID: "app.one", domains: ["a"] },
  { appID: "app.two", domains: [] },
];
test("App lock counts actual study across domains once, excludes manual, aborted and parallel credit", () => {
  const full = session("done", 0, 1500);
  const rows = [
    full,
    full,
    session("parallel", 0, 1500),
    session("paused", 1500, 1800, { status: "paused" }),
    session("partial", 1800, 2000),
    session("manual", 2000, 3500, { manual: true }),
    session("cancel", 3500, 5000, { status: "cancelled" }),
    session("other", 5000, 6500, { domainId: "b" }),
    session("direct", 6400, 8000, { timerMode: "direct", domainId: "b" }),
  ];
  assert.deepEqual(appLockProgress(rows, both, day, day + 10000000), {
    "app.one": { seconds: 2000, pomodoros: 1 },
    "app.two": { seconds: 5000, pomodoros: 2 },
  });
});
test("App lock splits elapsed time and counts a full Pomodoro on its finish day only", () => {
  const rows = [
    session("night", -900, 600),
    session("yesterday", -3600, -2100),
    session("ongoing", 650, 750, {
      status: "running",
      runningSince: iso(1000),
    }),
  ];
  assert.deepEqual(appLockProgress(rows, both, day, day + 1050000)["app.one"], {
    seconds: 750,
    pomodoros: 1,
  });
  assert.deepEqual(
    appLockProgress([session("midnight", -1500, 0)], both, day, day)["app.one"],
    { seconds: 0, pomodoros: 1 },
  );
});
test("App lock computes 8 full sessions and 5 hours across direct and countdown modes", () => {
  const rows = Array.from({ length: 8 }, (_, i) =>
    session(String(i), i * 1500, (i + 1) * 1500),
  );
  rows.push(session("direct", 12000, 18000, { timerMode: "direct" }));
  assert.deepEqual(
    appLockProgress(rows, both, day, day + 18000000)["app.one"],
    { seconds: 18000, pomodoros: 8 },
  );
});
test(
  "Mac lock rules, offline recovery, persisted wait and delayed changes are isolated",
  { skip: process.platform !== "darwin" },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "selfos-lock-test-"));
    try {
      const exe = join(dir, "verify");
      execFileSync("swiftc", [
        "-parse-as-library",
        "-framework",
        "AppKit",
        "apps/macos/AppLockCore.swift",
        "apps/macos/AppLockReviewer.swift",
        "apps/macos/AppLockShield.swift",
        "tests/unit/AppLockVerify.swift",
        "-o",
        exe,
      ]);
      assert.match(
        execFileSync(exe, [dir], { encoding: "utf8" }),
        /APP_LOCK_OK/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
