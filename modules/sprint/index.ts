import type { AnyEntity, Entity, EntityData } from "../../packages/contracts/entities.ts";

export { rules } from "./rules.ts";

const DAY = 86_400_000;
const dayNumber = (day: string) => Date.parse(day + "T00:00:00Z");
export const validSprintDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(dayNumber(day)) &&
  new Date(dayNumber(day)).toISOString().slice(0, 10) === day;
const diffDays = (from: string, to: string) => Math.round((dayNumber(to) - dayNumber(from)) / DAY);
const addDays = (day: string, amount: number) => new Date(dayNumber(day) + amount * DAY).toISOString().slice(0, 10);
const inclusiveDays = (start: string, end: string) => diffDays(start, end) + 1;
const sorted = <T extends { id: string; data: { order?: number } }>(rows: T[]) =>
  rows.sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.id.localeCompare(b.id));

type SprintRow = Entity<"sprint">;
type LineRow = Entity<"sprintLine">;
type StageRow = Entity<"sprintStage">;
type NodeRow = Entity<"sprintNode">;
type EntryRow = Entity<"sprintEntry">;
type DomainRow = Entity<"domain">;

export type SprintProjection = {
  sprint: EntityData<"sprint"> & {
    id: string;
    totalDays: number;
    today: string;
    todayIdx: number;
    dayNo: number;
    daysLeft: number;
    weeks: number;
    weekNo: number;
  };
  lines: unknown[];
  overall: unknown;
  todayTasks: unknown[];
};

function asRows(rows: readonly AnyEntity[]) {
  const live = rows.filter((row) => !row.deleted);
  return {
    sprints: live.filter((row): row is SprintRow => row.type === "sprint"),
    lines: live.filter((row): row is LineRow => row.type === "sprintLine"),
    stages: live.filter((row): row is StageRow => row.type === "sprintStage"),
    nodes: live.filter((row): row is NodeRow => row.type === "sprintNode"),
    entries: live.filter((row): row is EntryRow => row.type === "sprintEntry"),
    domains: live.filter((row): row is DomainRow => row.type === "domain"),
  };
}

function quantityStats(
  line: LineRow,
  entries: EntryRow[],
  start: string,
  todayIdx: number,
  totalDays: number,
) {
  const total = line.data.total ?? 0;
  const daily = line.data.daily ?? 0;
  const amountByDay = new Map(entries.map((entry) => [entry.data.day, entry.data.amount]));
  // The route filters entries to the as-of day before calling this function.
  const done = entries.reduce((sum, entry) => sum + (entry.data.amount ?? 0), 0);
  const expected = Math.min(total, daily * Math.max(0, todayIdx + 1));
  const today = amountByDay.get(addDays(start, todayIdx)) ?? 0;
  const remaining = Math.max(0, total - done);
  const daysRemaining = Math.max(0, totalDays - todayIdx - 1);
  let streak = 0;
  for (let i = todayIdx; i >= 0; i--) {
    if ((amountByDay.get(addDays(start, i)) ?? 0) < daily) break;
    streak++;
  }
  return {
    done, total, pct: total > 0 ? Math.min(1, done / total) : 0,
    expected, expectedPct: total > 0 ? expected / total : 0, delta: done - expected,
    todayDone: today, todayTarget: daily, todayPct: daily > 0 ? Math.min(1, today / daily) : 0,
    remaining, needPerDay: daysRemaining > 0 ? remaining / daysRemaining : remaining,
    unit: line.data.unit ?? "", streak,
  };
}

function nodeStats(nodes: NodeRow[], todayIdx: number, totalDays: number) {
  const done = nodes.filter((node) => node.data.completedDay !== undefined && node.data.completedDay <= todayIdx).length;
  const expected = nodes.filter((node) => (node.data.planDay ?? 0) <= todayIdx).length;
  const todayDone = nodes.filter((node) => node.data.completedDay === todayIdx).length;
  const current = nodes.find((node) => node.data.completedDay === undefined || node.data.completedDay > todayIdx) ?? null;
  const total = nodes.length;
  const remaining = total - done;
  const daysRemaining = Math.max(0, totalDays - todayIdx - 1);
  return {
    done, total, pct: total > 0 ? done / total : 0,
    expected, expectedPct: total > 0 ? expected / total : 0, delta: done - expected,
    todayDone, todayTarget: 1, todayPct: Math.min(1, todayDone),
    remaining, needPerDay: daysRemaining > 0 ? remaining / daysRemaining : remaining,
    unit: "节点", currentNodeId: current?.id ?? null, streak: 0,
  };
}

