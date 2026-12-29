import type { Entity } from "../../packages/contracts/entities.ts";
import { completionIndex, daysBetween, shiftDay, sprintUnit, validatePeriod, type Period } from "./model.ts";

// Use the precision actually entered. Convert back to a JSON number only at
// the output boundary. Neither a large target nor a shortcut step is a reason
// to round away a remaining quantity.
function decimalScale(values: number[]) {
  function parts(n: number) {
    if (!Number.isFinite(n)) throw Error("INVALID_SPRINT_AMOUNT");
    const [mantissa, exponent] = String(n).split("e");
    return {
      integer: mantissa.replace(".", ""),
      places: (mantissa.split(".")[1]?.length ?? 0) - Number(exponent ?? 0),
    };
  }
  const scale = Math.max(0, ...values.map((n) => parts(n).places));
  return {
    units(value: number) {
      const { integer, places } = parts(value);
      return BigInt(integer) * 10n ** BigInt(scale - places);
    },
    amount(units: bigint) {
      return Number(units + "e-" + scale);
    },
  };
}

export function adjustSprintAmount(value: number, step: number) {
  const { units, amount } = decimalScale([value, step]);
  return Math.max(0, amount(units(value) + units(step)));
}

// Completion is a fact, not a rounding threshold. Even a very small
// unfinished contribution must not turn into a displayed full score.
const belowOne = 1 - Number.EPSILON / 2;
export function ratio(done: number, total: number, complete = done >= total) {
  return total <= 0 ? 0 : complete ? 1 : Math.min(belowOne, done / total);
}
export const byOrder = (
  a: { id: string; data: { order?: number } },
  b: { id: string; data: { order?: number } },
) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.id.localeCompare(b.id);

function calendar(period: Period, asOf: string) {
  const {
    root: {
      id,
      version,
      data: { closeBasis: _proof, ...data },
    },
  } = period;
  const { startDay: start, endDay: end, status } = data;
  const through = asOf < (data.closedDay ?? end) ? asOf : (data.closedDay ?? end);
  const totalDays = daysBetween(start, end) + 1;
  const todayIdx = Math.max(-1, daysBetween(start, through));
  const inPeriod = status === "active" && asOf >= start && asOf <= end;
  const dayNo = todayIdx + 1;
  return {
    ...data,
    id,
    version,
    totalDays,
    today: asOf,
    todayIdx,
    dayNo,
    daysLeft: totalDays - dayNo,
    inPeriod,
    phase: status !== "active" ? status : asOf < start ? "upcoming" : asOf > end ? "expired" : "running",
    weeks: Math.ceil(totalDays / 7),
    weekNo: Math.max(1, Math.ceil(dayNo / 7)),
  };
}

type Day = {
  day: string;
  index: number;
  seconds: number;
  planned: number;
  completed: number;
  pct: number;
  expectedPct: number;
};
type Point = {
  day: string;
  amount: number;
  target: number;
  done: number;
  expected: number;
  pct: number;
  expectedPct: number;
};

