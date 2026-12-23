export {
  timeSummary,
  intervalsFor,
  unionSeconds,
  sessionElapsedSeconds,
  isPomodoro,
  pomodoroSeconds,
  pomodoroDeadline,
  pomodoroPauseDeadline,
  nextPomodoroDeadline,
} from "./domain/time.ts";
export type { TimeSession } from "./domain/time.ts";
export { pomodoroSummary, pomodoroBreakWindowMs } from "./domain/pomodoro.ts";
export type { PomodoroSummary, PomodoroRecord, PomodoroLiveState } from "./domain/pomodoro.ts";
export { rules, checkPlacement } from "./rules.ts";
export { appLockProgress, type AppLockProgress, type AppLockScope } from "./domain/lock-progress.ts";
