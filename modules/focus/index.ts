import type { EntityData } from "../../packages/contracts/entities.ts";
import { timeSummary } from "../practice/index.ts";
import {
  FOCUS_TIME_ZONE,
  achievementProgress,
  cadenceDates,
  cadenceProgress,
  focusBusinessDay,
  focusPeriodStart,
  habitCadenceValue,
  habitProgress,
  sumFocusSeconds,
  type AchievementProgress,
  type CadencePeriod,
  type FocusRecord,
  type HabitHistory,
  type LongFocusProgress,
} from "./domain/progress.ts";

export { rules } from "./rules.ts";
export {
  FOCUS_TIME_ZONE,
  focusAcceptanceItems,
  focusBusinessDay,
  habitProgress,
  reconcileAcceptanceItems,
  shortFocusProgress,
} from "./domain/progress.ts";
export type {
  AchievementProgress,
  CadencePeriod,
  CadenceUnit,
  FocusRecord,
  FocusTask,
  HabitHistory,
  HabitProgress,
  LongFocusProgress,
  ProgressCount,
} from "./domain/progress.ts";

export type FocusProgressContext = HabitHistory & {
  /** Explicit instant in epoch milliseconds, also used for in-flight timers. */
  readonly now: number;
  readonly habits?: readonly FocusRecord<"habit">[];
  readonly sessions?: readonly FocusRecord<"session">[];
  readonly focuses?: readonly FocusRecord<"focus">[];
};

function focusDailySeconds(focusId: string, context: FocusProgressContext) {
  const sessions = new Map<string, FocusRecord<"session">>();
  for (const session of context.sessions ?? []) {
    if (!session.deleted && session.data.focusId === focusId) sessions.set(session.id, session);
  }
  return timeSummary([...sessions.values()], context.now, FOCUS_TIME_ZONE).daily;
}

export function focusTimeSummary(focusId: string, context: FocusProgressContext) {
  const day = focusBusinessDay(context.now);
  const daily = focusDailySeconds(focusId, context);
  return {
    weekSeconds: sumFocusSeconds(daily, day, focusPeriodStart(day, "week")),
    monthSeconds: sumFocusSeconds(daily, day, focusPeriodStart(day, "month")),
    totalSeconds: sumFocusSeconds(daily, day),
  };
}

export function longFocusProgress(
  focus: FocusRecord<"focus">,
  context: FocusProgressContext,
  period: CadencePeriod = focus.data.cadencePeriod ?? "week",
): LongFocusProgress {
  const dates = cadenceDates(context.now, period);
  const unit = focus.data.cadenceUnit ?? "times";
  const current = unit === "minutes"
    ? sumFocusSeconds(focusDailySeconds(focus.id, context), dates.throughDay, dates.startDay) / 60
    : habitCadenceValue(focus, context.habits ?? [], context, dates, unit);
  return cadenceProgress(dates, unit, current, focus.data.cadenceTarget ?? 0);
}

export function resolveAchievementProgress(
  achievement: Readonly<EntityData<"achievement">>,
  context: FocusProgressContext,
): AchievementProgress {
  const source = achievement.autoSource ?? "manual";
  if (source === "manual") return achievementProgress(achievement, achievement.current ?? 0, false, "");

  const today = focusBusinessDay(context.now);
  const annual = achievement.scope === "annual";
  const year = annual && achievement.year ? achievement.year : today.slice(0, 4);
  if (source === "focus_hours" || source === "focus_done") {
    const focus = context.focuses?.find(({ id, deleted }) => !deleted && id === achievement.sourceFocusId);
    if (!focus) return achievementProgress(achievement, 0, false, "");
    let current = 0;
    if (!achievement.completed) {
      if (source === "focus_hours") {
        const end = annual ? year + "-12-31" : today;
        current = sumFocusSeconds(focusDailySeconds(focus.id, context),
          end < today ? end : today, annual ? year + "-01-01" : "") / 3600;
      } else {
        const date = focus.data.completedAt;
        const completed = focus.data.status === "completed" && (!date || date <= today);
        current = Number(completed && (!annual || date?.slice(0, 4) === year));
      }
    }
    return achievementProgress(achievement, current, true, focus.data.title);
  }

  const habit = context.habits?.find(({ id, deleted }) => !deleted && id === achievement.sourceHabitId);
  if (!habit) return achievementProgress(achievement, 0, false, "");
  if (achievement.completed) return achievementProgress(achievement, 0, true, habit.data.name);
  const stats = habitProgress(habit, context, context.now, year);
  const current = source === "habit_streak" ? (annual ? stats.annualBestStreak : stats.currentStreak)
    : source === "habit_days" ? (annual ? stats.annualCompletedDays : stats.lifetimeCompletedDays)
    : annual ? stats.annualValue : stats.lifetimeValue;
  return achievementProgress(achievement, current, true, habit.data.name);
}
