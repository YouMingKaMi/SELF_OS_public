import React, { useEffect, useMemo, useState } from "react";
import {
  focusAcceptanceItems,
  focusBusinessDay,
  focusTimeSummary,
  habitProgress,
  longFocusProgress,
  reconcileAcceptanceItems,
  resolveAchievementProgress,
  shortFocusProgress,
  type CadencePeriod,
  type CadenceUnit,
  type FocusProgressContext,
} from "../../../../../modules/focus/index.ts";
import {
  put,
  remove,
  saveEdit,
  settle,
  synchronize,
  useEntities,
  usePending,
  type AnyEntity,
  type Data,
  type Entity,
  type EntityData,
} from "../../data/entities.ts";
import {
  enqueue as enqueueTask,
  taskBlockers,
  useTasks,
  type Task,
} from "../../data/tasks.ts";
import { Icon } from "../../ui/Icon.tsx";
import { perform, str, today } from "../../ui/shared.tsx";
import { startPracticeSession } from "../PracticeTimer.tsx";
import { Timer, controlSession } from "../PracticeTimer.tsx";
import { MobileHabitLine } from "./MobileHabits.tsx";
import {
  InkActionSheet,
  InkCard,
  InkComposer,
  InkEmpty,
  InkHairline,
  InkMeter,
  InkNavIcon,
  InkNavText,
  InkRing,
  InkScreen,
  InkSearch,
  InkSectionLabel,
  InkSegmented,
  InkSheet,
  InkStatRow,
  MobileSubPage,
  MobileToolbar,
  formatSpan,
  shortDate,
  type ActionSheetItem,
} from "./MobileKit.tsx";
import "./mobile-focus.css";

type FocusTab = "active" | "paused" | "completed";
type FocusKind = EntityData<"focus">["kind"];
type FocusStatus = EntityData<"focus">["status"];

const STATUS_LABELS: Record<FocusStatus, string> = {
  active: "进行中",
  paused: "储备",
  completed: "已完成",
  archived: "已归档",
};

const CADENCE_UNIT_LABELS: Record<CadenceUnit, string> = {
  times: "次",
  minutes: "分钟",
  value: "",
};

const REF_TYPE_LABELS: Record<string, string> = {
  task: "任务",
  session: "推进计时",
  progress: "进展记录",
  achievement: "自动成就",
};

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return "0";
  if (Math.abs(v - Math.round(v)) < 1e-6) {
    return String(Math.round(v));
  }
  return String(Math.round(v * 100) / 100);
}

function diffDays(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(toIso + "T00:00:00Z") - Date.parse(fromIso + "T00:00:00Z")) /
      86_400_000,
  );
}

function focusInUseMessage(errorCode?: string): string {
  const ref = errorCode?.split(":")[1] ?? "";
  const label = REF_TYPE_LABELS[ref];
  return label
    ? `该焦点仍被「${label}」引用，无法直接删除，请改为归档以保留历史记录。`
    : "该焦点仍被关联任务、计时、进展或成就引用，无法直接删除，请改为归档以保留历史记录。";
}

