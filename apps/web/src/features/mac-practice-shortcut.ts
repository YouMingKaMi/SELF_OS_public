import { loadEntities, observeEntities, type AnyEntity } from "../data/entities.ts";
import { activePracticeSession, controlSession, pomodoroAlarmEnabled, pomodoroPauseExpiredEvent, practiceTimerMode, startPracticeSession, subscribePracticeTimerMode, type PracticeTarget } from "../data/practice-sessions.ts";
import { isPomodoro, pomodoroDeadline, pomodoroPauseDeadline, pomodoroSeconds } from "../../../../modules/practice/index.ts";
import { duration, pomodoroNoticeText } from "./PracticeTimer.tsx";
import { getReleaseChannel, subscribeReleaseChannel } from "../data/release-channel.ts";

type Feedback = { kind: "started" | "paused" | "resumed" | "bound" | "blocked" | "completed" | "pauseLimitExpired"; text: string };
type NativeDeadline = { sessionID: string; deadline: number; sound: boolean; pauseLimit?: boolean };
type NativeMessage = string | Feedback | { kind: "completed"; sound: boolean }
  | { kind: "pomodoroSchedule"; alarm: NativeDeadline | null } | ({ kind: "pomodoroExpired" } & NativeDeadline);
type ShortcutTarget = Omit<PracticeTarget, "focusId">;
const key = "pc-next-mac-practice-target";
const betaKey = key + "-beta";
const targetFields = ["domainId", "activityId", "problemId", "solutionId", "eventId"] as const;
const entityTypes = ["domain", "activity", "problem", "solution", "practiceEvent"] as const;
declare global {
  interface Window {
    __selfOSPracticeShortcut?: () => Promise<Feedback>;
  }
}

function handler() {
  return (window as Window & {
    webkit?: { messageHandlers?: { selfOSPractice?: { postMessage(value: NativeMessage): void } } };
  }).webkit?.messageHandlers?.selfOSPractice;
}

export function hasMacPracticeShortcut() {
  return Boolean(handler());
}

export function samePracticeTarget(
  left: Partial<Record<keyof ShortcutTarget, unknown>>,
  right: ShortcutTarget,
) {
  return targetFields.every((field) => (left[field] || undefined) === right[field]);
}

export function practiceShortcutTarget(): ShortcutTarget | null {
  try {
    const beta = getReleaseChannel() === "beta";
    const data = JSON.parse(localStorage.getItem(beta ? betaKey : key) ??
      localStorage.getItem(beta ? key : betaKey) ?? "null");
    if (typeof data?.domainId !== "string" || !data.domainId) return null;
    return Object.fromEntries(targetFields.flatMap((field) =>
      typeof data[field] === "string" && data[field]
        ? [[field, data[field]]] : [],
    )) as ShortcutTarget;
  } catch {
    return null;
  }
}

export function bindPracticeShortcut(target: ShortcutTarget, title: string) {
  localStorage.setItem(getReleaseChannel() === "beta" ? betaKey : key, JSON.stringify(target));
  window.dispatchEvent(new Event(key));
  handler()?.postMessage({ kind: "bound", text: "已绑定 · " + title });
}

export function observePracticeShortcutBinding(notify: () => void) {
  window.addEventListener(key, notify);
  window.addEventListener("storage", notify);
  const unsubscribe = subscribeReleaseChannel(notify);
  return () => {
    window.removeEventListener(key, notify);
    window.removeEventListener("storage", notify);
    unsubscribe();
  };
}

const pomodoroCompleted = { kind: "completed", text: pomodoroNoticeText } as const;
const pauseLimitExpired = { kind: "pauseLimitExpired", text: "番茄钟暂停超时 · 专注时间已保留" } as const;

export function notifyPomodoroCompleted(session: AnyEntity, deadline: number) {
  const native = handler();
  if (native && document.documentElement.dataset.pomodoroAlarm === "native") {
    const sound = pomodoroAlarmEnabled();
    native.postMessage(document.documentElement.dataset.pomodoroScheduler === "native"
      ? { kind: "pomodoroExpired", sessionID: session.id, deadline, sound }
      : { kind: "completed", sound });
    return;
  }
  window.dispatchEvent(new Event("selfos-pomodoro-completed"));
}

const activeSessions = async () => (await loadEntities("session")).filter(activePracticeSession);

