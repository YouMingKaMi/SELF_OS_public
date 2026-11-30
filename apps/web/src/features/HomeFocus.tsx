import React, { useMemo, useState } from "react";
import {
  focusAcceptanceItems,
  habitProgress,
  longFocusProgress,
  shortFocusProgress,
  type FocusProgressContext,
} from "../../../../modules/focus/index.ts";
import {
  put,
  putKey,
  useEntities,
  type Entity,
} from "../data/entities.ts";
import { type Task } from "../data/tasks.ts";
import { Icon } from "../ui/Icon.tsx";
import { arr, num, perform, str, today } from "../ui/shared.tsx";
import { controlSession, Timer } from "./PracticeTimer.tsx";
import { habitDone, habitRule, habitTarget, latestHabitLogs } from "./habit-model.ts";
import type { Navigate } from "../navigation.ts";
import "./focus.css";

function daysUntil(targetDate: string, todayKey: string): number {
  return Math.round(
    (Date.parse(targetDate + "T00:00:00Z") - Date.parse(todayKey + "T00:00:00Z")) /
      86_400_000,
  );
}

function formatCadence(
  current: number,
  target: number,
  unit: string,
  period: string,
): string {
  const p = period === "month" ? "本月" : "本周";
  const fmt = (v: number) =>
    unit === "minutes"
      ? v >= 60
        ? `${(v / 60).toFixed(v % 60 === 0 ? 0 : 1)}h`
        : `${Math.round(v)}m`
      : Number.isInteger(v)
        ? String(v)
        : v.toFixed(1);
  const u = unit === "minutes" ? "" : unit === "times" ? " 次" : "";
  return target > 0 ? `${p} ${fmt(current)}/${fmt(target)}${u}` : `${p} ${fmt(current)}${u}`;
}