function projectOne(row: SprintRow, allRows: ReturnType<typeof asRows>, asOf: string): SprintProjection {
  const start = row.data.startDay;
  const totalDays = inclusiveDays(start, row.data.endDay);
  const todayIdx = Math.max(-1, Math.min(totalDays - 1, diffDays(start, asOf)));
  const dayNo = Math.max(0, todayIdx + 1);
  const daysLeft = Math.max(0, totalDays - dayNo);
  const sprintLines = sorted(allRows.lines.filter((line) => line.data.sprintId === row.id));
  sprintLines.sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) ||
    (a.data.kind === b.data.kind ? 0 : a.data.kind === "main" ? -1 : 1) || a.id.localeCompare(b.id));
  const lineProjections: any[] = [];
  for (const line of sprintLines) {
    const stages = sorted(allRows.stages.filter((stage) => stage.data.lineId === line.id));
    const nodes = stages.flatMap((stage) => sorted(allRows.nodes.filter((node) => node.data.stageId === stage.id)));
    const entries = allRows.entries.filter((entry) =>
      entry.data.lineId === line.id && entry.data.day >= start && entry.data.day <= asOf,
    );
    const stats = line.data.kind === "main"
      ? nodeStats(nodes, todayIdx, totalDays)
      : quantityStats(line, entries, start, todayIdx, totalDays);
    lineProjections.push({
      id: line.id, kind: line.data.kind, role: line.data.kind === "main" ? "主线" : "副线",
      title: line.data.title, short: line.data.short,
      domainId: line.data.domainId,
      domain: line.data.domainId ? allRows.domains.find((domain) => domain.id === line.data.domainId)?.data.name : undefined,
      unit: line.data.unit,
      total: line.data.kind === "main" ? nodes.length : line.data.total,
      daily: line.data.daily, weight: line.data.weight ?? 0, order: line.data.order ?? 0,
      milestones: (line.data.milestoneValues ?? []).map((value, index) => ({
        value, label: line.data.milestoneLabels?.[index] ?? value,
      })),
      stages: stages.map((stage) => ({
        id: stage.id, title: stage.data.title, note: stage.data.note, order: stage.data.order,
        nodes: sorted(allRows.nodes.filter((node) => node.data.stageId === stage.id)).map((node) => ({
          id: node.id, title: node.data.title, meta: node.data.meta,
          planDay: node.data.planDay ?? 0, plan: addDays(start, node.data.planDay ?? 0),
          completedDay: node.data.completedDay ?? null,
          completed: node.data.completedDay !== undefined && node.data.completedDay <= todayIdx,
          doneDay: node.data.completedDay ?? null,
        })),
      })),
      entries: entries.map((entry) => ({ id: entry.id, day: entry.data.day, amount: entry.data.amount, note: entry.data.note })),
      stats,
    });
  }
  const weight = lineProjections.reduce((sum, line) => sum + line.weight, 0) || 1;
  const pct = lineProjections.reduce((sum, line) => sum + line.weight * line.stats.pct, 0) / weight;
  const expectedPct = lineProjections.reduce((sum, line) => sum + line.weight * line.stats.expectedPct, 0) / weight;
  const todayTasks = lineProjections.flatMap((line) => {
    if (line.kind === "main") {
      const node = line.stages.flatMap((stage: any) => stage.nodes).find((candidate: any) => candidate.completedDay === todayIdx) ??
        line.stages.flatMap((stage: any) => stage.nodes).find((candidate: any) => !candidate.completed);
      return node ? [{ lineId: line.id, kind: "node", title: node.title, nodeId: node.id,
        done: node.completed ? 1 : 0, target: 1, unit: "节点", pct: node.completed ? 1 : 0 }] : [];
    }
    const done = line.stats.todayDone;
    return [{ lineId: line.id, kind: "quantity", title: line.short ?? line.title, done,
      target: line.daily ?? 0, unit: line.unit ?? "", pct: line.stats.todayPct }];
  });
  const completedToday = todayTasks.filter((task) => task.pct >= 1).length;
  return {
    sprint: { ...row.data, id: row.id, totalDays, today: asOf, todayIdx, dayNo,
      daysLeft, weeks: Math.ceil(totalDays / 7), weekNo: Math.max(1, Math.floor(Math.max(0, todayIdx) / 7) + 1) },
    lines: lineProjections,
    overall: {
      pct, expectedPct, delta: pct - expectedPct,
      todayPct: todayTasks.length ? todayTasks.reduce((sum, task) => sum + task.pct, 0) / todayTasks.length : 0,
      todayDoneCount: completedToday, todayCount: todayTasks.length,
      elapsedPct: totalDays > 0 ? Math.min(1, Math.max(0, dayNo / totalDays)) : 0,
    },
    todayTasks,
  };
}

export function projectSprints(rows: readonly AnyEntity[], asOf: string) {
  const allRows = asRows(rows);
  const projections = allRows.sprints.map((row) => projectOne(row, allRows, asOf));
  const active = projections.filter((item) => item.sprint.status === "active");
  const history = projections.filter((item) => item.sprint.status !== "active").map((item) => {
    const main = (item.lines as any[]).find((line) => line.kind === "main");
    const sides = (item.lines as any[]).filter((line) => line.kind !== "main");
    return {
      ...item.sprint, pct: Math.round((item.overall as any).pct * 100),
      result: item.sprint.result, main: main ? { title: main.title, unit: main.unit ?? "节点", done: main.stats.done, total: main.stats.total } : null,
      sides: sides.map((line) => ({ title: line.title, unit: line.unit, done: line.stats.done, total: line.total })),
    };
  });
  return { active, history };
}

export function projectSprint(rows: readonly AnyEntity[], sprintId: string, asOf: string) {
  const allRows = asRows(rows);
  const row = allRows.sprints.find((sprint) => sprint.id === sprintId);
  return row ? projectOne(row, allRows, asOf) : null;
}