export function installMacPracticeShortcut() {
  const native = handler();
  if (!native) return;
  const supportsPauseDeadline = () => document.documentElement.dataset.pomodoroPauseScheduler === "native";
  const notifyPauseExpired = () => {
    if (supportsPauseDeadline()) native.postMessage(pauseLimitExpired);
  };
  window.addEventListener(pomodoroPauseExpiredEvent, notifyPauseExpired);
  let latest: AnyEntity[] = [];
  const publishDeadline = () => {
    if (document.documentElement.dataset.pomodoroScheduler !== "native") return;
    let alarm: NativeDeadline | null = null;
    for (const session of latest) {
      const pauseDeadline = supportsPauseDeadline() ? pomodoroPauseDeadline(session) : undefined;
      const deadline = pauseDeadline ?? pomodoroDeadline(session);
      if (deadline !== undefined && (!alarm || deadline < alarm.deadline)) {
        alarm = pauseDeadline === undefined
          ? { sessionID: session.id, deadline, sound: pomodoroAlarmEnabled() }
          : { sessionID: session.id, deadline, sound: false, pauseLimit: true };
      }
    }
    native.postMessage({ kind: "pomodoroSchedule", alarm });
  };
  const publish = (sessions: AnyEntity[]) => {
    latest = sessions;
    const status = sessions.some(({ data }) => data.status === "running")
      ? "running"
      : sessions.some(({ data }) => data.status === "paused") ? "paused" : "idle";
    native.postMessage(status);
    publishDeadline();
  };
  const unsubscribe = observeEntities("session", publish);
  const unsubscribeMode = subscribePracticeTimerMode(publishDeadline);
  void loadEntities("session").then(publish).catch(() => {});

  let busy = false;
  window.__selfOSPracticeShortcut = async () => {
    if (busy) return { kind: "blocked", text: "正在保存，请稍候" };
    const target = practiceShortcutTarget();
    if (!target) return { kind: "blocked", text: "请先在今日工作台绑定推进快捷键" };
    busy = true;
    try {
      const sessions = await activeSessions();
      if (sessions.length) {
        const current = sessions[0];
        if (sessions.length !== 1 || current.data.focusId ||
          !samePracticeTarget(current.data, target)) {
          return { kind: "blocked", text: "另一项推进正在计时" };
        }
        const action = current.data.status === "running" ? "pause" : "resume";
        const result = await controlSession(current, action);
        if (!result) return { kind: "blocked", text: "计时状态已更新，请重试" };
        if (result.pauseExpired) return pauseLimitExpired;
        if (result.status === "finished") {
          const deadline = pomodoroDeadline(current);
          if (deadline !== undefined) notifyPomodoroCompleted(current, deadline);
          return pomodoroCompleted;
        }
        // The native pill displays the action on top and the domain (plus time, if paused) below.
        const domain = (await loadEntities("domain")).find((row) => row.id === current.data.domainId);
        const domainName = String(domain?.data.name ?? "").trim();
        if (action === "pause") {
          const time = isPomodoro(current)
            ? "剩余 " + duration(Math.ceil(pomodoroSeconds - result.elapsedSeconds)).slice(3)
            : duration(result.elapsedSeconds);
          const text = ["已暂停", domainName, time].filter(Boolean).join(" · ");
          return { kind: "paused", text };
        }
        return { kind: "resumed", text: "继续计时 · " + (domainName || String(current.data.title)) };
      }

      const selected = (await Promise.all(targetFields.map(async (field, index) => {
        const id = target[field];
        if (!id) return undefined;
        const type = entityTypes[index];
        return (await loadEntities(type)).find((row) => row.id === id);
      })));
      const [domain, activity, problem, solution, event] = selected;
      if (!domain || (target.activityId && (!activity || activity.data.archived ||
        activity.data.domainId !== domain.id)) ||
        (target.problemId && (!problem || problem.data.domainId !== domain.id ||
        (activity && problem.data.activityId !== activity.id))) ||
        (target.solutionId && (!solution || !problem || solution.data.problemId !== problem.id)) ||
        (target.eventId && (!event || event.data.domainId !== domain.id ||
          (event.data.activityId || undefined) !== target.activityId || Boolean(problem || solution))) ||
        [problem, solution, event].some((record) =>
          record?.data.status === "discarded" || record?.data.status === "resolved")) {
        return { kind: "blocked", text: "推进对象已变更，请重新绑定" };
      }
      if ((await activeSessions()).length) return { kind: "blocked", text: "已有一项推进正在计时" };
      const record = event ?? solution ?? problem ?? activity ?? domain;
      const title = String(record.data.title ?? record.data.name ?? "").trim();
      if (!title) return { kind: "blocked", text: "推进对象缺少名称，请重新绑定" };
      const mode = practiceTimerMode();
      await startPracticeSession(target, title, mode);
      const domainName = String(domain.data.name ?? "").trim() || title;
      return { kind: "started", text: "开始计时 · " + domainName + (mode === "pomodoro" ? " · 25:00" : "") };
    } catch {
      return { kind: "blocked", text: "没能保存，请在 SELF OS 中检查" };
    } finally {
      busy = false;
    }
  };
  return () => {
    unsubscribe();
    unsubscribeMode();
    window.removeEventListener(pomodoroPauseExpiredEvent, notifyPauseExpired);
    delete window.__selfOSPracticeShortcut;
  };
}