function sortFocuses(list: Entity<"focus">[]): Entity<"focus">[] {
  return [...list].sort(
    (a, b) =>
      (a.data.order ?? 0) - (b.data.order ?? 0) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function MobileFocus({
  initialFocusId,
}: { initialFocusId?: string } = {}) {
  const { entities } = useEntities(
    "focus",
    "domain",
    "activity",
    "session",
    "progress",
    "habit",
    "habitRule",
    "habitLog",
    "achievement",
  );
  const { tasks } = useTasks();
  const pending = usePending();

  const [tab, setTab] = useState<FocusTab>("active");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialFocusId ?? null,
  );
  const [now, setNow] = useState(() => Date.now());

  // Sheets & menus
  const [editorState, setEditorState] = useState<{
    open: boolean;
    editing: Entity<"focus"> | null;
  }>({ open: false, editing: null });
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const [confirmDeleteFocus, setConfirmDeleteFocus] =
    useState<Entity<"focus"> | null>(null);
  const [deleteBlockedNotice, setDeleteBlockedNotice] = useState<{
    focus: Entity<"focus">;
    message: string;
  } | null>(null);
  const [domainPicker, setDomainPicker] = useState<{
    focus: Entity<"focus">;
    intent: "session" | "progress";
    pendingProgressBody?: string;
    onProgressSaved?: () => void;
  } | null>(null);
  const [linkTaskOpen, setLinkTaskOpen] = useState(false);

  // Sync with external initialFocusId changes (e.g. deep-link from Home)
  useEffect(() => {
    if (initialFocusId) setSelectedId(initialFocusId);
  }, [initialFocusId]);

  // Narrowed entity collections
  const focuses = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"focus"> => e.type === "focus" && !e.deleted,
      ),
    [entities],
  );
  const domains = useMemo(
    () =>
      entities
        .filter((e): e is Entity<"domain"> => e.type === "domain" && !e.deleted)
        .sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0)),
    [entities],
  );
  const activities = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"activity"> => e.type === "activity" && !e.deleted,
      ),
    [entities],
  );
  const sessions = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"session"> => e.type === "session" && !e.deleted,
      ),
    [entities],
  );
  const progresses = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"progress"> => e.type === "progress" && !e.deleted,
      ),
    [entities],
  );
  const habits = useMemo(
    () =>
      entities
        .filter((e): e is Entity<"habit"> => e.type === "habit" && !e.deleted)
        .sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0)),
    [entities],
  );
  const habitRules = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"habitRule"> => e.type === "habitRule" && !e.deleted,
      ),
    [entities],
  );
  const habitLogs = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"habitLog"> => e.type === "habitLog" && !e.deleted,
      ),
    [entities],
  );
  const achievements = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"achievement"> =>
          e.type === "achievement" && !e.deleted,
      ),
    [entities],
  );

  const runningSession = useMemo(
    () =>
      sessions.find(
        (s) => s.data.status === "running" || s.data.status === "paused",
      ),
    [sessions],
  );

  // Refresh clock periodically while any session is actively ticking
  const hasTickingSession = runningSession?.data.status === "running";
  useEffect(() => {
    if (!hasTickingSession) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [hasTickingSession]);

  const todayKey = focusBusinessDay(now);

  const progressCtx = useMemo<FocusProgressContext>(
    () => ({
      now,
      focuses,
      habits,
      habitRules,
      habitLogs,
      sessions,
    }),
    [now, focuses, habits, habitRules, habitLogs, sessions],
  );

  const habitById = useMemo(
    () => new Map(habits.map((h) => [h.id, h])),
    [habits],
  );
  const domainById = useMemo(
    () => new Map(domains.map((d) => [d.id, d])),
    [domains],
  );
  const activityById = useMemo(
    () => new Map(activities.map((a) => [a.id, a])),
    [activities],
  );
  const focusById = useMemo(
    () => new Map(focuses.map((f) => [f.id, f])),
    [focuses],
  );
  const blockers = useMemo(() => taskBlockers(tasks), [tasks]);

  // Detect server-rejected FOCUS_IN_USE_ARCHIVE_INSTEAD pending deletes
  const deleteInUseErrors = useMemo(
    () =>
      pending.filter(
        (op) =>
          op.entityType === "focus" &&
          op.state === "error" &&
          Boolean(op.error?.startsWith("FOCUS_IN_USE_ARCHIVE_INSTEAD")),
      ),
    [pending],
  );

  // Grouped lists for main screen
  const activeFocuses = useMemo(
    () => sortFocuses(focuses.filter((f) => f.data.status === "active")),
    [focuses],
  );
  const activeShort = useMemo(
    () => activeFocuses.filter((f) => f.data.kind === "short"),
    [activeFocuses],
  );
  const activeLong = useMemo(
    () => activeFocuses.filter((f) => f.data.kind === "long"),
    [activeFocuses],
  );
  const pausedFocuses = useMemo(
    () => sortFocuses(focuses.filter((f) => f.data.status === "paused")),
    [focuses],
  );
  const completedFocuses = useMemo(
    () => sortFocuses(focuses.filter((f) => f.data.status === "completed")),
    [focuses],
  );
  const archivedFocuses = useMemo(
    () => sortFocuses(focuses.filter((f) => f.data.status === "archived")),
    [focuses],
  );

  const selectedFocus = selectedId ? (focusById.get(selectedId) ?? null) : null;

  // Actions
  function openCreate() {
    setEditorState({ open: true, editing: null });
  }

  function openEdit(focus: Entity<"focus">) {
    setEditorState({ open: true, editing: focus });
  }

  async function setFocusStatus(focus: Entity<"focus">, status: FocusStatus) {
    const next: EntityData<"focus"> = {
      ...focus.data,
      status,
    };
    if (status === "completed") {
      next.completedAt = focus.data.completedAt || today();
    } else {
      delete next.completedAt;
    }
    await saveEdit("focus", focus.id, focus.data as Data, next as Data);
  }

  async function startFocusSession(
    focus: Entity<"focus">,
    chosenDomainId?: string,
  ) {
    if (runningSession) return;
    const domainId = chosenDomainId ?? focus.data.domainId;
    if (!domainId || !domainById.has(domainId)) {
      setDomainPicker({ focus, intent: "session" });
      return;
    }
    let validActivityId: string | undefined;
    if (!chosenDomainId && focus.data.activityId) {
      const act = activityById.get(focus.data.activityId);
      if (act && act.data.domainId === domainId) {
        validActivityId = act.id;
      }
    }
    if (chosenDomainId && chosenDomainId !== focus.data.domainId) {
      const next: EntityData<"focus"> = {
        ...focus.data,
        domainId: chosenDomainId,
      };
      delete next.activityId;
      await saveEdit("focus", focus.id, focus.data as Data, next as Data);
    }
    await startPracticeSession(
      {
        domainId,
        ...(validActivityId ? { activityId: validActivityId } : {}),
        focusId: focus.id,
      },
      focus.data.title.slice(0, 500),
    );
    setNow(Date.now());
  }

  async function saveFocusProgress(
    focus: Entity<"focus">,
    body: string,
    chosenDomainId?: string,
    onProgressSaved?: () => void,
  ): Promise<boolean> {
    const clean = body.trim();
    if (!clean) return false;
    const domainId = chosenDomainId ?? focus.data.domainId;
    if (!domainId || !domainById.has(domainId)) {
      setDomainPicker({
        focus,
        intent: "progress",
        pendingProgressBody: clean,
        onProgressSaved,
      });
      return false;
    }
    let validActivityId: string | undefined;
    if (!chosenDomainId && focus.data.activityId) {
      const act = activityById.get(focus.data.activityId);
      if (act && act.data.domainId === domainId) {
        validActivityId = act.id;
      }
    }
    if (chosenDomainId && chosenDomainId !== focus.data.domainId) {
      const next: EntityData<"focus"> = {
        ...focus.data,
        domainId: chosenDomainId,
      };
      delete next.activityId;
      await saveEdit("focus", focus.id, focus.data as Data, next as Data);
    }
    await put("progress", {
      domainId,
      ...(validActivityId ? { activityId: validActivityId } : {}),
      focusId: focus.id,
      day: today(),
      body: clean,
    });
    return true;
  }

  function requestDeleteFocus(focus: Entity<"focus">) {
    const refs: string[] = [];
    if (tasks.some((t) => t.focusId === focus.id)) refs.push("任务");
    if (sessions.some((s) => s.data.focusId === focus.id))
      refs.push("推进计时");
    if (progresses.some((p) => p.data.focusId === focus.id))
      refs.push("进展记录");
    if (achievements.some((a) => a.data.sourceFocusId === focus.id))
      refs.push("自动成就");
    if (refs.length > 0) {
      setDeleteBlockedNotice({
        focus,
        message: `「${focus.data.title}」仍被${refs.join("、")}引用，无法直接删除。建议改为「归档」，以保留历史记录。`,
      });
      return;
    }
    setConfirmDeleteFocus(focus);
  }

  async function executeDeleteFocus(focus: Entity<"focus">) {
    try {
      await remove({ type: "focus", id: focus.id });
      void synchronize();
      setSelectedId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("FOCUS_IN_USE_ARCHIVE_INSTEAD")) {
        setDeleteBlockedNotice({
          focus,
          message: focusInUseMessage(msg),
        });
        return;
      }
      throw err;
    }
  }

  function renderFocusRow(focus: Entity<"focus">, showKindTag = false) {
    const isShort = focus.data.kind === "short";
    const isThisSession = runningSession?.data.focusId === focus.id;
    const isThisRunning =
      isThisSession && runningSession?.data.status === "running";
    const isDone = focus.data.status === "completed";
    const isArchived = focus.data.status === "archived";

    let badge = "";
    let badgeTone: "" | "warn" | "danger" | "live" = "";
    let subtitle = "";
    let ratio = 0;
    let meterTone: "default" | "live" | "danger" | "warn" = "default";

    if (isShort) {
      const sp = shortFocusProgress(focus, tasks);
      ratio = isDone ? 1 : sp.ratio;
      if (isDone) {
        badge = focus.data.completedAt
          ? `${shortDate(focus.data.completedAt)} 验收`
          : "已验收";
        badgeTone = "live";
        meterTone = "live";
      } else if (isArchived) {
        badge = "已归档";
      } else if (focus.data.targetDate) {
        const left = diffDays(todayKey, focus.data.targetDate);
        if (left < 0) {
          badge = "已过期";
          badgeTone = "danger";
          meterTone = "danger";
        } else if (left === 0) {
          badge = "今天截止";
          badgeTone = "warn";
          meterTone = "warn";
        } else {
          badge = `剩 ${left} 天`;
          if (left <= 3) badgeTone = "warn";
        }
      } else if (sp.acceptance.target > 0) {
        badge = `验收 ${sp.acceptance.current}/${sp.acceptance.target}`;
        if (sp.acceptance.current === sp.acceptance.target) {
          badgeTone = "live";
        }
      } else if (sp.target > 0) {
        badge = `${sp.current}/${sp.target}`;
      }
      if (!isDone && ratio >= 1 && sp.target > 0) {
        meterTone = "live";
      }

      if (focus.data.nextAction?.trim()) {
        subtitle = `下一步：${focus.data.nextAction.trim()}`;
      } else {
        const parts: string[] = [];
        if (sp.acceptance.target > 0) {
          parts.push(`验收 ${sp.acceptance.current}/${sp.acceptance.target}`);
        }
        if (sp.tasks.target > 0) {
          parts.push(`任务 ${sp.tasks.current}/${sp.tasks.target}`);
        }
        subtitle =
          parts.join(" · ") || focus.data.summary?.trim() || "暂未写下一步";
      }
    } else {
      const lp = longFocusProgress(focus, progressCtx);
      ratio = isDone ? 1 : lp.ratio;
      const periodLabel = lp.period === "month" ? "本月" : "本周";
      const unitSuffix = CADENCE_UNIT_LABELS[lp.unit];
      const unitStr = unitSuffix ? ` ${unitSuffix}` : "";
      if (isArchived) {
        badge = "已归档";
      } else if (lp.target > 0) {
        badge = `${periodLabel} ${fmtNum(lp.current)}/${fmtNum(lp.target)}${unitStr}`;
        if (lp.ratio >= 1) {
          badgeTone = "live";
          meterTone = "live";
        }
      } else {
        const ts = focusTimeSummary(focus.id, progressCtx);
        const sec = lp.period === "month" ? ts.monthSeconds : ts.weekSeconds;
        badge = sec > 0 ? `${periodLabel} ${formatSpan(sec)}` : "长期推进";
      }

      if (focus.data.nextAction?.trim()) {
        subtitle = `下一步：${focus.data.nextAction.trim()}`;
      } else {
        const boundHabits = (focus.data.habitIds ?? [])
          .map((id) => habitById.get(id))
          .filter((h): h is Entity<"habit"> => Boolean(h));
        let maxStreak = 0;
        for (const h of boundHabits) {
          const st = habitProgress(h, progressCtx, now).currentStreak;
          if (st > maxStreak) maxStreak = st;
        }
        const parts: string[] = [];
        if (maxStreak > 0) parts.push(`连续 ${maxStreak} 天`);
        if (boundHabits.length > 0) {
          parts.push(`${boundHabits.length} 项习惯`);
        }
        const ts = focusTimeSummary(focus.id, progressCtx);
        if (ts.weekSeconds > 0) {
          parts.push(`本周 ${formatSpan(ts.weekSeconds)}`);
        }
        subtitle =
          parts.join(" · ") || focus.data.summary?.trim() || "长期节奏推进";
      }
    }

    return (
      <button
        type="button"
        className="mf-row"
        onClick={() => setSelectedId(focus.id)}
      >
        <div className="mf-row-main">
          <div className="mf-row-head">
            <span className="mf-row-title-wrap">
              {isThisSession && (
                <span
                  className={
                    "mf-live-dot" + (isThisRunning ? " active" : " paused")
                  }
                />
              )}
              <span
                className={
                  "mf-row-title" + (isArchived ? " muted" : "")
                }
              >
                {focus.data.title}
              </span>
            </span>
            {badge && (
              <span
                className={"mf-row-badge" + (badgeTone ? ` ${badgeTone}` : "")}
              >
                {badge}
              </span>
            )}
          </div>
          <div className="mf-row-sub-row">
            {showKindTag && (
              <span className="mf-kind-tag">
                {isShort ? "短期" : "长期"}
              </span>
            )}
            <span className="mf-row-sub">{subtitle}</span>
          </div>
          <InkMeter progress={ratio} tone={meterTone} />
        </div>
        <span className="mf-row-chev">
          <Icon name="chevron-right" size={14} />
        </span>
      </button>
    );
  }

  function renderDeleteInUseBanners() {
    if (deleteInUseErrors.length === 0) return null;
    return deleteInUseErrors.map((op) => (
      <div className="mf-warn-banner" role="alert" key={op.operationId}>
        <div className="mf-warn-banner-head">
          <Icon name="alert" size={15} />
          <span>无法直接删除该焦点</span>
        </div>
        <p>{focusInUseMessage(op.error)}</p>
        <div className="mf-warn-actions">
          <button
            type="button"
            className="mk-pill sm solid"
            onClick={() =>
              perform(
                (async () => {
                  await settle(op.entityId, false);
                  void synchronize();
                })(),
              )
            }
          >
            撤回删除
          </button>
        </div>
      </div>
    ));
  }

  return (
    <>
      {selectedFocus ? (
        <FocusDetailSubPage
          focus={selectedFocus}
          allEntities={entities}
          tasks={tasks}
          blockers={blockers}
          progressCtx={progressCtx}
          now={now}
          todayKey={todayKey}
          runningSession={runningSession}
          domains={domains}
          domainById={domainById}
          activityById={activityById}
          habitById={habitById}
          achievements={achievements}
          progresses={progresses}
          deleteBlockedNotice={
            deleteBlockedNotice?.focus.id === selectedFocus.id
              ? deleteBlockedNotice.message
              : null
          }
          onDismissDeleteBlocked={() => setDeleteBlockedNotice(null)}
          onArchiveInstead={() => {
            setDeleteBlockedNotice(null);
            perform(setFocusStatus(selectedFocus, "archived"));
          }}
          onBack={() => {
            setSelectedId(null);
            setDeleteBlockedNotice(null);
          }}
          onEdit={() => openEdit(selectedFocus)}
          onOpenMenu={() => setDetailMenuOpen(true)}
          onStartSession={() => perform(startFocusSession(selectedFocus))}
          onCompleteShort={() =>
            perform(setFocusStatus(selectedFocus, "completed"))
          }
          onReopenFocus={() => perform(setFocusStatus(selectedFocus, "active"))}
          onSaveProgress={(body, onSaved) =>
            saveFocusProgress(selectedFocus, body, undefined, onSaved)
          }
          onOpenLinkTasks={() => setLinkTaskOpen(true)}
        />
      ) : (
        <InkScreen>
          <MobileToolbar>
            <InkNavText label="+ 新建" solid onClick={openCreate} />
          </MobileToolbar>

          <InkSegmented<FocusTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: "active", label: "进行中" },
              { value: "paused", label: "储备" },
              { value: "completed", label: "已完成" },
            ]}
          />

          {renderDeleteInUseBanners()}

          {tab === "active" && activeFocuses.length > 5 && (
            <div className="mf-cap-note">
              <Icon name="alert" size={14} />
              <span>建议同时保持 3–5 项当下焦点，避免精力分散</span>
            </div>
          )}

          {tab === "active" && (
            <>
              {activeShort.length > 0 && (
                <>
                  <InkSectionLabel
                    title="短期战役"
                    aside={`${activeShort.length} 项`}
                  />
                  <InkCard variant="compact">
                    {activeShort.map((f, idx) => (
                      <React.Fragment key={f.id}>
                        {idx > 0 && <InkHairline />}
                        {renderFocusRow(f, false)}
                      </React.Fragment>
                    ))}
                  </InkCard>
                </>
              )}

              {activeLong.length > 0 && (
                <>
                  <InkSectionLabel
                    title="长期主线"
                    aside={`${activeLong.length} 项`}
                  />
                  <InkCard variant="compact">
                    {activeLong.map((f, idx) => (
                      <React.Fragment key={f.id}>
                        {idx > 0 && <InkHairline />}
                        {renderFocusRow(f, false)}
                      </React.Fragment>
                    ))}
                  </InkCard>
                </>
              )}

              {activeFocuses.length === 0 && (
                <InkCard>
                  <InkEmpty text="还没有进行中的当下焦点，点右上角「+ 新建」定下眼前最重要的几件事。" />
                </InkCard>
              )}
            </>
          )}

          {tab === "paused" &&
            (pausedFocuses.length > 0 ? (
              <>
                <InkSectionLabel
                  title="暂缓 / 储备"
                  aside={`${pausedFocuses.length} 项`}
                />
                <InkCard variant="compact">
                  {pausedFocuses.map((f, idx) => (
                    <React.Fragment key={f.id}>
                      {idx > 0 && <InkHairline />}
                      {renderFocusRow(f, true)}
                    </React.Fragment>
                  ))}
                </InkCard>
              </>
            ) : (
              <InkCard>
                <InkEmpty text="储备池是空的，暂时不推进的焦点可以放进这里。" />
              </InkCard>
            ))}

          {tab === "completed" && (
            <>
              {completedFocuses.length > 0 && (
                <>
                  <InkSectionLabel
                    title="已完成"
                    aside={`${completedFocuses.length} 项`}
                  />
                  <InkCard variant="compact">
                    {completedFocuses.map((f, idx) => (
                      <React.Fragment key={f.id}>
                        {idx > 0 && <InkHairline />}
                        {renderFocusRow(f, true)}
                      </React.Fragment>
                    ))}
                  </InkCard>
                </>
              )}

              {archivedFocuses.length > 0 && (
                <>
                  <InkSectionLabel
                    title="已归档"
                    aside={`${archivedFocuses.length} 项`}
                  />
                  <InkCard variant="compact">
                    {archivedFocuses.map((f, idx) => (
                      <React.Fragment key={f.id}>
                        {idx > 0 && <InkHairline />}
                        {renderFocusRow(f, true)}
                      </React.Fragment>
                    ))}
                  </InkCard>
                </>
              )}

              {completedFocuses.length === 0 && archivedFocuses.length === 0 && (
                <InkCard>
                  <InkEmpty text="还没有已完成或归档的当下焦点。" />
                </InkCard>
              )}
            </>
          )}
        </InkScreen>
      )}

      {/* Detail Overflow ActionSheet */}
      <InkActionSheet
        open={detailMenuOpen && selectedFocus !== null}
        title={selectedFocus?.data.title}
        onClose={() => setDetailMenuOpen(false)}
        items={
          selectedFocus
            ? ([
                ...(selectedFocus.data.status !== "active"
                  ? [
                      {
                        label: "设为进行中",
                        icon: "play",
                        onClick: () =>
                          perform(setFocusStatus(selectedFocus, "active")),
                      },
                    ]
                  : []),
                ...(selectedFocus.data.status !== "paused"
                  ? [
                      {
                        label: "移入储备（暂缓）",
                        icon: "pause",
                        onClick: () =>
                          perform(setFocusStatus(selectedFocus, "paused")),
                      },
                    ]
                  : []),
                ...(selectedFocus.data.status !== "archived"
                  ? [
                      {
                        label: "归档焦点",
                        icon: "folder",
                        onClick: () =>
                          perform(setFocusStatus(selectedFocus, "archived")),
                      },
                    ]
                  : []),
                {
                  label: "编辑焦点",
                  icon: "edit",
                  onClick: () => openEdit(selectedFocus),
                },
                {
                  label: "删除焦点",
                  icon: "trash",
                  danger: true,
                  onClick: () => requestDeleteFocus(selectedFocus),
                },
              ] satisfies ActionSheetItem[])
            : []
        }
      />

      {/* Delete Confirmation ActionSheet */}
      <InkActionSheet
        open={confirmDeleteFocus !== null}
        title={
          confirmDeleteFocus
            ? `确认删除「${confirmDeleteFocus.data.title}」？`
            : undefined
        }
        onClose={() => setConfirmDeleteFocus(null)}
        items={
          confirmDeleteFocus
            ? [
                {
                  label: "改为归档（保留历史）",
                  icon: "folder",
                  onClick: () => {
                    const target = confirmDeleteFocus;
                    perform(setFocusStatus(target, "archived"));
                  },
                },
                {
                  label: "确认删除",
                  icon: "trash",
                  danger: true,
                  onClick: () => {
                    const target = confirmDeleteFocus;
                    perform(executeDeleteFocus(target));
                  },
                },
              ]
            : []
        }
      />

      {/* Create / Edit Focus Sheet */}
      {editorState.open && (
        <FocusEditorSheet
          editing={editorState.editing}
          nextOrder={focuses.length}
          domains={domains}
          activities={activities}
          habits={habits}
          achievements={achievements}
          onSaved={(savedStatus) => {
            setEditorState({ open: false, editing: null });
            if (!editorState.editing) {
              if (savedStatus === "paused") setTab("paused");
              else if (savedStatus === "completed" || savedStatus === "archived")
                setTab("completed");
              else setTab("active");
            }
          }}
          onClose={() => setEditorState({ open: false, editing: null })}
        />
      )}

      {/* Domain Picker Sheet (when starting session or logging progress without bound domain) */}
      {domainPicker && (
        <DomainPickerSheet
          intent={domainPicker.intent}
          domains={domains}
          onClose={() => setDomainPicker(null)}
          onPick={(domainId) => {
            const req = domainPicker;
            setDomainPicker(null);
            if (req.intent === "session") {
              perform(startFocusSession(req.focus, domainId));
            } else if (req.pendingProgressBody) {
              perform(
                saveFocusProgress(
                  req.focus,
                  req.pendingProgressBody,
                  domainId,
                ).then((ok) => {
                  if (ok) req.onProgressSaved?.();
                }),
              );
            }
          }}
        />
      )}

      {/* Link Existing Tasks Sheet */}
      {linkTaskOpen && selectedFocus && (
        <LinkTaskSheet
          focus={selectedFocus}
          tasks={tasks}
          focusById={focusById}
          onClose={() => setLinkTaskOpen(false)}
        />
      )}
    </>
  );
}

