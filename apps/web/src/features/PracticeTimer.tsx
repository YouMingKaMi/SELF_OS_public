import { isPomodoro, pomodoroPauseDeadline, pomodoroSeconds, sessionElapsedSeconds, timeSummary } from "../../../../modules/practice/index.ts";
import React, { useState, useEffect, useSyncExternalStore } from "react";
import {
  useEntities,
  type AnyEntity as Entity,
} from "../data/entities.ts";
import {
  controlSession, pomodoroAlarmEnabled, practiceTimerMode, setPomodoroAlarmEnabled,
  setPracticeTimerMode, subscribePracticeTimerMode,
} from "../data/practice-sessions.ts";
import { str, perform } from "../ui/shared.tsx";

export { controlSession, startPracticeSession } from "../data/practice-sessions.ts";

export function PracticeTimerModePicker() {
  const mode = useSyncExternalStore(subscribePracticeTimerMode, practiceTimerMode);
  const alarmEnabled = useSyncExternalStore(subscribePracticeTimerMode, pomodoroAlarmEnabled);
  return (
    <>
      <select aria-label="计时模式" value={mode} onChange={(event) =>
        setPracticeTimerMode(event.target.value === "pomodoro" ? "pomodoro" : "direct")}>
        <option value="direct">直接计时</option>
        <option value="pomodoro">番茄钟 · 25 分钟</option>
      </select>
      {mode === "pomodoro" && document.documentElement.dataset.pomodoroAlarm === "native" && (
        <select aria-label="番茄钟提醒" value={alarmEnabled ? "sound" : "silent"} onChange={(event) =>
          setPomodoroAlarmEnabled(event.target.value === "sound")}>
          <option value="silent">静音</option>
          <option value="sound">铃声 · Radar</option>
        </select>
      )}
    </>
  );
}

export const pomodoroNoticeText = "番茄钟完成 · 已记录 25 分钟";

export function PomodoroNotice({ kind, onDismiss }: { kind: "completed" | "pauseExpired"; onDismiss: () => void }) {
  const title = kind === "completed" ? "番茄钟完成" : "番茄钟暂停超时";
  const detail = kind === "completed" ? "已记录 25 分钟" : "本次已作废，专注时间已保留";
  return (
    <div className="pomodoro-notice" role="status">
      <button type="button" onClick={onDismiss} aria-label={title + " · " + detail + "，点击关闭"}>
        <strong>{title}</strong>
        <span>{detail}</span>
      </button>
    </div>
  );
}
export const duration = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return (
    String(Math.floor(s / 3600)).padStart(2, "0") +
    ":" +
    String(Math.floor(s / 60) % 60).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
};
export function sessionSeconds(e: Entity, now = Date.now()) {
  return sessionElapsedSeconds(e, now);
}
export function Timer({ session }: { session: Entity }) {
  const [now, setNow] = useState(Date.now());
  const running = session.data.status === "running";
  const pauseDeadline = pomodoroPauseDeadline(session);
  useEffect(() => {
    if (!running && pauseDeadline === undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, pauseDeadline]);
  const elapsed = sessionSeconds(session, now);
  const countdown = isPomodoro(session);
  return (
    <>
      <span className="timer-digits" aria-label={countdown ? "番茄钟剩余时间" : undefined}>
        {countdown ? duration(Math.ceil(pomodoroSeconds - elapsed)).slice(3) : duration(elapsed)}
      </span>
      {pauseDeadline !== undefined && (
        <span className="pomodoro-pause-remaining">
          可暂停 {duration(Math.ceil((pauseDeadline - 1 - now) / 1000)).slice(3)}
        </span>
      )}
    </>
  );
}
export function FloatingTimer() {
  const { entities } = useEntities("session");
  const current = entities.find((e) =>
    ["running", "paused"].includes(str(e, "status")),
  );
  if (!current) return null;
  return (
    <div className="floating-timer">
      <strong>{str(current, "title")}</strong>
      <Timer session={current} />
      <button
        onClick={() =>
          perform(
            controlSession(
              current,
              current.data.status === "running" ? "pause" : "resume",
            ),
          )
        }
      >
        {current.data.status === "running" ? "暂停" : "继续"}
      </button>
      <button onClick={() => perform(controlSession(current, "finish"))}>
        结束
      </button>
      <button
        aria-label={isPomodoro(current) ? "废弃本次番茄钟（不计入）" : "取消本次计时"}
        title={isPomodoro(current) ? "废弃不计入" : "取消本次"}
        onClick={() => perform(controlSession(current, "cancel"))}
      >
        ×
      </button>
    </div>
  );
}

export function EventTime({ sessions }: { sessions: Entity[] }) {
  const running = sessions.some((session) => session.data.status === "running");
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <time className="mono">
      {duration(timeSummary(sessions, Date.now()).totalSeconds)}
    </time>
  );
}
