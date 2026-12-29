import type { AnyEntity, Entity } from "../../packages/contracts/entities.ts";
import { timeSummary } from "../practice/index.ts";
import {
  childrenOf,
  completionIndex,
  shiftDay,
  sprintBasis,
  sprintGraph,
  validSprintDay,
  type Period,
} from "./model.ts";
export { rules } from "./rules.ts";
export {
  checkTransition,
  childrenOf,
  completionIndex,
  daysBetween,
  localDay,
  shiftDay,
  sprintBasis,
  sprintGraph,
  sprintTypes,
  sprintUnit,
  validSprintDay,
  validateSprint,
  validateSprintEdit,
  validatePeriod,
  validateSprintChanges,
  validateSprintWorkspace,
} from "./model.ts";

import { byOrder, measure, ratio } from "./progress.ts";
export { adjustSprintAmount } from "./progress.ts";

function group(rows: readonly AnyEntity[], asOf: string, now: number) {
  if (!validSprintDay(asOf)) throw Error("INVALID_DAY");
  const { periods, detached } = sprintGraph(rows);
  const domains = new Map(
    rows.filter((r) => !r.deleted && r.type === "domain").map((r) => [r.id, String(r.data.name)]),
  );
  const sessions = rows.filter(
    (r) => !r.deleted && r.type === "session" && r.data.status !== "cancelled",
  ) as Entity<"session">[];
  // Scoped to one read. A running timer, correction or imported session
  // cannot leave stale values in another read.
  const cache = new Map<string, Record<string, number>>();
  const daily = (ids: Set<string>) => {
    const key = JSON.stringify([...ids].sort());
    let result = cache.get(key);
    if (!result) {
      result = ids.size
        ? timeSummary(
            sessions.filter((s) => ids.has(s.data.domainId)),
            now,
          ).daily
        : {};
      cache.set(key, result);
    }
    return result;
  };
  return { periods, domains, detached, daily };
}

export type SprintTask = {
  lineId: string;
  kind: "node" | "quantity";
  title: string;
  nodeId?: string;
  stageId?: string;
  planDay?: number;
  overdue: boolean;
  done: number;
  target: number;
  remaining: number;
  excess: number;
  unit: string;
  pct: number;
};