/* ─────────────────────────── Focus Detail SubPage ─────────────────────────── */

function FocusDetailSubPage({
  focus,
  allEntities,
  tasks,
  blockers,
  progressCtx,
  now,
  todayKey,
  runningSession,
  domains,
  domainById,
  activityById,
  habitById,
  achievements,
  progresses,
  deleteBlockedNotice,
  onDismissDeleteBlocked,
  onArchiveInstead,
  onBack,
  onEdit,
  onOpenMenu,
  onStartSession,
  onCompleteShort,
  onReopenFocus,
  onSaveProgress,
  onOpenLinkTasks,
}: {
  focus: Entity<"focus">;
  allEntities: AnyEntity[];
  tasks: Task[];
  blockers: Map<string, string[]>;
  progressCtx: FocusProgressContext;
  now: number;
  todayKey: string;
  runningSession: Entity<"session"> | undefined;
  domains: Entity<"domain">[];
  domainById: Map<string, Entity<"domain">>;
  activityById: Map<string, Entity<"activity">>;
  habitById: Map<string, Entity<"habit">>;
  achievements: Entity<"achievement">[];
  progresses: Entity<"progress">[];
  deleteBlockedNotice: string | null;
  onDismissDeleteBlocked: () => void;
  onArchiveInstead: () => void;
  onBack: () => void;
  onEdit: () => void;
  onOpenMenu: () => void;
  onStartSession: () => void;
  onCompleteShort: () => void;
  onReopenFocus: () => void;
  onSaveProgress: (body: string, onSaved?: () => void) => Promise<boolean>;
  onOpenLinkTasks: () => void;
}) {
  const [editingNext, setEditingNext] = useState(false);
  const [nextDraft, setNextDraft] = useState(focus.data.nextAction ?? "");
  const [taskDraft, setTaskDraft] = useState("");
  const [addingTask, setAddingTask] = useState(false);
  const [progressDraft, setProgressDraft] = useState("");
  const [savingProgress, setSavingProgress] = useState(false);
  const [showAllLogs, setShowAllLogs] = useState(false);

  useEffect(() => {
    setEditingNext(false);
    setNextDraft(focus.data.nextAction ?? "");
    setTaskDraft("");
    setProgressDraft("");
    setShowAllLogs(false);
  }, [focus.id]);

  useEffect(() => {
    if (!editingNext) setNextDraft(focus.data.nextAction ?? "");
  }, [focus.data.nextAction, editingNext]);

  const isShort = focus.data.kind === "short";
  const isCompleted = focus.data.status === "completed";
  const shortProg = useMemo(
    () => (isShort ? shortFocusProgress(focus, tasks) : null),
    [isShort, focus, tasks],
  );
  const longProg = useMemo(
    () => (!isShort ? longFocusProgress(focus, progressCtx) : null),
    [isShort, focus, progressCtx],
  );
  const timeSum = useMemo(
    () => focusTimeSummary(focus.id, progressCtx),
    [focus.id, progressCtx],
  );

  const acceptanceList = useMemo(
    () => focusAcceptanceItems(focus.data),
    [focus.data],
  );
  const checkedSet = useMemo(
    () => new Set(focus.data.checkedAcceptanceIds ?? []),
    [focus.data.checkedAcceptanceIds],
  );
  const allAcceptanceChecked =
    isShort &&
    acceptanceList.length > 0 &&
    acceptanceList.every((item) => checkedSet.has(item.id));

  const linkedTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.focusId === focus.id && t.status !== "discarded")
        .sort((a, b) => {
          if (a.status === b.status) return 0;
          return a.status === "pending" ? -1 : 1;
        }),
    [tasks, focus.id],
  );
  const completedLinkedTasks = linkedTasks.filter(
    (t) => t.status === "completed",
  ).length;

  const linkedHabits = useMemo(
    () =>
      (focus.data.habitIds ?? [])
        .map((id) => habitById.get(id))
        .filter((h): h is Entity<"habit"> => Boolean(h)),
    [focus.data.habitIds, habitById],
  );

  const linkedAchievements = useMemo(() => {
    const linkedIds = new Set(focus.data.achievementIds ?? []);
    return achievements.filter(
      (a) => linkedIds.has(a.id) || a.data.sourceFocusId === focus.id,
    );
  }, [achievements, focus.data.achievementIds, focus.id]);

  const focusLogs = useMemo(
    () =>
      progresses
        .filter((p) => p.data.focusId === focus.id)
        .sort((a, b) => {
          const d = b.data.day.localeCompare(a.data.day);
          return d !== 0 ? d : b.updatedAt.localeCompare(a.updatedAt);
        }),
    [progresses, focus.id],
  );

  const boundDomain = focus.data.domainId
    ? domainById.get(focus.data.domainId)
    : undefined;
  const boundActivity =
    boundDomain && focus.data.activityId
      ? activityById.get(focus.data.activityId)
      : undefined;

  const thisFocusSession =
    runningSession && runningSession.data.focusId === focus.id
      ? runningSession
      : undefined;
  const otherSession =
    runningSession && runningSession.data.focusId !== focus.id
      ? runningSession
      : undefined;
  const isThisRunning = thisFocusSession?.data.status === "running";

  const targetDaysLeft =
    isShort && focus.data.targetDate
      ? diffDays(todayKey, focus.data.targetDate)
      : null;

  function saveNextAction() {
    const trimmed = nextDraft.trim();
    const next: EntityData<"focus"> = { ...focus.data };
    if (trimmed) next.nextAction = trimmed;
    else delete next.nextAction;
    setEditingNext(false);
    perform(saveEdit("focus", focus.id, focus.data as Data, next as Data));
  }

  function toggleAcceptance(itemId: string) {
    const validIds = acceptanceList.map((i) => i.id);
    const validSet = new Set(validIds);
    const existing = (focus.data.checkedAcceptanceIds ?? []).filter((id) =>
      validSet.has(id),
    );
    const nextChecked = existing.includes(itemId)
      ? existing.filter((id) => id !== itemId)
      : [...existing, itemId];
    const next: EntityData<"focus"> = {
      ...focus.data,
      acceptanceIds: focus.data.acceptanceIds ?? validIds,
      checkedAcceptanceIds: nextChecked,
    };
    perform(saveEdit("focus", focus.id, focus.data as Data, next as Data));
  }

  function handleQuickAddTask() {
    const title = taskDraft.trim();
    if (!title || title.length > 500 || addingTask) return;
    setAddingTask(true);
    perform(
      (async () => {
        try {
          await enqueueTask(
            "create",
            crypto.randomUUID(),
            title,
            { kind: "recent" },
            { focusId: focus.id },
          );
          setTaskDraft("");
          void synchronize();
        } finally {
          setAddingTask(false);
        }
      })(),
    );
  }

  function handleToggleTask(task: Task) {
    perform(
      (async () => {
        await enqueueTask(
          task.status === "completed" ? "reopen" : "complete",
          task.id,
        );
        void synchronize();
      })(),
    );
  }

  function handleUnlinkTask(task: Task) {
    perform(
      (async () => {
        await enqueueTask("edit", task.id, undefined, undefined, {
          focusId: null,
        });
        void synchronize();
      })(),
    );
  }

  function handleSaveProgress() {
    const text = progressDraft.trim();
    if (!text || savingProgress) return;
    setSavingProgress(true);
    perform(
      (async () => {
        try {
          const saved = await onSaveProgress(text, () => setProgressDraft(""));
          if (saved) setProgressDraft("");
        } finally {
          setSavingProgress(false);
        }
      })(),
    );
  }

  const visibleLogs = showAllLogs ? focusLogs : focusLogs.slice(0, 6);

  return (
    <MobileSubPage
      title={focus.data.title}
      backLabel="当下焦点"
      onBack={onBack}
      right={
        <>
          <InkNavText label="编辑" onClick={onEdit} />
          <InkNavIcon icon="ellipsis" label="焦点选项" onClick={onOpenMenu} />
        </>
      }
    >
      <InkScreen>
        {deleteBlockedNotice && (
          <div className="mf-warn-banner" role="alert">
            <div className="mf-warn-banner-head">
              <Icon name="alert" size={15} />
              <span>无法直接删除</span>
            </div>
            <p>{deleteBlockedNotice}</p>
            <div className="mf-warn-actions">
              <button
                type="button"
                className="mk-pill sm solid"
                onClick={onArchiveInstead}
              >
                改为归档
              </button>
              <button
                type="button"
                className="mk-pill sm"
                onClick={onDismissDeleteBlocked}
              >
                知道了
              </button>
            </div>
          </div>
        )}

        {/* 1. Top Action Card */}
        <InkCard>
          <h2 className="mf-detail-title">{focus.data.title}</h2>
          <div className="mf-pill-strip">
            <span className="mf-tag">
              {isShort ? "短期战役" : "长期主线"}
            </span>
            <span
              className={
                "mf-tag" +
                (focus.data.status === "completed"
                  ? " live"
                  : focus.data.status === "paused"
                    ? " warn"
                    : "")
              }
            >
              {STATUS_LABELS[focus.data.status]}
            </span>
            {boundDomain && (
              <span className="mf-tag">
                {boundActivity && boundActivity.data.domainId === boundDomain.id
                  ? `${boundDomain.data.name} · ${boundActivity.data.name}`
                  : boundDomain.data.name}
              </span>
            )}
            {isShort && focus.data.targetDate && !isCompleted && (
              <span
                className={
                  "mf-tag" +
                  (targetDaysLeft !== null && targetDaysLeft < 0
                    ? " danger"
                    : targetDaysLeft !== null && targetDaysLeft <= 3
                      ? " warn"
                      : "")
                }
              >
                {targetDaysLeft !== null && targetDaysLeft < 0
                  ? `已过期 ${-targetDaysLeft} 天`
                  : targetDaysLeft === 0
                    ? "今天截止"
                    : `${shortDate(focus.data.targetDate)} · 剩 ${targetDaysLeft} 天`}
              </span>
            )}
            {isCompleted && focus.data.completedAt && (
              <span className="mf-tag live">
                {shortDate(focus.data.completedAt)} 验收
              </span>
            )}
          </div>

          {focus.data.summary?.trim() && (
            <p className="mf-summary">{focus.data.summary.trim()}</p>
          )}

          {/* Inline Quick-Editable "此刻下一步" */}
          <div className="mf-next-box">
            <div className="mf-next-label">
              <span>此刻下一步</span>
              {!editingNext && (
                <button
                  type="button"
                  className="mk-text-btn"
                  style={{ padding: "0 2px", fontSize: 12 }}
                  onClick={() => {
                    setNextDraft(focus.data.nextAction ?? "");
                    setEditingNext(true);
                  }}
                >
                  修改
                </button>
              )}
            </div>
            {editingNext ? (
              <>
                <input
                  className="mf-next-edit-input"
                  maxLength={400}
                  placeholder="写下此刻最具体的下一步动作…"
                  value={nextDraft}
                  autoFocus
                  onChange={(e) => setNextDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      saveNextAction();
                    } else if (e.key === "Escape") {
                      setEditingNext(false);
                    }
                  }}
                />
                <div className="mf-next-edit-actions">
                  <button
                    type="button"
                    className="mk-text-btn"
                    onClick={() => setEditingNext(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="mk-pill sm solid"
                    onClick={saveNextAction}
                  >
                    保存
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className={
                  "mf-next-trigger" +
                  (focus.data.nextAction?.trim() ? "" : " empty")
                }
                onClick={() => {
                  setNextDraft(focus.data.nextAction ?? "");
                  setEditingNext(true);
                }}
              >
                <span>
                  {focus.data.nextAction?.trim() ||
                    "轻点写下此刻最具体的下一步…"}
                </span>
              </button>
            )}
          </div>

          {/* Live Timer OR Start Session + Complete Short Focus */}
          {thisFocusSession ? (
            <div className="mf-timer-box">
              <div className="mf-timer-top">
                <span className="mf-timer-state">
                  <span
                    className={
                      "mf-live-dot" + (isThisRunning ? " active" : " paused")
                    }
                  />
                  <span>{isThisRunning ? "正在推进中" : "已暂停"}</span>
                </span>
                <div
                  className={
                    "mf-timer-digits" + (isThisRunning ? "" : " paused")
                  }
                >
                  <Timer session={thisFocusSession} />
                </div>
              </div>
              <div className="mf-action-row">
                <button
                  type="button"
                  className="mk-pill solid"
                  onClick={() =>
                    perform(
                      controlSession(
                        thisFocusSession,
                        isThisRunning ? "pause" : "resume",
                      ),
                    )
                  }
                >
                  <Icon name={isThisRunning ? "pause" : "play"} size={15} />
                  <span>{isThisRunning ? "暂停" : "继续"}</span>
                </button>
                <button
                  type="button"
                  className="mk-pill"
                  onClick={() =>
                    perform(controlSession(thisFocusSession, "finish"))
                  }
                >
                  <Icon name="stop" size={14} />
                  <span>结束</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mf-action-row">
                <button
                  type="button"
                  className="mk-pill lg solid"
                  disabled={Boolean(otherSession)}
                  onClick={onStartSession}
                >
                  <Icon name="play" size={15} />
                  <span>开始推进</span>
                </button>
                {isShort && !isCompleted && (
                  <button
                    type="button"
                    className={
                      "mk-pill lg" + (allAcceptanceChecked ? " solid" : "")
                    }
                    onClick={onCompleteShort}
                  >
                    <Icon name="check" size={16} />
                    <span>验收完成</span>
                  </button>
                )}
                {isCompleted && (
                  <button
                    type="button"
                    className="mk-pill lg"
                    onClick={onReopenFocus}
                  >
                    <Icon name="undo" size={15} />
                    <span>恢复进行</span>
                  </button>
                )}
              </div>
              {otherSession && (
                <div className="mf-busy-hint">
                  正在推进「{str(otherSession, "title")}」，结束当前计时后即可切换至此焦点。
                </div>
              )}
              {!boundDomain && domains.length > 0 && !otherSession && (
                <div className="mf-busy-hint">
                  尚未绑定推进领域，点「开始推进」时会先选择所属领域。
                </div>
              )}
            </>
          )}
        </InkCard>

        {/* 2. Short Focus: Acceptance Criteria & Checklist */}
        {isShort && shortProg && (
          <InkCard>
            <div className="mf-card-head">
              <span className="mf-card-title">
                <Icon name="checklists" size={15} />
                <span>验收标准与清单</span>
              </span>
              <span className="mf-card-count">
                {acceptanceList.length > 0
                  ? `${shortProg.acceptance.current}/${shortProg.acceptance.target}`
                  : "未设验收项"}
              </span>
            </div>

            {shortProg.target > 0 && (
              <InkMeter
                progress={isCompleted ? 1 : shortProg.ratio}
                tone={
                  isCompleted || shortProg.ratio >= 1 ? "live" : "default"
                }
              />
            )}

            {focus.data.acceptanceCriteria?.trim() && (
              <p className="mf-criteria-note">
                {focus.data.acceptanceCriteria.trim()}
              </p>
            )}

            {allAcceptanceChecked && !isCompleted && (
              <div className="mf-ready-banner">
                <span className="mf-ready-banner-copy">
                  <Icon name="check" size={15} />
                  <span>全部验收项已完成，可点击验收完成</span>
                </span>
                <button
                  type="button"
                  className="mk-pill sm solid"
                  onClick={onCompleteShort}
                >
                  验收完成
                </button>
              </div>
            )}

            {acceptanceList.length > 0 ? (
              <div>
                {acceptanceList.map((item, idx) => {
                  const checked = checkedSet.has(item.id);
                  return (
                    <React.Fragment key={item.id}>
                      {idx > 0 && <InkHairline inset={34} />}
                      <div className="mf-check-row">
                        <InkRing
                          done={checked}
                          label={item.label}
                          onClick={() => toggleAcceptance(item.id)}
                        />
                        <span
                          className={"mf-check-label" + (checked ? " done" : "")}
                          onClick={() => toggleAcceptance(item.id)}
                        >
                          {item.label}
                        </span>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                className="mk-text-btn accent"
                style={{ alignSelf: "flex-start" }}
                onClick={onEdit}
              >
                <Icon name="plus" size={14} />
                <span>在编辑中添加验收清单</span>
              </button>
            )}
          </InkCard>
        )}

        {/* 3. Linked Tasks Card */}
        <InkCard>
          <div className="mf-card-head">
            <span className="mf-card-title">
              <Icon name="tasks" size={15} />
              <span>关联任务</span>
            </span>
            <span className="mf-card-right">
              <span className="mf-card-count">
                {completedLinkedTasks}/{linkedTasks.length}
              </span>
              <button
                type="button"
                className="mk-pill sm"
                onClick={onOpenLinkTasks}
              >
                挂接已有任务
              </button>
            </span>
          </div>

          {linkedTasks.length > 0 ? (
            <div>
              {linkedTasks.map((task, idx) => {
                const done = task.status === "completed";
                const waits =
                  task.status === "pending"
                    ? (blockers.get(task.id)?.length ?? 0)
                    : 0;
                return (
                  <React.Fragment key={task.id}>
                    {idx > 0 && <InkHairline inset={34} />}
                    <div className="mf-task-row">
                      <InkRing
                        done={done}
                        disabled={!done && waits > 0}
                        label={(done ? "恢复 " : "完成 ") + task.title}
                        onClick={() => handleToggleTask(task)}
                      />
                      <div className="mf-task-copy">
                        <span
                          className={"mf-task-title" + (done ? " done" : "")}
                        >
                          {task.title}
                        </span>
                        {waits > 0 && (
                          <span className="mf-task-sub warn">
                            等 {waits} 项前置任务
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="mf-icon-ghost"
                        aria-label={`解绑任务 ${task.title}`}
                        onClick={() => handleUnlinkTask(task)}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          ) : (
            <InkEmpty text="暂无关联任务，可在下方直接添加或挂接已有任务。" />
          )}

          <div className="mf-inline-composer">
            <InkComposer
              value={taskDraft}
              onChange={setTaskDraft}
              onSubmit={handleQuickAddTask}
              disabled={addingTask}
              placeholder="快速添加任务到该焦点…"
            />
          </div>
        </InkCard>

        {/* 4. Linked Habits Card */}
        {(linkedHabits.length > 0 || !isShort) && (
          <InkCard>
            <div className="mf-card-head">
              <span className="mf-card-title">
                <Icon name="habits" size={15} />
                <span>{isShort ? "关联习惯" : "节律与关联习惯"}</span>
              </span>
              <span className="mf-card-count">
                {linkedHabits.length > 0 ? `${linkedHabits.length} 项` : "未绑定"}
              </span>
            </div>

            {!isShort && longProg && (
              <div className="mf-cadence-box">
                <div className="mf-cadence-head">
                  <span className="mf-cadence-label">
                    {longProg.period === "month" ? "本月节律" : "本周节律"}
                  </span>
                  <span className="mf-cadence-val">
                    {longProg.target > 0
                      ? `${fmtNum(longProg.current)} / ${fmtNum(longProg.target)}${CADENCE_UNIT_LABELS[longProg.unit] ? " " + CADENCE_UNIT_LABELS[longProg.unit] : ""}`
                      : `${fmtNum(longProg.current)}${CADENCE_UNIT_LABELS[longProg.unit] ? " " + CADENCE_UNIT_LABELS[longProg.unit] : ""}（未设目标）`}
                  </span>
                </div>
                <InkMeter
                  progress={longProg.ratio}
                  tone={longProg.ratio >= 1 ? "live" : "default"}
                />
                <span className="mf-cadence-range">
                  统计区间：{shortDate(longProg.startDay)} –{" "}
                  {shortDate(longProg.throughDay)}
                </span>
              </div>
            )}

            {linkedHabits.length > 0 ? (
              <div>
                {linkedHabits.map((habit, idx) => {
                  const hp = habitProgress(habit, progressCtx, now);
                  return (
                    <React.Fragment key={habit.id}>
                      {idx > 0 && <InkHairline inset={34} />}
                      <div className="mf-habit-block">
                        <MobileHabitLine
                          habit={habit}
                          day={todayKey}
                          all={allEntities}
                        />
                        <div className="mf-habit-streak">
                          连续 <strong>{hp.currentStreak}</strong> 天
                          {hp.annualCompletedDays > 0 &&
                            ` · 今年达标 ${hp.annualCompletedDays} 天`}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                className="mk-text-btn accent"
                style={{ alignSelf: "flex-start" }}
                onClick={onEdit}
              >
                <Icon name="plus" size={14} />
                <span>在编辑中绑定关联习惯</span>
              </button>
            )}
          </InkCard>
        )}

        {/* 5. Linked Achievements Card */}
        {linkedAchievements.length > 0 && (
          <InkCard>
            <div className="mf-card-head">
              <span className="mf-card-title">
                <Icon name="achievements" size={15} />
                <span>关联成就</span>
              </span>
              <span className="mf-card-count">
                {linkedAchievements.filter((a) => a.data.completed).length}/
                {linkedAchievements.length}
              </span>
            </div>

            <div className="mf-ach-list">
              {linkedAchievements.map((ach) => {
                const prog = resolveAchievementProgress(ach.data, progressCtx);
                const unitLabel = ach.data.unit || "次";
                const statText = ach.data.completed
                  ? "已达成"
                  : `${fmtNum(prog.current)} / ${fmtNum(prog.target)} ${unitLabel}`;
                return (
                  <div
                    key={ach.id}
                    className={
                      "mf-ach-card" + (prog.readyToClaim ? " ready" : "")
                    }
                  >
                    <div className="mf-ach-head">
                      <span className="mf-ach-title">{ach.data.title}</span>
                      <span
                        className={
                          "mf-ach-stat" + (ach.data.completed ? " done" : "")
                        }
                      >
                        {statText}
                      </span>
                    </div>
                    <InkMeter
                      progress={prog.ratio}
                      tone={
                        ach.data.completed
                          ? "live"
                          : prog.readyToClaim
                            ? "warn"
                            : "default"
                      }
                    />
                    {prog.readyToClaim && (
                      <button
                        type="button"
                        className="mf-ach-claim-btn"
                        onClick={() =>
                          perform(
                            saveEdit("achievement", ach.id, ach.data as Data, {
                              ...ach.data,
                              completed: true,
                              completedAt: today(),
                              current: Math.max(prog.current, prog.target),
                            } as Data),
                          )
                        }
                      >
                        <Icon name="sparkles" size={14} />
                        <span>已达标 · 点击达成</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </InkCard>
        )}

        {/* 6. Time & Progress Log Card */}
        <InkCard>
          <div className="mf-card-head">
            <span className="mf-card-title">
              <Icon name="clock" size={15} />
              <span>推进时长与进展</span>
            </span>
            <span className="mf-card-count">{focusLogs.length} 条记录</span>
          </div>

          <InkStatRow
            items={[
              { label: "本周", value: formatSpan(timeSum.weekSeconds) },
              { label: "本月", value: formatSpan(timeSum.monthSeconds) },
              { label: "累计", value: formatSpan(timeSum.totalSeconds) },
            ]}
          />

          <div className="mf-progress-form">
            <textarea
              className="mf-progress-input"
              placeholder="记一条最新进展、卡点或阶段小结…"
              value={progressDraft}
              onChange={(e) => setProgressDraft(e.target.value)}
            />
            <div className="mf-progress-foot">
              <span className="mf-progress-hint">
                {boundDomain
                  ? `记入「${boundDomain.data.name}」`
                  : "提交时将选择所属领域"}
              </span>
              <button
                type="button"
                className="mk-pill sm solid"
                disabled={!progressDraft.trim() || savingProgress}
                onClick={handleSaveProgress}
              >
                记录进展
              </button>
            </div>
          </div>

          {visibleLogs.length > 0 ? (
            <div>
              {visibleLogs.map((log, idx) => (
                <React.Fragment key={log.id}>
                  {idx > 0 && <InkHairline />}
                  <div className="mf-log-item">
                    <span className="mf-log-day">
                      {shortDate(log.data.day)} · {log.data.day}
                    </span>
                    <div className="mf-log-body">{log.data.body}</div>
                  </div>
                </React.Fragment>
              ))}
              {focusLogs.length > 6 && (
                <button
                  type="button"
                  className="mk-text-btn accent"
                  style={{ width: "100%" }}
                  onClick={() => setShowAllLogs((v) => !v)}
                >
                  {showAllLogs
                    ? "收起记录"
                    : `查看全部 ${focusLogs.length} 条进展`}
                </button>
              )}
            </div>
          ) : (
            <InkEmpty text="还没有推进进展记录。" />
          )}
        </InkCard>
      </InkScreen>
    </MobileSubPage>
  );
}

/* ─────────────────────────── Create / Edit Focus Sheet ─────────────────────────── */

function FocusEditorSheet({
  editing,
  nextOrder,
  domains,
  activities,
  habits,
  achievements,
  onSaved,
  onClose,
}: {
  editing: Entity<"focus"> | null;
  nextOrder: number;
  domains: Entity<"domain">[];
  activities: Entity<"activity">[];
  habits: Entity<"habit">[];
  achievements: Entity<"achievement">[];
  onSaved: (status: FocusStatus) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<FocusKind>(editing?.data.kind ?? "short");
  const [title, setTitle] = useState(editing?.data.title ?? "");
  const [nextAction, setNextAction] = useState(editing?.data.nextAction ?? "");
  const [summary, setSummary] = useState(editing?.data.summary ?? "");
  const [status, setStatus] = useState<FocusStatus>(
    editing?.data.status ?? "active",
  );
  const [targetDate, setTargetDate] = useState(editing?.data.targetDate ?? "");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(
    editing?.data.acceptanceCriteria ?? "",
  );
  const [acceptanceText, setAcceptanceText] = useState(
    (editing?.data.acceptanceItems ?? []).join("\n"),
  );
  const [cadencePeriod, setCadencePeriod] = useState<CadencePeriod>(
    editing?.data.cadencePeriod ?? "week",
  );
  const [cadenceTarget, setCadenceTarget] = useState(
    editing?.data.cadenceTarget !== undefined
      ? String(editing.data.cadenceTarget)
      : "",
  );
  const [cadenceUnit, setCadenceUnit] = useState<CadenceUnit>(
    editing?.data.cadenceUnit ?? "times",
  );
  const [domainId, setDomainId] = useState(editing?.data.domainId ?? "");
  const [activityId, setActivityId] = useState(editing?.data.activityId ?? "");
  const [habitIds, setHabitIds] = useState<string[]>(
    editing?.data.habitIds ?? [],
  );
  const [achievementIds, setAchievementIds] = useState<string[]>(
    editing?.data.achievementIds ?? [],
  );
  const [saving, setSaving] = useState(false);

  const domainActivities = useMemo(
    () =>
      activities.filter(
        (a) =>
          a.data.domainId === domainId &&
          (!a.data.archived || a.id === editing?.data.activityId),
      ),
    [activities, domainId, editing?.data.activityId],
  );

  const selectableHabits = useMemo(
    () =>
      habits.filter(
        (h) =>
          h.data.status !== "archived" ||
          (editing?.data.habitIds ?? []).includes(h.id),
      ),
    [habits, editing?.data.habitIds],
  );

  function toggleChip(
    id: string,
    current: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) {
    if (current.includes(id)) {
      setter(current.filter((x) => x !== id));
    } else if (current.length < 10) {
      setter([...current, id]);
    }
  }

  function handleSave() {
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) return;

    const nextData: EntityData<"focus"> = {
      title: cleanTitle,
      kind,
      status,
      order: editing?.data.order ?? nextOrder,
    };

    const cleanNext = nextAction.trim();
    if (cleanNext) nextData.nextAction = cleanNext;

    const cleanSummary = summary.trim();
    if (cleanSummary) nextData.summary = cleanSummary;

    if (status === "completed") {
      nextData.completedAt = editing?.data.completedAt || today();
    }

    if (kind === "short") {
      if (targetDate) nextData.targetDate = targetDate;
      const cleanCriteria = acceptanceCriteria.trim();
      if (cleanCriteria) nextData.acceptanceCriteria = cleanCriteria;

      const labels = acceptanceText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      if (labels.length > 0) {
        const nextIds = reconcileAcceptanceItems(
          labels,
          editing?.data,
          (editing?.version ?? 0) + 1,
        );
        const surviving = new Set(nextIds);
        const nextChecked = (editing?.data.checkedAcceptanceIds ?? []).filter(
          (id) => surviving.has(id),
        );
        nextData.acceptanceItems = labels;
        nextData.acceptanceIds = nextIds;
        nextData.checkedAcceptanceIds = nextChecked;
      }
    } else {
      nextData.cadencePeriod = cadencePeriod;
      nextData.cadenceUnit = cadenceUnit;
      const parsedTarget = Number(cadenceTarget.trim());
      if (
        cadenceTarget.trim() !== "" &&
        Number.isFinite(parsedTarget) &&
        parsedTarget >= 0
      ) {
        nextData.cadenceTarget = parsedTarget;
      }
    }

    if (domainId) {
      nextData.domainId = domainId;
      if (
        activityId &&
        domainActivities.some((a) => a.id === activityId)
      ) {
        nextData.activityId = activityId;
      }
    }

    if (habitIds.length > 0) {
      nextData.habitIds = habitIds.slice(0, 10);
    }
    if (achievementIds.length > 0) {
      nextData.achievementIds = achievementIds.slice(0, 10);
    }

    setSaving(true);
    perform(
      (async () => {
        try {
          if (editing) {
            await saveEdit(
              "focus",
              editing.id,
              editing.data as Data,
              nextData as Data,
            );
          } else {
            await put("focus", nextData);
          }
          onSaved(status);
        } finally {
          setSaving(false);
        }
      })(),
    );
  }

  return (
    <InkSheet
      open
      title={editing ? "编辑当下焦点" : "新建当下焦点"}
      onClose={onClose}
      rightLabel="保存"
      rightDisabled={!title.trim() || saving}
      onRight={handleSave}
    >
      <InkSegmented<FocusKind>
        onCard
        value={kind}
        onChange={setKind}
        options={[
          { value: "short", label: "短期战役" },
          { value: "long", label: "长期主线" },
        ]}
      />

      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">标题</span>
          <input
            className="mk-form-input right"
            maxLength={160}
            placeholder={
              kind === "short"
                ? "例如：上线 0.4 版本"
                : "例如：保持每周运动节奏"
            }
            value={title}
            autoFocus={!editing}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">状态</span>
          <select
            className="mk-form-select"
            value={status}
            onChange={(e) => setStatus(e.target.value as FocusStatus)}
          >
            <option value="active">进行中</option>
            <option value="paused">储备（暂缓）</option>
            <option value="completed">已完成</option>
            <option value="archived">已归档</option>
          </select>
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">此刻下一步</span>
          <input
            className="mk-form-input right"
            maxLength={400}
            placeholder="具体可执行的下一步（选填）"
            value={nextAction}
            onChange={(e) => setNextAction(e.target.value)}
          />
        </div>
        <div className="mk-form-row col">
          <span className="mk-form-label">背景说明</span>
          <textarea
            className="mk-form-textarea"
            style={{ minHeight: 68 }}
            maxLength={2000}
            placeholder="为什么这件事现在重要（选填）"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </div>
      </div>

      {/* Short Focus Fields */}
      {kind === "short" && (
        <>
          <div className="mf-sheet-sec-head">
            <span>短期战役验收</span>
          </div>
          <div className="mk-form-group">
            <div className="mk-form-row">
              <span className="mk-form-label">目标日期</span>
              <div className="mf-date-clear-wrap">
                <input
                  type="date"
                  className="mk-form-input right"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                />
                {targetDate && (
                  <button
                    type="button"
                    className="mk-text-btn"
                    onClick={() => setTargetDate("")}
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <div className="mk-form-row col">
              <span className="mk-form-label">验收标准说明</span>
              <textarea
                className="mk-form-textarea"
                style={{ minHeight: 64 }}
                maxLength={2000}
                placeholder="做到什么程度算打赢这场战役（选填）"
                value={acceptanceCriteria}
                onChange={(e) => setAcceptanceCriteria(e.target.value)}
              />
            </div>
            <div className="mk-form-row col">
              <span className="mk-form-label">验收清单（每行一条）</span>
              <textarea
                className="mk-form-textarea"
                style={{ minHeight: 84 }}
                placeholder={"例如：\n完成核心测试\n发布并验证真机体验"}
                value={acceptanceText}
                onChange={(e) => setAcceptanceText(e.target.value)}
              />
            </div>
          </div>
        </>
      )}

      {/* Long Focus Fields */}
      {kind === "long" && (
        <>
          <div className="mf-sheet-sec-head">
            <span>长期节律目标</span>
          </div>
          <div className="mk-form-group">
            <div className="mk-form-row">
              <span className="mk-form-label">节律周期</span>
              <select
                className="mk-form-select"
                value={cadencePeriod}
                onChange={(e) =>
                  setCadencePeriod(e.target.value as CadencePeriod)
                }
              >
                <option value="week">每周</option>
                <option value="month">每月</option>
              </select>
            </div>
            <div className="mk-form-row">
              <span className="mk-form-label">目标量</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                className="mk-form-input right"
                placeholder="例如：3"
                value={cadenceTarget}
                onChange={(e) => setCadenceTarget(e.target.value)}
              />
            </div>
            <div className="mk-form-row">
              <span className="mk-form-label">计量单位</span>
              <select
                className="mk-form-select"
                value={cadenceUnit}
                onChange={(e) => setCadenceUnit(e.target.value as CadenceUnit)}
              >
                <option value="times">次（习惯达标天数）</option>
                <option value="minutes">分钟（推进计时）</option>
                <option value="value">数值（习惯累计量）</option>
              </select>
            </div>
          </div>
        </>
      )}

      {/* Domain & Activity Placement */}
      <div className="mf-sheet-sec-head">
        <span>推进归属（可选）</span>
      </div>
      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">所属领域</span>
          <select
            className="mk-form-select"
            value={domainId}
            onChange={(e) => {
              setDomainId(e.target.value);
              setActivityId("");
            }}
          >
            <option value="">不绑定领域</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.data.name}
              </option>
            ))}
          </select>
        </div>
        {domainId && domainActivities.length > 0 && (
          <div className="mk-form-row">
            <span className="mk-form-label">子领域 / 活动</span>
            <select
              className="mk-form-select"
              value={activityId}
              onChange={(e) => setActivityId(e.target.value)}
            >
              <option value="">不限子领域</option>
              {domainActivities.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.data.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Multi-select Habits (max 10) */}
      <div className="mf-sheet-sec-head">
        <span>关联习惯</span>
        <small>{habitIds.length}/10</small>
      </div>
      {selectableHabits.length > 0 ? (
        <div className="mk-flow-chips">
          {selectableHabits.map((h) => {
            const on = habitIds.includes(h.id);
            return (
              <button
                key={h.id}
                type="button"
                className={"mk-chip sm" + (on ? " active" : "")}
                disabled={!on && habitIds.length >= 10}
                onClick={() => toggleChip(h.id, habitIds, setHabitIds)}
              >
                {h.data.name}
              </button>
            );
          })}
        </div>
      ) : (
        <span className="mf-chip-limit-note">暂无可选习惯</span>
      )}

      {/* Multi-select Achievements (max 10) */}
      <div className="mf-sheet-sec-head">
        <span>关联成就</span>
        <small>{achievementIds.length}/10</small>
      </div>
      {achievements.length > 0 ? (
        <div className="mk-flow-chips">
          {achievements.map((a) => {
            const on = achievementIds.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                className={"mk-chip sm" + (on ? " active" : "")}
                disabled={!on && achievementIds.length >= 10}
                onClick={() =>
                  toggleChip(a.id, achievementIds, setAchievementIds)
                }
              >
                {a.data.title}
              </button>
            );
          })}
        </div>
      ) : (
        <span className="mf-chip-limit-note">暂无可选成就</span>
      )}
    </InkSheet>
  );
}

/* ─────────────────────────── Domain Picker Sheet ─────────────────────────── */

function DomainPickerSheet({
  intent,
  domains,
  onPick,
  onClose,
}: {
  intent: "session" | "progress";
  domains: Entity<"domain">[];
  onPick: (domainId: string) => void;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  function handleCreateDomain() {
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreating(true);
    perform(
      (async () => {
        try {
          const id = await put("domain", {
            name: clean,
            focused: true,
            order: domains.length,
          });
          setNewName("");
          onPick(id);
        } finally {
          setCreating(false);
        }
      })(),
    );
  }

  return (
    <InkSheet
      open
      title={intent === "session" ? "选择推进领域" : "选择进展归属领域"}
      leftLabel="取消"
      onClose={onClose}
    >
      <p className="mf-summary">
        计时与进展会同步记入推进台对应领域，选定后将自动绑定到该焦点。
      </p>

      {domains.length > 0 ? (
        <InkCard variant="compact">
          {domains.map((d, idx) => (
            <React.Fragment key={d.id}>
              {idx > 0 && <InkHairline />}
              <button
                type="button"
                className="mk-row"
                onClick={() => onPick(d.id)}
              >
                <div className="mk-row-main">
                  <span className="mk-row-title clamp-1">{d.data.name}</span>
                  {d.data.goal && (
                    <span className="mk-row-sub">{d.data.goal}</span>
                  )}
                </div>
                <span className="mk-row-chevron">
                  <Icon name="chevron-right" size={14} />
                </span>
              </button>
            </React.Fragment>
          ))}
        </InkCard>
      ) : (
        <InkEmpty text="还没有推进领域，先新建一个即可开始。" />
      )}

      <div className="mf-inline-domain-add">
        <input
          className="mk-field-input"
          placeholder="或新建推进领域…"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              handleCreateDomain();
            }
          }}
        />
        <button
          type="button"
          className="mk-pill solid"
          disabled={!newName.trim() || creating}
          onClick={handleCreateDomain}
        >
          新建
        </button>
      </div>
    </InkSheet>
  );
}

/* ─────────────────────────── Link Existing Tasks Sheet ─────────────────────────── */

function LinkTaskSheet({
  focus,
  tasks,
  focusById,
  onClose,
}: {
  focus: Entity<"focus">;
  tasks: Task[];
  focusById: Map<string, Entity<"focus">>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (t.status !== "pending") return false;
      if (t.focusId === focus.id) return false;
      return !q || t.title.toLowerCase().includes(q);
    });
  }, [tasks, focus.id, query]);

  return (
    <InkSheet
      open
      title="挂接已有任务"
      leftLabel="完成"
      onClose={onClose}
    >
      <InkSearch
        value={query}
        onChange={setQuery}
        placeholder="搜索待完成任务…"
      />
      {candidates.length === 0 ? (
        <InkEmpty text="没有可挂接的待完成任务" />
      ) : (
        <InkCard variant="compact">
          {candidates.slice(0, 50).map((cand, idx) => {
            const otherFocus = cand.focusId
              ? focusById.get(cand.focusId)
              : undefined;
            return (
              <React.Fragment key={cand.id}>
                {idx > 0 && <InkHairline />}
                <button
                  type="button"
                  className="mk-row"
                  onClick={() =>
                    perform(
                      enqueueTask("edit", cand.id, undefined, undefined, {
                        focusId: focus.id,
                      }).then(() => {
                        void synchronize();
                      }),
                    )
                  }
                >
                  <div className="mk-row-main">
                    <span className="mk-row-title clamp-2">{cand.title}</span>
                    {otherFocus && (
                      <span className="mk-row-sub">
                        当前属于：{otherFocus.data.title}
                      </span>
                    )}
                  </div>
                  <span className="mk-row-right">
                    <Icon name="plus" size={15} />
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </InkCard>
      )}
    </InkSheet>
  );
}
