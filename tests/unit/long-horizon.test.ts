import assert from "node:assert/strict";
import test from "node:test";
import { expandCalendarEvents } from "../../modules/calendar/index.ts";
import { add, monthlyUsage, round } from "../../modules/finance/index.ts";
import { timeSummary } from "../../modules/practice/index.ts";
import { treasury } from "../../modules/treasury/index.ts";

for (const [year, count] of [[2026, 365], [2027, 366]] as const) {
  const date = (i: number) => new Date(Date.UTC(year, 11, 15 + i)).toISOString().slice(0, 10);
  const days = Array.from({ length: count }, (_, i) => date(i));
  const last = date(count - 1);

  test(`${count} business days: daily calendar slices and Pomodoros across midnight`, () => {
    const events = expandCalendarEvents([{ id: "daily", data: {
      title: "Night", startDay: days[0], endDay: days[1], startTime: "23:50", endTime: "00:15",
      repeat: "daily", repeatUntil: last,
    } }], days[0], date(count));
    assert.equal(events.length, count * 2);
    assert.deepEqual(events.filter((e) => e.startDay === e.day).map((e) => e.day), days);
    const report = timeSummary(days.map((day) => ({ id: day, data: {
      day, timerMode: "pomodoro", status: "running", runningSince: day + "T15:50:00Z",
    } })), Date.parse(date(count + 1)));
    assert.equal(report.totalSeconds, 1500 * count);
    assert.equal(report.daily[days[0]], 600);
    assert.equal(report.daily[date(count)], 900);
    for (const day of days.slice(1)) assert.equal(report.daily[day], 1500, day);
  });

  test(`${count} business days: fixed-term accrual and out-of-order treasury movements conserve cents`, () => {
    const expense = { data: { day: days[0], mode: "fixed", startDay: days[0], endDay: last,
      amountMinor: "50123", recoveryMinor: "122" } };
    let full = { n: 0n, d: 1n };
    for (const month of new Set(days.map((day) => day.slice(0, 7)))) {
      const result = monthlyUsage([expense], days.filter((day) => day.startsWith(month)), last);
      for (const { value } of result.days) assert.equal(value.n * BigInt(count), 50001n * value.d);
      full = add(full, result.total);
    }
    assert.equal(round(full), 50001n);
    const entries = days.map((day, i) => ({ id: day, updatedAt: day + "T16:00:00Z", data: {
      walletId: "cash", mode: i === 0 ? "set" : "delta", at: day + "T15:59:59Z", quantity: i === 0 ? "100.01" : "0.01",
    } }));
    const balances = treasury({
      wallets: [{ id: "cash", updatedAt: entries[0].updatedAt, data: { name: "Cash", category: "cny", currency: "CNY" } }],
      entries: entries.reverse(), assets: [],
    });
    assert.equal(balances.total, 10000n + BigInt(count));
  });
}