export function HomeFocus({
  tasks,
  navigate,
  onSelectFocus,
}: {
  tasks: Task[];
  navigate: Navigate;
  onSelectFocus?: (focusId: string) => void;
}) {
  const { entities: focuses } = useEntities("focus");
  const { entities: domains } = useEntities("domain");
  const { entities: habits } = useEntities("habit");
  const { entities: habitRules } = useEntities("habitRule");
  const { entities: habitLogs } = useEntities("habitLog");
  const { entities: sessions } = useEntities("session");
  const [busyId, setBusyId] = useState<string>();
  const day = today();
  const now = Date.now();

  const habitAll = useMemo(
    () => [...habits, ...habitRules, ...habitLogs],
    [habits, habitRules, habitLogs],
  );
  const progressContext: FocusProgressContext = useMemo(
    () => ({ now, habits, habitRules, habitLogs, sessions, focuses }),
    [now, habits, habitRules, habitLogs, sessions, focuses],
  );

  const running = useMemo(
    () =>
      sessions.find(
        (s) => s.data.status === "running" || s.data.status === "paused",
      ),
    [sessions],
  );

  const activeFocuses = useMemo(() => {
    const active = focuses.filter((f) => f.data.status === "active");
    const rank = (f: Entity<"focus">): [number, string, number] => {
      if (f.data.kind === "short") {
        const d = str(f, "targetDate");
        if (d && d < day) return [0, d, num(f, "order")];
        if (d) return [1, d, num(f, "order")];
        return [2, "9999-12-31", num(f, "order")];
      }
      const boundHabits = arr(f, "habitIds")
        .map((id) => habits.find((h) => h.id === id))
        .filter((h): h is Entity<"habit"> => Boolean(h));
      const hasPendingHabit = boundHabits.some((h) => {
        const log = latestHabitLogs(h.id, habitAll).get(day);
        const rule = habitRule(h, day, habitAll);
        return !habitDone(h, log, rule);
      });
      return [hasPendingHabit ? 1 : 3, "9999-12-31", num(f, "order")];
    };
    return active.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0] - rb[0] || ra[1].localeCompare(rb[1]) || ra[2] - rb[2];
    });
  }, [focuses, day, habits, habitAll]);

  async function quickHabitCheck(habit: Entity<"habit">) {
    const log = latestHabitLogs(habit.id, habitAll).get(day);
    const rule =
      (log?.data.ruleId &&
        habitRules.find(
          (r) => r.id === log.data.ruleId && r.data.habitId === habit.id,
        )) ||
      habitRule(habit, day, habitAll);
    const kind = String(rule?.data.kind ?? habit.data.kind);
    const nextVal =
      kind === "quantity"
        ? num(log, "value") + 1
        : habitDone(habit, log, rule)
          ? 0
          : 1;
    const data = {
      habitId: habit.id,
      day,
      ...(rule ? { ruleId: rule.id } : {}),
      value: nextVal,
      items: arr(log, "items"),
      hidden: Boolean(log?.data.hidden),
    };
    if (log) await put("habitLog", data, log);
    else await putKey("habitLog", habit.id + ":" + day, data);
  }

  async function quickStartTimer(focus: Entity<"focus">) {
    if (running) return;
    const domainId = str(focus, "domainId") || (domains.length === 1 ? domains[0]!.id : "");
    if (!domainId) {
      openFocus(focus.id);
      return;
    }
    const ts = new Date().toISOString();
    await put("session", {
      domainId,
      ...(focus.data.activityId ? { activityId: str(focus, "activityId") } : {}),
      focusId: focus.id,
      title: str(focus, "title").slice(0, 500),
      day,
      startedAt: ts,
      runningSince: ts,
      elapsedSeconds: 0,
      segments: [],
      status: "running",
      manual: false,
    });
  }

  function openFocus(id?: string) {
    if (id && onSelectFocus) onSelectFocus(id);
    navigate("focus");
  }

  if (activeFocuses.length === 0) {
    return (
      <div className="home-focus-empty">
        <p>定下当下 3–5 件真正专注的事（短期验收战役 + 长期节奏主线），每天打开不再迷茫。</p>
        <div className="home-focus-empty-actions">
          <button
            type="button"
            className="primary"
            onClick={() => openFocus()}
          >
            <Icon name="plus" size={14} />
            设定当下焦点
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="home-focus-deck">
      <div className="home-focus-head">
        <span>进行中 {activeFocuses.length} 项</span>
        {activeFocuses.length > 5 && (
          <span className="home-focus-head-warn">建议聚焦 3–5 项</span>
        )}
      </div>
      <div className="home-focus-grid">
        {activeFocuses.slice(0, 5).map((focus) => {
          const isShort = focus.data.kind === "short";
          const isRunningThis = running?.data.focusId === focus.id;
          const nextAction = str(focus, "nextAction").trim();

          let badge = isShort ? "短期" : "长期";
          let badgeOverdue = false;
          let subtitle = nextAction ? `下一步：${nextAction}` : "";
          let ratio = 0;
          let meta = "";
          let pendingHabit: Entity<"habit"> | undefined;

          if (isShort) {
            const prog = shortFocusProgress(focus, tasks);
            ratio = prog.ratio;
            meta = prog.target > 0 ? `${prog.current}/${prog.target}` : "";
            const target = str(focus, "targetDate");
            if (target) {
              const diff = daysUntil(target, day);
              if (diff < 0) {
                badge = `晚了 ${-diff} 天`;
                badgeOverdue = true;
              } else if (diff === 0) {
                badge = "今日验收";
              } else {
                badge = `剩 ${diff} 天`;
              }
            }
            if (!subtitle) {
              const openTask = tasks.find(
                (t) => t.focusId === focus.id && t.status === "pending",
              );
              const unchecked = focusAcceptanceItems(focus.data).find(
                (item) => !arr(focus, "checkedAcceptanceIds").includes(item.id),
              );
              subtitle = openTask
                ? `待办：${openTask.title}`
                : unchecked
                  ? `验收：${unchecked.label}`
                  : "点开写下此刻下一步";
            }
          } else {
            const prog = longFocusProgress(focus, progressContext);
            ratio = prog.ratio;
            badge = formatCadence(
              prog.current,
              prog.target,
              prog.unit,
              prog.period,
            );
            meta = prog.target > 0 ? `${Math.round(prog.ratio * 100)}%` : "";
            const boundHabits = arr(focus, "habitIds")
              .map((id) => habits.find((h) => h.id === id))
              .filter((h): h is Entity<"habit"> => Boolean(h));
            pendingHabit = boundHabits.find((h) => {
              const log = latestHabitLogs(h.id, habitAll).get(day);
              const rule = habitRule(h, day, habitAll);
              const k = String(rule?.data.kind ?? h.data.kind);
              return k !== "checklist" && !habitDone(h, log, rule);
            });
            if (!subtitle) {
              if (boundHabits.length > 0) {
                const topHabit = pendingHabit ?? boundHabits[0]!;
                const stats = habitProgress(topHabit, progressContext, now);
                subtitle = pendingHabit
                  ? `今日待完成：${str(pendingHabit, "name")}${stats.currentStreak > 0 ? ` · 已连续 ${stats.currentStreak} 天` : ""}`
                  : `今日已达标${stats.currentStreak > 0 ? ` · 连续 ${stats.currentStreak} 天` : ""}`;
              } else {
                subtitle = "点开记录推进或绑定习惯";
              }
            }
          }

          const habitIsQty =
            pendingHabit &&
            String(
              habitRule(pendingHabit, day, habitAll)?.data.kind ??
                pendingHabit.data.kind,
            ) === "quantity";

          return (
            <div
              className={"home-focus-card" + (isRunningThis ? " running" : "")}
              key={focus.id}
            >
              <div className="home-focus-card-top">
                <button
                  type="button"
                  className="home-focus-main"
                  onClick={() => openFocus(focus.id)}
                >
                  <span className="home-focus-title-row">
                    <span className="home-focus-title">{str(focus, "title")}</span>
                    <span className={"home-focus-kind" + (badgeOverdue ? " overdue" : "")}>
                      {badge}
                    </span>
                  </span>
                  <span
                    className={
                      "home-focus-next" + (!nextAction ? " muted" : "")
                    }
                  >
                    {subtitle}
                  </span>
                </button>
                {isRunningThis && running ? (
                  <button
                    type="button"
                    className="home-focus-action primary"
                    onClick={() =>
                      perform(
                        controlSession(
                          running,
                          running.data.status === "running" ? "pause" : "resume",
                        ),
                      )
                    }
                  >
                    <Timer session={running} />
                  </button>
                ) : pendingHabit ? (
                  <button
                    type="button"
                    className="home-focus-action"
                    disabled={busyId === focus.id}
                    onClick={() => {
                      const targetHabit = pendingHabit!;
                      setBusyId(focus.id);
                      perform(
                        quickHabitCheck(targetHabit).finally(() =>
                          setBusyId(undefined),
                        ),
                      );
                    }}
                  >
                    {habitIsQty
                      ? `+1/${habitTarget(habitRule(pendingHabit, day, habitAll))}`
                      : "打卡"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="home-focus-action"
                    disabled={Boolean(running) || busyId === focus.id}
                    onClick={() => {
                      setBusyId(focus.id);
                      perform(
                        quickStartTimer(focus).finally(() =>
                          setBusyId(undefined),
                        ),
                      );
                    }}
                  >
                    <Icon name="practice" size={13} />
                    推进
                  </button>
                )}
              </div>
              <div className="home-focus-foot">
                <span className={"home-focus-bar" + (ratio >= 1 ? " done" : "")}>
                  <i style={{ width: `${Math.round(Math.min(1, ratio) * 100)}%` }} />
                </span>
                {meta && <span className="home-focus-meta">{meta}</span>}
              </div>
            </div>
          );
        })}
      </div>
      {activeFocuses.length > 5 && (
        <button
          type="button"
          className="home-task-more"
          onClick={() => openFocus()}
        >
          查看全部 {activeFocuses.length} 项当下焦点
          <Icon name="arrow" size={13} />
        </button>
      )}
    </div>
  );
}
