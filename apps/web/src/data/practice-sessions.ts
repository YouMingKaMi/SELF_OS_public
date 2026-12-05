import { isPomodoro, pomodoroDeadline, pomodoroSeconds, sessionElapsedSeconds } from "../../../../modules/practice/index.ts";
import { loadEntities, observeEntities, put, saveEdit, type AnyEntity, type Data } from "./entities.ts";

export type PracticeTimerMode = "direct" | "pomodoro";
export type PracticeTarget = {
  domainId: string;
  activityId?: string;
  eventId?: string;
  problemId?: string;
  solutionId?: string;
  focusId?: string;
};

const preferenceKey = "pc-next-practice-timer-mode";
const soundPreferenceKey = "pc-next-pomodoro-alarm";
const preferenceEvent = "practice-timer-mode";
const businessDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function practiceTimerMode(): PracticeTimerMode {
  return localStorage.getItem(preferenceKey) === "pomodoro" ? "pomodoro" : "direct";
}

export function setPracticeTimerMode(mode: PracticeTimerMode) {
  localStorage.setItem(preferenceKey, mode);
  window.dispatchEvent(new Event(preferenceEvent));
}

export function pomodoroAlarmEnabled() {
  return localStorage.getItem(soundPreferenceKey) === "sound";
}

export function setPomodoroAlarmEnabled(enabled: boolean) {
  localStorage.setItem(soundPreferenceKey, enabled ? "sound" : "silent");
  window.dispatchEvent(new Event(preferenceEvent));
}

export function subscribePracticeTimerMode(notify: () => void) {
  window.addEventListener(preferenceEvent, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(preferenceEvent, notify);
    window.removeEventListener("storage", notify);
  };
}

export function activePracticeSession(session: AnyEntity) {
  return session.data.status === "running" || session.data.status === "paused";
}

let starting = false;
export async function startPracticeSession(target: PracticeTarget, title: string, mode = practiceTimerMode()) {
  if (starting) throw new Error("正在开始推进，请稍候");
  starting = true;
  try {
    if ((await loadEntities("session")).some(activePracticeSession)) throw new Error("已有一段推进正在计时");
    const start = new Date();
    const now = start.toISOString();
    return await put("session", {
      ...target, title: title.slice(0, 500), day: businessDay.format(start), startedAt: now, runningSince: now,
      elapsedSeconds: 0, segments: [], status: "running", manual: false,
      ...(mode === "pomodoro" ? { timerMode: mode } : {}),
    });
  } finally {
    starting = false;
  }
}

type Action = "pause" | "resume" | "finish" | "cancel" | "expire";
const changing = new Set<string>();
export async function controlSession(session: AnyEntity, action: Action) {
  if (changing.has(session.id)) return;
  changing.add(session.id);
  try {
    return await applySessionControl(session, action);
  } finally {
    changing.delete(session.id);
  }
}

async function applySessionControl(session: AnyEntity, action: Action) {
  const current = (await loadEntities("session")).find(({ id }) => id === session.id);
  if (!current || current.data.status !== session.data.status ||
    current.data.runningSince !== session.data.runningSince) return;
  const stamp = Date.now();
  const deadline = pomodoroDeadline(current);
  const expired = deadline !== undefined && deadline <= stamp;
  if (action === "expire" && !expired) return;
  if (action !== "cancel" && !activePracticeSession(current)) return;
  if (action === "pause" && current.data.status !== "running") return;
  if (action === "resume" && current.data.status !== "paused") return;

  const now = new Date(expired ? deadline : stamp).toISOString();
  const data: Data = { ...current.data };
  if (current.data.status === "running" && typeof data.runningSince === "string") {
    data.elapsedSeconds = expired ? pomodoroSeconds : sessionElapsedSeconds(current, Date.parse(now));
    if (Date.parse(data.runningSince) < Date.parse(now)) {
      data.segments = [...(Array.isArray(data.segments) ? data.segments : []), data.runningSince + "/" + now];
    }
  }
  delete data.runningSince;
  const savePomodoro = isPomodoro(current) && activePracticeSession(current) && action === "cancel";
  const status = expired || savePomodoro || action === "finish" || action === "expire" ? "finished"
    : action === "pause" ? "paused" : action === "resume" ? "running" : "cancelled";
  data.status = status;
  if (status === "running") data.runningSince = now;
  if (status === "finished" || status === "cancelled") data.endedAt = now;
  await saveEdit("session", current.id, current.data, data);
  return { status, elapsedSeconds: Number(data.elapsedSeconds ?? 0) };
}

/** One deadline watcher for the workspace. Closed windows, sleep, and reload use the stored deadline. */
export function watchPomodoroDeadline(onCompleted: (session: AnyEntity, deadline: number) => void, onError: (error: unknown) => void) {
  let timer: number | undefined;
  let closed = false;
  let retryAt = 0;
  let reconciling = false;
  function schedule(sessions: AnyEntity[]) {
    window.clearTimeout(timer);
    const deadlines = sessions.map(pomodoroDeadline).filter((value) => value !== undefined);
    if (!closed && !reconciling && deadlines.length) {
      timer = window.setTimeout(refresh, Math.max(0, Math.max(Math.min(...deadlines), retryAt) - Date.now()));
    }
  }
  async function refresh() {
    if (closed || reconciling) return;
    reconciling = true;
    window.clearTimeout(timer);
    try {
      for (const session of await loadEntities("session")) {
        const deadline = pomodoroDeadline(session);
        if (deadline !== undefined && deadline <= Date.now() && await controlSession(session, "expire")) {
          onCompleted(session, deadline);
        }
      }
      retryAt = 0;
    } catch (error) {
      if (!retryAt) onError(error);
      retryAt = Date.now() + 15000;
    } finally {
      reconciling = false;
      if (!closed) void loadEntities("session").then(schedule).catch(onError);
    }
  }
  const unsubscribe = observeEntities("session", schedule);
  window.addEventListener("focus", refresh);
  window.addEventListener("selfos-pomodoro-deadline", refresh);
  document.addEventListener("visibilitychange", refresh);
  void refresh();
  return () => {
    closed = true;
    window.clearTimeout(timer);
    unsubscribe();
    window.removeEventListener("focus", refresh);
    window.removeEventListener("selfos-pomodoro-deadline", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}