function measureLine(
  line: Entity<"sprintLine">,
  period: Period,
  sprint: ReturnType<typeof calendar>,
  days: Day[],
  detail: boolean,
) {
  const { id, data: l } = line;
  const main = l.kind === "main";
  const { startDay, todayIdx, totalDays } = sprint;
  const entries = period.entries.filter(
    (e) => e.data.lineId === id && daysBetween(startDay, e.data.day) <= todayIdx,
  );
  const total = main ? period.nodes.length : l.total!;
  const daily = l.daily ?? 0;
  const marks = detail ? (l.milestoneValues ?? []) : [];
  const { units, amount } = decimalScale([
    total,
    daily,
    ...entries.map((e) => e.data.amount!),
    ...marks.map(Number),
  ]);
  const goal = units(total),
    each = units(daily);
  const values = Array<bigint>(totalDays).fill(0n);
  // At most one main line. Its nodes are already owned and validated.
  if (main) {
    for (const { data: node } of period.nodes) {
      const actual = completionIndex(startDay, node);
      days[node.planDay!].planned++;
      if (actual != null && actual <= todayIdx) {
        values[actual] += units(1);
        days[actual].completed++;
      }
    }
  } else {
    for (const { data: e } of entries) values[daysBetween(startDay, e.day)] = units(e.amount!);
  }
  const series: Point[] = [];
  let done = 0n,
    todayDelta = 0n,
    due = 0n,
    expected = 0n,
    streak = 0;
  for (const day of days) {
    const i = day.index;
    if (!detail && i > todayIdx) break;
    const value = values[i];
    const remaining = done >= goal ? 0n : goal - done;
    const target = main ? units(day.planned) : remaining < each ? remaining : each;
    due += main ? target : each;
    if (due > goal) due = goal;
    // Decide today's shortfall before converting the residual target to a
    // number. A rounded target may otherwise equal an insufficient amount.
    if (i === todayIdx && sprint.inPeriod && !main) todayDelta = value - target;
    if (i <= todayIdx) {
      done += value;
      expected = due;
      if (!main && target > 0n) streak = value >= target ? streak + 1 : 0;
    }
    if (detail) {
      const actual = amount(done),
        plan = amount(due);
      series.push({
        day: day.day,
        amount: amount(value),
        target: amount(target),
        done: actual,
        expected: plan,
        pct: ratio(actual, total, done >= goal),
        expectedPct: ratio(plan, total, due >= goal),
      });
    }
  }
  const left = goal - done,
    shortfall = goal - each * BigInt(totalDays);
  return {
    id,
    data: l,
    entries,
    series,
    total,
    done: amount(done),
    expected: amount(expected),
    pct: ratio(amount(done), total, done >= goal),
    expectedPct: ratio(amount(expected), total, expected >= goal),
    delta: amount(done - expected),
    todayDelta: amount(todayDelta),
    milestones: marks.map((value, i) => ({
      value,
      label: l.milestoneLabels?.[i] ?? value,
      reached: done >= units(Number(value)),
    })),
    streak,
    remaining: left > 0n ? amount(left) : 0,
    unit: main ? "节点" : sprintUnit(l.unit),
    plannedShortfall: main || shortfall <= 0n ? 0 : amount(shortfall),
  };
}

// History, detail and the current plan all consume the same accumulation.
// Summary reads skip the per-line curves, stage tree, tasks and milestones.
export function measure(
  period: Period,
  asOf: string,
  daily: (ids: Set<string>) => Record<string, number>,
  detail: boolean,
) {
  validatePeriod(period, undefined, true);
  const sprint = calendar(period, asOf);
  const source = period.lines
    .slice()
    .sort((a, b) => (a.data.kind === b.data.kind ? byOrder(a, b) : a.data.kind === "main" ? -1 : 1));
  const domains = new Set(sprint.domains ?? []);
  for (const l of source) if (l.data.domainId) domains.add(l.data.domainId);
  const time = daily(domains);
  const days: Day[] = Array.from({ length: sprint.totalDays }, (_, index) => {
    const day = shiftDay(sprint.startDay, index);
    return {
      day,
      index,
      seconds: index <= sprint.todayIdx ? (time[day] ?? 0) : 0,
      planned: 0,
      completed: 0,
      pct: 0,
      expectedPct: 0,
    };
  });
  const lines = source.map((l) => measureLine(l, period, sprint, days, detail));
  const counted = lines.filter((l) => l.total > 0);
  const weight = counted.reduce((s, l) => s + l.data.weight!, 0);
  function weighted(get: (line: (typeof counted)[number]) => number) {
    let sum = 0,
      complete = counted.length > 0;
    for (const line of counted) {
      const w = weight ? line.data.weight! : 1;
      if (w === 0) continue;
      const part = get(line);
      if (part < 1) complete = false;
      sum += part * w;
    }
    return ratio(sum, weight || counted.length, complete);
  }
  const actual = weighted((l) => l.pct);
  const expectedPct = weighted((l) => l.expectedPct);
  if (detail)
    for (const d of days) {
      d.pct = weighted((l) => l.series[d.index].pct);
      d.expectedPct = weighted((l) => l.series[d.index].expectedPct);
    }
  const practice = {
    domainIds: [...domains],
    seconds: days.reduce((s, d) => s + d.seconds, 0),
    todaySeconds: sprint.inPeriod ? days[sprint.todayIdx].seconds : 0,
  };
  return { sprint, lines, days, practice, actual, expectedPct };
}
