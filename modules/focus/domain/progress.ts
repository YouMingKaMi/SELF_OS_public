import type { Entity, EntityData, EntityType } from "../../../packages/contracts/entities.ts";

export const FOCUS_TIME_ZONE = "Asia/Shanghai";

const businessCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: FOCUS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayMs = 86_400_000;

/** Business date for an explicit instant in epoch milliseconds. */
export function focusBusinessDay(now: number): string {
  return businessCalendar.format(now);
}

function shiftDay(day: string, by: number): string {
  // ISO day labels are stepped on a Gregorian calendar, independent of local DST.
  return new Date(Date.parse(day) + by * dayMs).toISOString().slice(0, 10);
}

export type CadencePeriod = NonNullable<EntityData<"focus">["cadencePeriod"]>;
export type CadenceUnit = NonNullable<EntityData<"focus">["cadenceUnit"]>;

export function focusPeriodStart(day: string, period: CadencePeriod): string {
  if (period === "month") return day.slice(0, 7) + "-01";
  return shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7));
}

type AcceptanceFields = Pick<EntityData<"focus">, "acceptanceItems" | "acceptanceIds" | "checkedAcceptanceIds">;

export function focusAcceptanceItems(fields: Readonly<AcceptanceFields>) {
  return (fields.acceptanceItems ?? []).map((label, index) => ({
    id: fields.acceptanceIds?.[index] ?? `legacy:${index}`,
    label,
  }));
}

/** Match unchanged labels in previous order, including duplicate labels. */
export function reconcileAcceptanceItems(
  items: readonly string[],
  previous: Readonly<AcceptanceFields> = {},
  revision = 1,
): string[] {
  const byLabel = new Map<string, { ids: string[]; cursor: number }>();
  const reserved = new Set<string>();
  for (const { id, label } of focusAcceptanceItems(previous)) {
    const queue = byLabel.get(label) ?? { ids: [], cursor: 0 };
    queue.ids.push(id);
    byLabel.set(label, queue);
    reserved.add(id);
  }
  let serial = 0;
  return items.map((label) => {
    const queue = byLabel.get(label);
    if (queue && queue.cursor < queue.ids.length) return queue.ids[queue.cursor++];
    let id: string;
    do { id = `acceptance-r${revision}:${serial++}`; } while (reserved.has(id));
    return id;
  });
}

export type FocusRecord<T extends EntityType> = {
  readonly id: string;
  readonly data: Readonly<EntityData<T>>;
  readonly deleted?: boolean;
};

export type FocusTask = {
  readonly id: string;
  readonly status: EntityData<"task">["status"];
  readonly focusId?: string;
  readonly deleted?: boolean;
};

export type ProgressCount = { current: number; target: number; ratio: number };

function progressCount(current: number, target: number): ProgressCount {
  return { current, target, ratio: target > 0 ? Math.min(1, current / target) : 0 };
}

export function shortFocusProgress(
  focus: FocusRecord<"focus">,
  tasks: readonly FocusTask[],
) {
  const acceptanceItems = focusAcceptanceItems(focus.data);
  const checked = new Set(focus.data.checkedAcceptanceIds);
  const acceptance = progressCount(acceptanceItems.filter(({ id }) => checked.has(id)).length, acceptanceItems.length);
  const linked = new Map(tasks.filter((task) =>
    !task.deleted && task.focusId === focus.id && task.status !== "discarded"
  ).map((task) => [task.id, task]));
  const taskProgress = progressCount(
    [...linked.values()].filter(({ status }) => status === "completed").length,
    linked.size,
  );
  return {
    ...progressCount(acceptance.current + taskProgress.current, acceptance.target + taskProgress.target),
    acceptance,
    tasks: taskProgress,
  };
}

export type HabitHistory = {
  readonly habitRules?: readonly Entity<"habitRule">[];
  readonly habitLogs?: readonly Entity<"habitLog">[];
};

type HabitDay = { day: string; complete: boolean; value: number };
type CadenceDates = { period: CadencePeriod; startDay: string; throughDay: string };

function newest(
  a: Pick<Entity, "updatedAt" | "version" | "id">,
  b: Pick<Entity, "updatedAt" | "version" | "id">,
): number {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.version - a.version || a.id.localeCompare(b.id);
}

