import React, { useEffect, useMemo, useState } from "react";
import {
  focusAcceptanceItems,
  focusTimeSummary,
  habitProgress,
  longFocusProgress,
  reconcileAcceptanceItems,
  resolveAchievementProgress,
  shortFocusProgress,
  type CadencePeriod,
  type CadenceUnit,
  type FocusProgressContext,
} from "../../../../modules/focus/index.ts";
import { taskOverdueDays } from "../../../../modules/tasks/index.ts";
import {
  put,
  remove,
  saveEdit,
  useEntities,
  type Data,
  type Entity,
} from "../data/entities.ts";
import { enqueue, useTasks, type Task } from "../data/tasks.ts";
import { Icon } from "../ui/Icon.tsx";
import {
  Empty,
  Heading,
  Panel,
  arr,
  num,
  perform,
  str,
  today,
  usePreference,
} from "../ui/shared.tsx";
import { HabitRow } from "./Habits.tsx";
import { controlSession, Timer } from "./PracticeTimer.tsx";
import "./focus.css";

type FocusTab = "active" | "paused" | "done";
type FocusKind = "short" | "long";
type FocusStatus = "active" | "paused" | "completed" | "archived";

const STATUS_LABELS: Record<FocusStatus, string> = {
  active: "进行中",
  paused: "暂缓/储备",
  completed: "已验收",
  archived: "已归档",
};

function formatDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins <= 0) return "0m";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

function daysUntil(targetDate: string, todayKey: string): number {
  return Math.round(
    (Date.parse(targetDate + "T00:00:00Z") - Date.parse(todayKey + "T00:00:00Z")) /
      86_400_000,
  );
}

function formatCadenceNum(value: number, unit: CadenceUnit): string {
  if (unit === "minutes") {
    return value >= 60
      ? `${(value / 60).toFixed(value % 60 === 0 ? 0 : 1)} 小时`
      : `${Math.round(value)} 分钟`;
  }
  const n = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return unit === "times" ? `${n} 次` : n;
}