function projectOne(period: Period, all: ReturnType<typeof group>, asOf: string) {
  const {
    sprint,
    lines: measured,
    days,
    practice,
    actual: pct,
    expectedPct,
  } = measure(period, asOf, all.daily, true);
  const { startDay: start, endDay: end, status, todayIdx, totalDays, dayNo, daysLeft, inPeriod } = sprint;
  const todayTasks: SprintTask[] = [];
  period.stages.sort(byOrder);
  period.nodes.sort(byOrder);
  const lines = measured.map(
    ({
      id,
      data: l,
      entries: dailyEntries,
      series,
      total,
      done,
      pct: linePct,
      expected,
      expectedPct: lineExpectedPct,
      delta,
      todayDelta,
      milestones,
      streak,
      remaining,
      unit,
      plannedShortfall,
    }) => {
      const main = l.kind === "main";
      const stages = period.stages
        .filter((s) => s.data.lineId === id)
        .map((stage) => {
          const nodes = period.nodes
            .filter((n) => n.data.stageId === stage.id)
            .map(({ id, data: n }) => {
              const planDay = n.planDay ?? 0;
              const actual = completionIndex(start, n);
              const completedDay = actual != null && actual <= todayIdx ? actual : null;
              return {
                ...n,
                id,
                planDay,
                plan: shiftDay(start, planDay),
                completedDay,
                completedOn: completedDay == null ? undefined : n.completedOn,
                doneDay: completedDay,
                completed: completedDay != null,
              };
            });
          const done = nodes.filter((n) => n.completed).length;
          return {
            ...stage.data,
            id: stage.id,
            nodes,
            done,
            total: nodes.length,
            pct: ratio(done, nodes.length),
          };
        });
      const nodes = stages.flatMap((s) => s.nodes);
      const entries = dailyEntries
        .sort((a, b) => a.data.day.localeCompare(b.data.day))
        .map((e) => ({ ...e.data, id: e.id, amount: e.data.amount! }));
      const due = nodes.filter(
        (n) =>
          n.completedDay === todayIdx || (n.planDay <= todayIdx && (n.planDay === todayIdx || !n.completed)),
      );
      const today = series[todayIdx];
      const todayDone = !inPeriod ? 0 : main ? due.filter((n) => n.completed).length : today.amount;
      const todayTarget = !inPeriod ? 0 : main ? due.length : today.target;
      const todayPct = ratio(todayDone, todayTarget, main ? todayDone >= todayTarget : todayDelta >= 0);
      if (inPeriod && main)
        for (const n of due)
          todayTasks.push({
            lineId: id,
            kind: "node",
            nodeId: n.id,
            stageId: n.stageId,
            title: n.title,
            planDay: n.planDay,
            overdue: n.planDay < todayIdx && !n.completed,
            done: +n.completed,
            target: 1,
            remaining: n.completed ? 0 : 1,
            excess: 0,
            unit,
            pct: +n.completed,
          });
      if (inPeriod && !main && todayTarget > 0)
        todayTasks.push({
          lineId: id,
          kind: "quantity",
          title: l.short ?? l.title,
          overdue: false,
          done: todayDone,
          target: todayTarget,
          remaining: Math.max(0, -todayDelta),
          excess: Math.max(0, todayDelta),
          unit,
          pct: todayPct,
        });
      const current = nodes.filter((n) => !n.completed).sort((a, b) => a.planDay - b.planDay)[0];
      return {
        ...l,
        id,
        total,
        unit,
        weight: l.weight ?? 0,
        order: l.order ?? 0,
        role: main ? "主线" : "副线",
        domain: l.domainId ? all.domains.get(l.domainId) : undefined,
        milestones,
        stages,
        entries,
        series,
        stats: {
          done,
          total,
          pct: linePct,
          expected,
          expectedPct: lineExpectedPct,
          delta,
          todayDone,
          todayTarget,
          todayPct,
          remaining,
          // Include today's usable time. No invented extra day once the period is over.
          needPerDay: status !== "active" || asOf > end ? 0 : remaining / (daysLeft + (inPeriod ? 1 : 0)),
          plannedShortfall,
          requiredAverage: total / totalDays,
          unit,
          streak,
          currentNodeId: current?.id ?? null,
        },
      };
    },
  );
  todayTasks.sort((a, b) => (a.planDay ?? Infinity) - (b.planDay ?? Infinity));
  const todayDoneCount = todayTasks.filter((t) => t.pct >= 1).length;
  return {
    reviewBasis: sprintBasis(childrenOf(period)),
    sprint,
    lines,
    days,
    todayTasks,
    practice,
    overall: {
      pct,
      expectedPct,
      delta: pct - expectedPct,
      elapsedPct: dayNo / totalDays,
      todayPct: ratio(
        todayTasks.reduce((s, t) => s + t.pct, 0),
        todayTasks.length,
        todayDoneCount === todayTasks.length,
      ),
      todayDoneCount,
      todayCount: todayTasks.length,
    },
  };
}
export type SprintProjection = ReturnType<typeof projectOne>;

function historyItem(period: Period, all: ReturnType<typeof group>, asOf: string) {
  const { sprint, lines, practice, actual } = measure(period, asOf, all.daily, false);
  const summarize = (l: (typeof lines)[number]) => ({
    title: l.data.title,
    unit: l.unit,
    done: l.done,
    total: l.total,
  });
  const main = lines.find((l) => l.data.kind === "main");
  return {
    ...sprint,
    ratio: actual,
    pct: actual === 1 ? 100 : Math.min(99, Math.round(actual * 100)),
    practice,
    main: main ? summarize(main) : null,
    sides: lines.filter((l) => l.data.kind === "quantity").map(summarize),
  };
}

export function projectSprints(rows: readonly AnyEntity[], asOf: string, now = Date.now()) {
  const all = group(rows, asOf, now);
  const issues = all.detached.map((id) => ({ id, code: "SPRINT_ORPHAN" }));
  const active: SprintProjection[] = [];
  const history: ReturnType<typeof historyItem>[] = [];
  for (const p of [...all.periods.values()].sort(
    (a, b) =>
      String(b.root.data.startDay).localeCompare(String(a.root.data.startDay)) || byOrder(a.root, b.root),
  )) {
    try {
      if (p.root.data.status === "active") active.push(projectOne(p, all, asOf));
      else history.push(historyItem(p, all, asOf));
      if (
        [...(p.root.data.domains ?? []), ...p.lines.map((l) => l.data.domainId)].some(
          (id) => id && !all.domains.has(id),
        )
      )
        issues.push({ id: p.root.id, code: "MISSING_REFERENCE:domainId" });
    } catch (error) {
      if (!(error instanceof Error) || !/^[A-Z_]+(:\w+)?$/.test(error.message)) throw error;
      issues.push({ id: p.root.id, code: error.message });
    }
  }
  return { active, history, issues };
}

export function projectSprint(rows: readonly AnyEntity[], id: string, asOf: string, now = Date.now()) {
  const all = group(rows, asOf, now);
  const period = all.periods.get(id);
  return period ? projectOne(period, all, asOf) : null;
}