function habitDays(
  habits: readonly FocusRecord<"habit">[],
  history: HabitHistory,
  throughDay: string,
  startDay = "",
): Map<string, HabitDay[]> {
  const days = new Map<string, HabitDay[]>();
  const habitById = new Map(habits.filter((habit) => !habit.deleted).map((habit) => [habit.id, habit]));
  const rules = new Map<string, Entity<"habitRule">[]>();
  const rulesById = new Map<string, Entity<"habitRule">>();
  for (const rule of history.habitRules ?? []) {
    if (rule.deleted || !habitById.has(rule.data.habitId)) continue;
    const timeline = rules.get(rule.data.habitId) ?? [];
    timeline.push(rule);
    rules.set(rule.data.habitId, timeline);
    rulesById.set(rule.id, rule);
  }
  const logs = new Map<string, Map<string, Entity<"habitLog">>>();
  for (const log of history.habitLogs ?? []) {
    const { habitId, day } = log.data;
    if (log.deleted || !habitById.has(habitId) || day < startDay || day > throughDay) continue;
    const byDay = logs.get(habitId) ?? new Map();
    const prior = byDay.get(day);
    if (!prior || newest(log, prior) < 0) byDay.set(day, log);
    logs.set(habitId, byDay);
  }
  for (const [habitId, byDay] of logs) {
    const habit = habitById.get(habitId)!.data;
    const timeline = (rules.get(habitId) ?? []).sort((a, b) =>
      a.data.effectiveFrom.localeCompare(b.data.effectiveFrom) || newest(b, a)
    );
    let cursor = 0;
    let active: EntityData<"habitRule"> | undefined;
    const recorded: HabitDay[] = [];
    for (const day of [...byDay.keys()].sort()) {
      const { data: log } = byDay.get(day)!;
      while (cursor < timeline.length && timeline[cursor].data.effectiveFrom <= day) {
        active = timeline[cursor++].data;
      }
      const snapshot = log.ruleId ? rulesById.get(log.ruleId)?.data : undefined;
      const rule = snapshot?.habitId === habitId ? snapshot : active;
      const kind = rule?.kind ?? habit.kind;
      if (kind === "checklist") {
        const items = new Set(rule?.items ?? habit.items);
        const checked = new Set(log.items);
        const value = [...items].filter((item) => checked.has(item)).length;
        recorded.push({ day, value, complete: items.size > 0 && value === items.size });
      } else {
        const measured = log.value ?? 0;
        const value = Number.isFinite(measured) ? Math.max(0, measured) : 0;
        const planned = rule?.target ?? 0;
        const target = planned > 0 ? planned : 1;
        recorded.push({ day, value, complete: kind === "binary" ? value > 0 : value >= target });
      }
    }
    days.set(habitId, recorded);
  }
  return days;
}

export type HabitProgress = {
  currentStreak: number;
  annualBestStreak: number;
  annualCompletedDays: number;
  annualValue: number;
  lifetimeCompletedDays: number;
  lifetimeValue: number;
};

/** Consecutive Shanghai calendar days; an unfinished today leaves yesterday's streak available. */
export function habitProgress(
  habit: FocusRecord<"habit">,
  history: HabitHistory,
  now: number,
  year = focusBusinessDay(now).slice(0, 4),
): HabitProgress {
  const today = focusBusinessDay(now);
  const rows = habitDays([habit], history, today).get(habit.id) ?? [];
  let streak = 0;
  let annualBestStreak = 0;
  let annualCompletedDays = 0;
  let annualValue = 0;
  let lifetimeCompletedDays = 0;
  let lifetimeValue = 0;
  let previous = "";
  const startOfYear = year + "-01-01";
  for (const row of rows) {
    const inYear = row.day.slice(0, 4) === year;
    lifetimeValue += row.value;
    if (inYear) annualValue += row.value;
    if (!row.complete) continue;
    lifetimeCompletedDays++;
    streak = previous && shiftDay(previous, 1) === row.day ? streak + 1 : 1;
    previous = row.day;
    if (inYear) {
      const elapsed = (Date.parse(row.day) - Date.parse(startOfYear)) / dayMs + 1;
      annualBestStreak = Math.max(annualBestStreak, Math.min(streak, elapsed));
      annualCompletedDays++;
    }
  }
  return {
    currentStreak: previous === today || previous === shiftDay(today, -1) ? streak : 0,
    annualBestStreak,
    annualCompletedDays,
    annualValue,
    lifetimeCompletedDays,
    lifetimeValue,
  };
}

export type LongFocusProgress = ProgressCount & CadenceDates & { unit: CadenceUnit };

export function cadenceDates(now: number, period: CadencePeriod): CadenceDates {
  const throughDay = focusBusinessDay(now);
  return { period, startDay: focusPeriodStart(throughDay, period), throughDay };
}

export function habitCadenceValue(
  focus: FocusRecord<"focus">,
  habits: readonly FocusRecord<"habit">[],
  history: HabitHistory,
  dates: CadenceDates,
  unit: "times" | "value",
): number {
  const linked = new Set(focus.data.habitIds);
  const records = habitDays(habits.filter(({ id }) => linked.has(id)), history, dates.throughDay, dates.startDay);
  let total = 0;
  for (const rows of records.values()) {
    for (const row of rows) total += unit === "times" ? Number(row.complete) : row.value;
  }
  return total;
}

export function cadenceProgress(
  dates: CadenceDates, unit: CadenceUnit, current: number, target: number,
): LongFocusProgress {
  return { ...dates, unit, ...progressCount(current, target) };
}

export function sumFocusSeconds(
  daily: Readonly<Record<string, number>>,
  throughDay: string,
  startDay = "",
): number {
  return Object.entries(daily).reduce((total, [day, seconds]) =>
    day >= startDay && day <= throughDay ? total + seconds : total, 0);
}

export type AchievementProgress = ProgressCount & {
  readyToClaim: boolean;
  autoSynced: boolean;
  sourceLabel: string;
};

export function achievementProgress(
  achievement: Readonly<EntityData<"achievement">>,
  current: number,
  autoSynced: boolean,
  sourceLabel: string,
): AchievementProgress {
  const target = achievement.target ?? 1;
  const completed = achievement.completed === true;
  return {
    ...progressCount(completed ? target : current, target),
    readyToClaim: !completed && current >= target,
    autoSynced,
    sourceLabel,
  };
}