export function Focus({
  initialFocusId,
  onConsumeInitial,
}: {
  initialFocusId?: string;
  onConsumeInitial?: () => void;
}) {
  const { entities: focuses } = useEntities("focus");
  const { entities: domains } = useEntities("domain");
  const { entities: activities } = useEntities("activity");
  const { entities: habits } = useEntities("habit");
  const { entities: habitRules } = useEntities("habitRule");
  const { entities: habitLogs } = useEntities("habitLog");
  const { entities: achievements } = useEntities("achievement");
  const { entities: sessions } = useEntities("session");
  const { entities: progressLogs } = useEntities("progress");
  const { tasks } = useTasks();

  const [tab, setTab] = useState<FocusTab>("active");
  const [selectedId, setSelectedId] = usePreference<string>("focus-selected", "");
  const [editor, setEditor] = useState<{
    open: boolean;
    editing?: Entity<"focus">;
    defaultKind?: FocusKind;
  }>({ open: false });
  const [nextDraft, setNextDraft] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [linkTaskId, setLinkTaskId] = useState("");
  const [progressDraft, setProgressDraft] = useState("");
  const [pickingDomainFor, setPickingDomainFor] = useState<"timer" | "progress" | null>(
    null,
  );
  const [chosenDomainId, setChosenDomainId] = useState("");
  const [deleteError, setDeleteError] = useState("");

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

  useEffect(() => {
    if (!initialFocusId) return;
    const found = focuses.find((f) => f.id === initialFocusId);
    if (found) {
      setSelectedId(found.id);
      const st = str(found, "status", "active");
      setTab(st === "active" ? "active" : st === "paused" ? "paused" : "done");
      onConsumeInitial?.();
    }
  }, [initialFocusId, focuses, onConsumeInitial, setSelectedId]);

  const sortedFocuses = useMemo(
    () =>
      [...focuses].sort(
        (a, b) =>
          num(a, "order") - num(b, "order") ||
          b.updatedAt.localeCompare(a.updatedAt),
      ),
    [focuses],
  );

  const activeCount = useMemo(
    () => sortedFocuses.filter((f) => f.data.status === "active").length,
    [sortedFocuses],
  );

  const visibleFocuses = useMemo(() => {
    return sortedFocuses.filter((f) => {
      const st = str(f, "status", "active");
      if (tab === "active") return st === "active";
      if (tab === "paused") return st === "paused";
      return st === "completed" || st === "archived";
    });
  }, [sortedFocuses, tab]);

  const current =
    visibleFocuses.find((f) => f.id === selectedId) ??
    sortedFocuses.find((f) => f.id === selectedId && tab === "active" && f.data.status === "active") ??
    visibleFocuses[0];

  useEffect(() => {
    setNextDraft(current ? str(current, "nextAction") : "");
    setDeleteError("");
    setPickingDomainFor(null);
  }, [current?.id, current?.version]);

  const running = useMemo(
    () =>
      sessions.find(
        (s) => s.data.status === "running" || s.data.status === "paused",
      ),
    [sessions],
  );

  const linkedTasks = useMemo(() => {
    if (!current) return [];
    return tasks
      .filter((t) => t.focusId === current.id && t.status !== "discarded")
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
        return a.title.localeCompare(b.title, "zh-CN");
      });
  }, [tasks, current]);

  const unlinkedPendingTasks = useMemo(
    () => tasks.filter((t) => t.status === "pending" && !t.focusId),
    [tasks],
  );

  const linkedHabits = useMemo(() => {
    if (!current) return [];
    return arr(current, "habitIds")
      .map((id) => habits.find((h) => h.id === id))
      .filter((h): h is Entity<"habit"> => Boolean(h));
  }, [current, habits]);

  const linkedAchievements = useMemo(() => {
    if (!current) return [];
    const ids = new Set(arr(current, "achievementIds"));
    return achievements.filter(
      (a) => ids.has(a.id) || a.data.sourceFocusId === current.id,
    );
  }, [current, achievements]);

  const focusProgressLogs = useMemo(() => {
    if (!current) return [];
    return progressLogs
      .filter((p) => p.data.focusId === current.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [progressLogs, current]);

  async function saveNextAction() {
    if (!current) return;
    const clean = nextDraft.trim();
    if (clean === str(current, "nextAction").trim()) return;
    const next: Data = { ...current.data };
    if (clean) next.nextAction = clean;
    else delete next.nextAction;
    await saveEdit("focus", current.id, current.data, next);
  }

  async function updateStatus(nextStatus: FocusStatus) {
    if (!current || current.data.status === nextStatus) return;
    const next: Data = { ...current.data, status: nextStatus };
    if (nextStatus === "completed" && !next.completedAt) {
      next.completedAt = day;
    } else if (nextStatus !== "completed") {
      delete next.completedAt;
    }
    await saveEdit("focus", current.id, current.data, next);
  }

  async function toggleAcceptance(itemId: string) {
    if (!current) return;
    const existing = arr(current, "checkedAcceptanceIds");
    const nextChecked = existing.includes(itemId)
      ? existing.filter((id) => id !== itemId)
      : [...existing, itemId];
    await saveEdit("focus", current.id, current.data, {
      ...current.data,
      checkedAcceptanceIds: nextChecked,
    });
  }

  async function addFocusTask() {
    if (!current || !taskDraft.trim()) return;
    await enqueue(
      "create",
      crypto.randomUUID(),
      taskDraft.trim(),
      { kind: "recent" },
      { focusId: current.id },
    );
    setTaskDraft("");
  }

  async function linkExistingTask() {
    if (!current || !linkTaskId) return;
    await enqueue("edit", linkTaskId, undefined, undefined, {
      focusId: current.id,
    });
    setLinkTaskId("");
  }

  async function unlinkTask(task: Task) {
    await enqueue("edit", task.id, undefined, undefined, { focusId: null });
  }

  async function startTimerWithDomain(domainId: string) {
    if (!current || running) return;
    if (!current.data.domainId) {
      await saveEdit("focus", current.id, current.data, {
        ...current.data,
        domainId,
      });
    }
    const ts = new Date().toISOString();
    await put("session", {
      domainId,
      ...(current.data.activityId && current.data.domainId === domainId
        ? { activityId: str(current, "activityId") }
        : {}),
      focusId: current.id,
      title: str(current, "title").slice(0, 500),
      day,
      startedAt: ts,
      runningSince: ts,
      elapsedSeconds: 0,
      segments: [],
      status: "running",
      manual: false,
    });
    setPickingDomainFor(null);
  }

  async function handleStartTimer() {
    if (!current || running) return;
    const domainId = str(current, "domainId");
    if (domainId) {
      await startTimerWithDomain(domainId);
      return;
    }
    if (domains.length === 1) {
      await startTimerWithDomain(domains[0]!.id);
      return;
    }
    setChosenDomainId(domains[0]?.id ?? "");
    setPickingDomainFor("timer");
  }

  async function saveProgressWithDomain(domainId: string) {
    if (!current || !progressDraft.trim()) return;
    if (!current.data.domainId) {
      await saveEdit("focus", current.id, current.data, {
        ...current.data,
        domainId,
      });
    }
    await put("progress", {
      domainId,
      ...(current.data.activityId && current.data.domainId === domainId
        ? { activityId: str(current, "activityId") }
        : {}),
      focusId: current.id,
      day,
      body: progressDraft.trim(),
    });
    setProgressDraft("");
    setPickingDomainFor(null);
  }

  async function handleAddProgress() {
    if (!current || !progressDraft.trim()) return;
    const domainId = str(current, "domainId");
    if (domainId) {
      await saveProgressWithDomain(domainId);
      return;
    }
    if (domains.length === 1) {
      await saveProgressWithDomain(domains[0]!.id);
      return;
    }
    setChosenDomainId(domains[0]?.id ?? "");
    setPickingDomainFor("progress");
  }

  async function claimAchievement(ach: Entity<"achievement">, targetValue: number) {
    await saveEdit("achievement", ach.id, ach.data, {
      ...ach.data,
      completed: true,
      completedAt: day,
      current: Math.max(targetValue, num(ach, "target", 1)),
    });
  }

  async function handleDelete() {
    if (!current) return;
    setDeleteError("");
    try {
      await remove(current);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("FOCUS_IN_USE")) {
        setDeleteError(
          "该焦点仍有关联的任务、计时、进展或成就，无法直接删除，建议改为「已归档」保留历史记录。",
        );
      } else {
        setDeleteError(msg || "删除失败，请重试");
      }
    }
  }

  function renderFocusCard(item: Entity<"focus">) {
    const isShort = item.data.kind === "short";
    let badge = isShort ? "短期" : "长期";
    let overdue = false;
    let ratio = 0;
    if (isShort) {
      const prog = shortFocusProgress(item, tasks);
      ratio = prog.ratio;
      const target = str(item, "targetDate");
      if (item.data.status === "completed") {
        badge = "已验收";
      } else if (target) {
        const diff = daysUntil(target, day);
        if (diff < 0) {
          badge = `晚了 ${-diff} 天`;
          overdue = true;
        } else if (diff === 0) {
          badge = "今日验收";
        } else {
          badge = `剩 ${diff} 天`;
        }
      } else if (prog.target > 0) {
        badge = `${prog.current}/${prog.target}`;
      }
    } else {
      const prog = longFocusProgress(item, progressContext);
      ratio = prog.ratio;
      const p = prog.period === "month" ? "月" : "周";
      badge =
        prog.target > 0
          ? `${p} ${formatCadenceNum(prog.current, prog.unit)} / ${formatCadenceNum(prog.target, prog.unit)}`
          : `${p} ${formatCadenceNum(prog.current, prog.unit)}`;
    }
    const sub =
      str(item, "nextAction").trim() ||
      str(item, "acceptanceCriteria").trim() ||
      str(item, "summary").trim() ||
      (isShort ? "短期阶段战役" : "长期持续主线");
    return (
      <button
        type="button"
        key={item.id}
        className={"focus-item" + (current?.id === item.id ? " selected" : "")}
        onClick={() => setSelectedId(item.id)}
      >
        <div className="focus-item-top">
          <span className="focus-item-title">{str(item, "title")}</span>
          <span className={"focus-item-badge" + (overdue ? " overdue" : "")}>
            {badge}
          </span>
        </div>
        <span className="focus-item-sub">{sub}</span>
        <span className={"focus-item-bar" + (ratio >= 1 ? " done" : "")}>
          <i style={{ width: `${Math.round(Math.min(1, ratio) * 100)}%` }} />
        </span>
      </button>
    );
  }

  const shortVisible = visibleFocuses.filter((f) => f.data.kind === "short");
  const longVisible = visibleFocuses.filter((f) => f.data.kind === "long");

  const shortProg =
    current && current.data.kind === "short"
      ? shortFocusProgress(current, tasks)
      : null;
  const longProg =
    current && current.data.kind === "long"
      ? longFocusProgress(current, progressContext)
      : null;
  const timeStats = current ? focusTimeSummary(current.id, progressContext) : null;
  const acceptanceList = current ? focusAcceptanceItems(current.data) : [];
  const checkedIds = new Set(current ? arr(current, "checkedAcceptanceIds") : []);
  const allAcceptanceChecked =
    acceptanceList.length > 0 &&
    acceptanceList.every((item) => checkedIds.has(item.id));
  const isRunningCurrent = current && running?.data.focusId === current.id;

  return (
    <div className="focus-page">
      <Heading
        eyebrow="FOCUS · CURRENT CHAPTER"
        title="当下焦点"
        description="把这一阶段真正专注的 3–5 件事收拢到一处，明确下一步、验收标准与周期节奏。"
      >
        <button
          type="button"
          onClick={() => setEditor({ open: true, defaultKind: "long" })}
        >
          ＋ 长期主线
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => setEditor({ open: true, defaultKind: "short" })}
        >
          ＋ 短期战役
        </button>
      </Heading>

      <div className="focus-columns">
        <Panel
          title="焦点清单"
          aside={<small className="mono">进行中 {activeCount}</small>}
        >
          <div className="focus-list-head">
            <div className="segmented">
              {(
                [
                  ["active", "进行中"],
                  ["paused", "暂缓储备"],
                  ["done", "已完成"],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  className={tab === key ? "active" : ""}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {tab === "active" && activeCount > 5 && (
              <div className="focus-cap-hint">
                当前有 {activeCount} 项进行中，建议聚焦 3–5 项，其余可先放入「暂缓储备」。
              </div>
            )}
          </div>

          {visibleFocuses.length === 0 ? (
            <Empty
              text={
                tab === "active"
                  ? "还没有进行中的当下焦点，先立下一件短期战役或长期主线。"
                  : tab === "paused"
                    ? "没有暂缓或储备中的焦点。"
                    : "还没有已验收或归档的焦点。"
              }
            />
          ) : tab === "active" ? (
            <>
              {shortVisible.length > 0 && (
                <div className="focus-group">
                  <div className="focus-group-label">
                    <span>短期战役</span>
                    <small>{shortVisible.length}</small>
                  </div>
                  {shortVisible.map(renderFocusCard)}
                </div>
              )}
              {longVisible.length > 0 && (
                <div className="focus-group">
                  <div className="focus-group-label">
                    <span>长期主线</span>
                    <small>{longVisible.length}</small>
                  </div>
                  {longVisible.map(renderFocusCard)}
                </div>
              )}
            </>
          ) : (
            <div className="focus-group">{visibleFocuses.map(renderFocusCard)}</div>
          )}
        </Panel>

        <Panel
          title={current ? str(current, "title") : "选择一项当下焦点"}
          aside={
            current ? (
              <div>
                <select
                  aria-label="焦点状态"
                  value={str(current, "status", "active")}
                  onChange={(e) =>
                    perform(updateStatus(e.target.value as FocusStatus))
                  }
                >
                  {(Object.keys(STATUS_LABELS) as FocusStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setEditor({ open: true, editing: current })}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="muted"
                  onClick={() => perform(handleDelete())}
                >
                  删除
                </button>
              </div>
            ) : undefined
          }
        >
          {!current ? (
            <Empty text="从左侧选择一项当下焦点，或点右上角新建。" />
          ) : (
            <div className="focus-detail-body">
              {deleteError && (
                <div className="focus-archive-hint" role="alert">
                  <span>{deleteError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError("");
                      perform(updateStatus("archived"));
                    }}
                  >
                    改为已归档
                  </button>
                </div>
              )}

              {/* Hero: status, nextAction, timer & completion */}
              <div className="focus-hero">
                <div className="focus-hero-meta">
                  <span className="pill">
                    {current.data.kind === "short" ? "短期战役" : "长期主线"}
                  </span>
                  {current.data.targetDate && (
                    <span className="mono">
                      目标日 {str(current, "targetDate")}
                    </span>
                  )}
                  {current.data.completedAt && (
                    <span className="mono">
                      验收于 {str(current, "completedAt")}
                    </span>
                  )}
                  {current.data.domainId && (
                    <span>
                      领域：
                      {str(
                        domains.find((d) => d.id === current.data.domainId),
                        "name",
                      )}
                    </span>
                  )}
                </div>

                {str(current, "summary").trim() && (
                  <p className="focus-hero-summary">
                    {str(current, "summary")}
                  </p>
                )}

                <div className="focus-next-row">
                  <span className="focus-next-label">此刻下一步</span>
                  <input
                    className="focus-next-input"
                    aria-label="此刻下一步"
                    placeholder="写下下一分钟最具体的一步…"
                    value={nextDraft}
                    onChange={(e) => setNextDraft(e.target.value)}
                    onBlur={() => perform(saveNextAction())}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.currentTarget.blur();
                      }
                    }}
                  />
                </div>

                <div className="focus-hero-actions">
                  {isRunningCurrent && running ? (
                    <>
                      <span className="focus-timer-live">
                        <Timer session={running} />
                      </span>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          perform(
                            controlSession(
                              running,
                              running.data.status === "running"
                                ? "pause"
                                : "resume",
                            ),
                          )
                        }
                      >
                        {running.data.status === "running" ? "暂停" : "继续"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          perform(controlSession(running, "finish"))
                        }
                      >
                        结束计时
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="primary"
                      disabled={Boolean(running)}
                      onClick={() => perform(handleStartTimer())}
                    >
                      <Icon name="practice" size={14} />
                      开始推进
                    </button>
                  )}

                  {current.data.kind === "short" &&
                    current.data.status !== "completed" && (
                      <button
                        type="button"
                        onClick={() => perform(updateStatus("completed"))}
                      >
                        <Icon name="check" size={14} />
                        验收完成
                      </button>
                    )}
                </div>

                {pickingDomainFor && (
                  <div className="focus-domain-prompt">
                    <span>
                      {domains.length === 0
                        ? "请先在「个人推进台」创建一个领域，再开始计时或记进展。"
                        : "请先为该焦点选一个推进归属领域（仅需选一次）："}
                    </span>
                    {domains.length > 0 && (
                      <>
                        <select
                          aria-label="选择推进领域"
                          value={chosenDomainId}
                          onChange={(e) => setChosenDomainId(e.target.value)}
                        >
                          {domains.map((d) => (
                            <option key={d.id} value={d.id}>
                              {str(d, "name")}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="primary"
                          disabled={!chosenDomainId}
                          onClick={() =>
                            perform(
                              pickingDomainFor === "timer"
                                ? startTimerWithDomain(chosenDomainId)
                                : saveProgressWithDomain(chosenDomainId),
                            )
                          }
                        >
                          确认并继续
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setPickingDomainFor(null)}
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>

              {/* Short Focus: Acceptance Criteria & Checklist */}
              {current.data.kind === "short" && shortProg && (
                <section className="focus-section">
                  <div className="focus-section-head">
                    <h3>验收标准与进度</h3>
                    <small>
                      总进度 {Math.round(shortProg.ratio * 100)}%（验收{" "}
                      {shortProg.acceptance.current}/{shortProg.acceptance.target} ·
                      任务 {shortProg.tasks.current}/{shortProg.tasks.target}）
                    </small>
                  </div>
                  <span
                    className={
                      "focus-item-bar" + (shortProg.ratio >= 1 ? " done" : "")
                    }
                  >
                    <i
                      style={{
                        width: `${Math.round(shortProg.ratio * 100)}%`,
                      }}
                    />
                  </span>
                  {str(current, "acceptanceCriteria").trim() && (
                    <div className="focus-criteria-box">
                      {str(current, "acceptanceCriteria")}
                    </div>
                  )}
                  {acceptanceList.length > 0 ? (
                    <div className="focus-check-list">
                      {acceptanceList.map((item) => {
                        const checked = checkedIds.has(item.id);
                        return (
                          <button
                            type="button"
                            key={item.id}
                            className={
                              "focus-check-row" + (checked ? " done" : "")
                            }
                            onClick={() => perform(toggleAcceptance(item.id))}
                          >
                            <span className="focus-check-dot">
                              {checked && <Icon name="check" size={11} />}
                            </span>
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    !str(current, "acceptanceCriteria").trim() && (
                      <small style={{ color: "var(--text-3)" }}>
                        点右上角「编辑」可补充最终验收说明和可勾选验收清单。
                      </small>
                    )
                  )}
                  {allAcceptanceChecked && current.data.status !== "completed" && (
                    <div className="focus-ready-banner">
                      <span>全部验收清单已勾完！</span>
                      <button
                        type="button"
                        className="focus-ach-claim"
                        onClick={() => perform(updateStatus("completed"))}
                      >
                        确认验收完成
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Long Focus: Cadence & Habits */}
              {(current.data.kind === "long" || linkedHabits.length > 0) && (
                <section className="focus-section">
                  <div className="focus-section-head">
                    <h3>阶段节奏与绑定习惯</h3>
                    {longProg && (
                      <small>
                        {longProg.period === "month" ? "本月" : "本周"}{" "}
                        {formatCadenceNum(longProg.current, longProg.unit)}
                        {longProg.target > 0
                          ? ` / ${formatCadenceNum(longProg.target, longProg.unit)}`
                          : ""}
                      </small>
                    )}
                  </div>
                  {longProg && longProg.target > 0 && (
                    <span
                      className={
                        "focus-item-bar" + (longProg.ratio >= 1 ? " done" : "")
                      }
                    >
                      <i
                        style={{
                          width: `${Math.round(Math.min(1, longProg.ratio) * 100)}%`,
                        }}
                      />
                    </span>
                  )}
                  {linkedHabits.length > 0 ? (
                    linkedHabits.map((h) => {
                      const stats = habitProgress(h, progressContext, now);
                      return (
                        <div key={h.id}>
                          <HabitRow habit={h} day={day} all={habitAll} />
                          <small
                            className="mono"
                            style={{
                              color: "var(--text-3)",
                              paddingLeft: 32,
                              display: "block",
                              marginTop: -4,
                              marginBottom: 6,
                            }}
                          >
                            当前连续 {stats.currentStreak} 天 · 今年达标{" "}
                            {stats.annualCompletedDays} 天
                          </small>
                        </div>
                      );
                    })
                  ) : (
                    <small style={{ color: "var(--text-3)" }}>
                      点右上角「编辑」绑定已有习惯（如跑步、阅读），即可在此原地打卡并自动统计周期节奏。
                    </small>
                  )}
                </section>
              )}

              {/* Linked Tasks */}
              <section className="focus-section">
                <div className="focus-section-head">
                  <h3>关联任务</h3>
                  <small>
                    {linkedTasks.filter((t) => t.status === "completed").length}/
                    {linkedTasks.length}
                  </small>
                </div>
                {linkedTasks.length > 0 && (
                  <div>
                    {linkedTasks.map((t) => {
                      const done = t.status === "completed";
                      const late = taskOverdueDays(t, day);
                      return (
                        <div className="focus-task-row" key={t.id}>
                          <button
                            type="button"
                            className={
                              "focus-task-check" + (done ? " done" : "")
                            }
                            aria-label={(done ? "恢复 " : "完成 ") + t.title}
                            onClick={() =>
                              perform(
                                enqueue(done ? "reopen" : "complete", t.id),
                              )
                            }
                          >
                            <Icon name="check" size={11} />
                          </button>
                          <span
                            className={
                              "focus-task-title" + (done ? " done" : "")
                            }
                          >
                            {t.title}
                          </span>
                          {late > 0 && (
                            <span className="focus-task-late">
                              晚了 {late} 天
                            </span>
                          )}
                          <button
                            type="button"
                            className="ghost"
                            title="移出该焦点"
                            onClick={() => perform(unlinkTask(t))}
                          >
                            <Icon name="close" size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="focus-inline-add">
                  <input
                    aria-label="拆解新任务"
                    placeholder="＋ 原地拆解一个具体任务，按回车添加…"
                    value={taskDraft}
                    onChange={(e) => setTaskDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        perform(addFocusTask());
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!taskDraft.trim()}
                    onClick={() => perform(addFocusTask())}
                  >
                    添加
                  </button>
                </div>
                {unlinkedPendingTasks.length > 0 && (
                  <div className="focus-inline-add">
                    <select
                      aria-label="挂接已有任务"
                      value={linkTaskId}
                      onChange={(e) => setLinkTaskId(e.target.value)}
                    >
                      <option value="">挂接一条已有待办任务…</option>
                      {unlinkedPendingTasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!linkTaskId}
                      onClick={() => perform(linkExistingTask())}
                    >
                      挂接
                    </button>
                  </div>
                )}
              </section>

              {/* Linked Achievements */}
              <section className="focus-section">
                <div className="focus-section-head">
                  <h3>关联成就</h3>
                  <small>{linkedAchievements.length} 项</small>
                </div>
                {linkedAchievements.length > 0 ? (
                  <div className="focus-ach-list">
                    {linkedAchievements.map((ach) => {
                      const prog = resolveAchievementProgress(
                        ach.data,
                        progressContext,
                      );
                      return (
                        <div
                          key={ach.id}
                          className={
                            "focus-ach-card" + (prog.readyToClaim ? " ready" : "")
                          }
                        >
                          <div className="focus-ach-top">
                            <strong>{str(ach, "title")}</strong>
                            {prog.readyToClaim ? (
                              <button
                                type="button"
                                className="focus-ach-claim"
                                onClick={() =>
                                  perform(claimAchievement(ach, prog.target))
                                }
                              >
                                已达标 · 点击达成
                              </button>
                            ) : ach.data.completed ? (
                              <span className="pill">已达成</span>
                            ) : (
                              <small className="mono">
                                {Number.isInteger(prog.current)
                                  ? prog.current
                                  : prog.current.toFixed(1)}
                                /{prog.target} {str(ach, "unit")}
                              </small>
                            )}
                          </div>
                          <span
                            className={
                              "focus-item-bar" +
                              (ach.data.completed || prog.readyToClaim
                                ? " done"
                                : "")
                            }
                          >
                            <i
                              style={{
                                width: `${Math.round(prog.ratio * 100)}%`,
                              }}
                            />
                          </span>
                          {prog.autoSynced && prog.sourceLabel && (
                            <small style={{ color: "var(--text-3)" }}>
                              自动同步 · {prog.sourceLabel}
                            </small>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <small style={{ color: "var(--text-3)" }}>
                    可在「编辑」中绑定年度/人生成就，或在成就页将进度来源设为当前焦点。
                  </small>
                )}
              </section>

              {/* Time & Progress logs */}
              <section className="focus-section">
                <div className="focus-section-head">
                  <h3>投入时长与阶段进展</h3>
                </div>
                {timeStats && (
                  <div className="focus-time-stats">
                    <div className="focus-time-stat">
                      <span>本周投入</span>
                      <strong>{formatDuration(timeStats.weekSeconds)}</strong>
                    </div>
                    <div className="focus-time-stat">
                      <span>本月投入</span>
                      <strong>{formatDuration(timeStats.monthSeconds)}</strong>
                    </div>
                    <div className="focus-time-stat">
                      <span>累计投入</span>
                      <strong>{formatDuration(timeStats.totalSeconds)}</strong>
                    </div>
                  </div>
                )}
                <div className="focus-inline-add">
                  <input
                    aria-label="记录阶段进展"
                    placeholder="记一句今天在这条主线上的推进结论…"
                    value={progressDraft}
                    onChange={(e) => setProgressDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        perform(handleAddProgress());
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!progressDraft.trim()}
                    onClick={() => perform(handleAddProgress())}
                  >
                    记进展
                  </button>
                </div>
                {focusProgressLogs.length > 0 && (
                  <div className="focus-progress-list">
                    {focusProgressLogs.slice(0, 8).map((log) => (
                      <div className="focus-progress-item" key={log.id}>
                        <small>{str(log, "day")}</small>
                        <span className="selectable-text">{str(log, "body")}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </Panel>
      </div>

      {editor.open && (
        <FocusEditorModal
          editing={editor.editing}
          defaultKind={editor.defaultKind ?? "short"}
          domains={domains}
          activities={activities}
          habits={habits}
          achievements={achievements}
          onClose={() => setEditor({ open: false })}
          onSaved={(id, status) => {
            setSelectedId(id);
            setTab(
              status === "active"
                ? "active"
                : status === "paused"
                  ? "paused"
                  : "done",
            );
            setEditor({ open: false });
          }}
        />
      )}
    </div>
  );
}

function FocusEditorModal({
  editing,
  defaultKind,
  domains,
  activities,
  habits,
  achievements,
  onClose,
  onSaved,
}: {
  editing?: Entity<"focus">;
  defaultKind: FocusKind;
  domains: Entity<"domain">[];
  activities: Entity<"activity">[];
  habits: Entity<"habit">[];
  achievements: Entity<"achievement">[];
  onClose: () => void;
  onSaved: (id: string, status: FocusStatus) => void;
}) {
  const [kind, setKind] = useState<FocusKind>(
    (editing?.data.kind as FocusKind) ?? defaultKind,
  );
  const [title, setTitle] = useState(editing ? str(editing, "title") : "");
  const [status, setStatus] = useState<FocusStatus>(
    (editing?.data.status as FocusStatus) ?? "active",
  );
  const [nextAction, setNextAction] = useState(
    editing ? str(editing, "nextAction") : "",
  );
  const [summary, setSummary] = useState(
    editing ? str(editing, "summary") : "",
  );
  const [targetDate, setTargetDate] = useState(
    editing ? str(editing, "targetDate") : "",
  );
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(
    editing ? str(editing, "acceptanceCriteria") : "",
  );
  const [acceptanceText, setAcceptanceText] = useState(
    editing ? arr(editing, "acceptanceItems").join("\n") : "",
  );
  const [cadencePeriod, setCadencePeriod] = useState<CadencePeriod>(
    (editing?.data.cadencePeriod as CadencePeriod) ?? "week",
  );
  const [cadenceTarget, setCadenceTarget] = useState(
    editing?.data.cadenceTarget != null ? String(editing.data.cadenceTarget) : "3",
  );
  const [cadenceUnit, setCadenceUnit] = useState<CadenceUnit>(
    (editing?.data.cadenceUnit as CadenceUnit) ?? "times",
  );
  const [domainId, setDomainId] = useState(
    editing ? str(editing, "domainId") : "",
  );
  const [activityId, setActivityId] = useState(
    editing ? str(editing, "activityId") : "",
  );
  const [habitIds, setHabitIds] = useState<string[]>(
    editing ? arr(editing, "habitIds") : [],
  );
  const [achievementIds, setAchievementIds] = useState<string[]>(
    editing ? arr(editing, "achievementIds") : [],
  );
  const [saving, setSaving] = useState(false);

  const filteredActivities = activities.filter(
    (a) => a.data.domainId === domainId && !a.data.archived,
  );

  function toggleId(list: string[], id: string, set: (v: string[]) => void) {
    if (list.includes(id)) set(list.filter((x) => x !== id));
    else if (list.length < 10) set([...list, id]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const next: Data = {
        title: title.trim(),
        kind,
        status,
        order: editing ? num(editing, "order") : 0,
      };
      if (summary.trim()) next.summary = summary.trim();
      if (nextAction.trim()) next.nextAction = nextAction.trim();
      if (status === "completed") {
        next.completedAt = editing?.data.completedAt ?? today();
      }
      if (kind === "short") {
        if (targetDate) next.targetDate = targetDate;
        if (acceptanceCriteria.trim())
          next.acceptanceCriteria = acceptanceCriteria.trim();
        const labels = acceptanceText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        if (labels.length > 0) {
          const ids = reconcileAcceptanceItems(
            labels,
            editing?.data,
            (editing?.version ?? 0) + 1,
          );
          const validIds = new Set(ids);
          const keptChecked = editing
            ? arr(editing, "checkedAcceptanceIds").filter((id) =>
                validIds.has(id),
              )
            : [];
          next.acceptanceItems = labels;
          next.acceptanceIds = ids;
          if (keptChecked.length > 0) next.checkedAcceptanceIds = keptChecked;
        }
      } else {
        next.cadencePeriod = cadencePeriod;
        next.cadenceUnit = cadenceUnit;
        const n = Number(cadenceTarget);
        if (Number.isFinite(n) && n > 0) next.cadenceTarget = n;
      }
      if (domainId) {
        next.domainId = domainId;
        if (
          activityId &&
          filteredActivities.some((a) => a.id === activityId)
        ) {
          next.activityId = activityId;
        }
      }
      if (habitIds.length > 0) next.habitIds = habitIds;
      if (achievementIds.length > 0) next.achievementIds = achievementIds;

      const id = editing
        ? (await saveEdit("focus", editing.id, editing.data, next), editing.id)
        : await put("focus", next);
      onSaved(id, status);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        className="modal focus-modal"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "编辑当下焦点" : "新建当下焦点"}
        onSubmit={(e) => void perform(submit(e))}
      >
        <header>
          <h2>{editing ? "编辑当下焦点" : "新建当下焦点"}</h2>
          <button type="button" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={14} />
          </button>
        </header>

        <div className="segmented">
          <button
            type="button"
            className={kind === "short" ? "active" : ""}
            onClick={() => setKind("short")}
          >
            短期战役（有明确验收结果）
          </button>
          <button
            type="button"
            className={kind === "long" ? "active" : ""}
            onClick={() => setKind("long")}
          >
            长期主线（持续周期节奏）
          </button>
        </div>

        <label>
          名称
          <input
            required
            maxLength={160}
            placeholder={
              kind === "short"
                ? "如：完成 SELF OS 0.4 上线"
                : "如：2026 长期跑步与体能"
            }
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <div className="focus-form-grid">
          <label>
            此刻下一步
            <input
              maxLength={400}
              placeholder="下一分钟具体动哪一步…"
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
            />
          </label>
          <label>
            状态
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as FocusStatus)}
            >
              {(Object.keys(STATUS_LABELS) as FocusStatus[]).map((k) => (
                <option key={k} value={k}>
                  {STATUS_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label>
          阶段意图说明（可选）
          <textarea
            rows={2}
            placeholder="为什么当下要专注这件事？"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>

        {kind === "short" ? (
          <>
            <label>
              目标验收日（可选）
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </label>
            <label>
              最终验收标准（一句话定义做到什么算完）
              <textarea
                rows={2}
                placeholder="如：全量单测通过、真机实测无异常并发布上线"
                value={acceptanceCriteria}
                onChange={(e) => setAcceptanceCriteria(e.target.value)}
              />
            </label>
            <label>
              验收清单（每行一条，详情页可直接打勾）
              <textarea
                rows={3}
                placeholder={"写完核心模块\n跑通端到端测试\n发布上线"}
                value={acceptanceText}
                onChange={(e) => setAcceptanceText(e.target.value)}
              />
            </label>
          </>
        ) : (
          <div className="focus-form-grid">
            <label>
              节奏周期
              <select
                value={cadencePeriod}
                onChange={(e) =>
                  setCadencePeriod(e.target.value as CadencePeriod)
                }
              >
                <option value="week">每周</option>
                <option value="month">每月</option>
              </select>
            </label>
            <label>
              目标量与单位
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={cadenceTarget}
                  onChange={(e) => setCadenceTarget(e.target.value)}
                />
                <select
                  value={cadenceUnit}
                  onChange={(e) => setCadenceUnit(e.target.value as CadenceUnit)}
                >
                  <option value="times">次（习惯达标）</option>
                  <option value="minutes">分钟（推进时长）</option>
                  <option value="value">数值（习惯累计量）</option>
                </select>
              </div>
            </label>
          </div>
        )}

        <div className="focus-form-grid">
          <label>
            关联推进领域（可选，一键计时用）
            <select
              value={domainId}
              onChange={(e) => {
                setDomainId(e.target.value);
                setActivityId("");
              }}
            >
              <option value="">暂不绑定领域</option>
              {domains.map((d) => (
                <option key={d.id} value={d.id}>
                  {str(d, "name")}
                </option>
              ))}
            </select>
          </label>
          <label>
            关联子领域（可选）
            <select
              value={activityId}
              disabled={!domainId}
              onChange={(e) => setActivityId(e.target.value)}
            >
              <option value="">直接归属领域</option>
              {filteredActivities.map((a) => (
                <option key={a.id} value={a.id}>
                  {str(a, "name")}
                </option>
              ))}
            </select>
          </label>
        </div>

        {habits.length > 0 && (
          <div>
            <small style={{ color: "var(--text-3)", display: "block", marginBottom: 6 }}>
              绑定习惯（最多 10 项，可直接原地打卡）
            </small>
            <div className="focus-chip-grid">
              {habits
                .filter((h) => h.data.status !== "archived")
                .map((h) => (
                  <button
                    type="button"
                    key={h.id}
                    className={
                      "focus-chip" + (habitIds.includes(h.id) ? " selected" : "")
                    }
                    onClick={() => toggleId(habitIds, h.id, setHabitIds)}
                  >
                    {str(h, "name")}
                  </button>
                ))}
            </div>
          </div>
        )}

        {achievements.length > 0 && (
          <div>
            <small style={{ color: "var(--text-3)", display: "block", marginBottom: 6 }}>
              绑定年度 / 人生成就（最多 10 项）
            </small>
            <div className="focus-chip-grid">
              {achievements.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className={
                    "focus-chip" +
                    (achievementIds.includes(a.id) ? " selected" : "")
                  }
                  onClick={() =>
                    toggleId(achievementIds, a.id, setAchievementIds)
                  }
                >
                  {str(a, "title")}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="form-actions">
          <button type="button" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={saving || !title.trim()}
          >
            {saving ? "保存中…" : "保存焦点"}
          </button>
        </div>
      </form>
    </div>
  );
}
