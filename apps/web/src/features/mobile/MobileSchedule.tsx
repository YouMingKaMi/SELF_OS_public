import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  expandCalendarEvents,
  planDeleteOccurrence,
  planEditOccurrence,
  type CalendarEditScope,
  type CalendarEventData,
  type CalendarEventEdit,
  type CalendarOccurrence,
} from "../../../../../modules/calendar/index.ts";
import {
  put,
  synchronize,
  useEntities,
  type Entity,
} from "../../data/entities.ts";
import {
  enqueue as enqueueTask,
  taskBlockers,
  useTasks,
  type Task,
} from "../../data/tasks.ts";
import type { FeatureKey } from "../../navigation.ts";
import { useReleaseChannel } from "../workspace-config.ts";
import { Icon } from "../../ui/Icon.tsx";
import { useCurrentPeriod, today, perform, str, usePreference } from "../../ui/shared.tsx";
import {
  DURATION_PRESETS,
  REPEAT_LABELS,
  TONE_LIST,
  TONE_MAP,
  WEEKDAY_OPTIONS,
  actualTraceOn,
  buildTimedTimeline,
  commitCalendarWrites,
  formatDayHeading,
  formatDayShort,
  formatDurationMinutes,
  importantDaysOn,
  isoWeekday,
  monthGridDays,
  monthTitle,
  nowShanghaiClock,
  scheduleErrorText,
  shiftDay,
  shiftMonth,
  suggestFreeSlots,
  timedTasksOn,
  toneOf,
  unscheduledTasksForDay,
  weekDaysFrom,
  weekStartMonday,
  weekdayChar,
  type ActualTraceBlock,
  type ScheduleRepeat,
  type ScheduleTone,
  type UnifiedTimelineItem,
} from "../schedule-model.ts";
import {
  InkActionSheet,
  InkCard,
  InkEmpty,
  InkHairline,
  InkRing,
  InkScreen,
  InkSectionLabel,
  InkSegmented,
  InkSheet,
  InkSwitch,
  MobileToolbar,
} from "./MobileKit.tsx";
import "./mobile-schedule.css";

type ScheduleViewMode = "compact" | "grid";

const HOUR_PX = 48;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const REPEAT_UNIT: Record<Exclude<ScheduleRepeat, "none">, string> = {
  daily: "天",
  weekly: "周",
  monthly: "月",
  yearly: "年",
};

const WEEKDAY_LABEL_BY_ISO: Record<string, string> = {
  "1": "一",
  "2": "二",
  "3": "三",
  "4": "四",
  "5": "五",
  "6": "六",
  "7": "日",
};

function defaultTimeWindow(
  day: string,
  todayIso: string,
  nowMin: number,
  prefillHour?: number,
): { startTime: string; endTime: string } {
  const hour =
    prefillHour !== undefined
      ? Math.max(0, Math.min(23, prefillHour))
      : day === todayIso
        ? Math.min(23, Math.floor(nowMin / 60) + 1)
        : 9;
  const startTime = `${String(hour).padStart(2, "0")}:00`;
  const endTime =
    hour >= 23 ? "23:59" : `${String(hour + 1).padStart(2, "0")}:00`;
  return { startTime, endTime };
}

function formatRepeatDescription(
  occ: CalendarOccurrence,
  root?: Entity<"calendarEvent">,
): string {
  const src = root?.data ?? occ.data;
  const rep = src.repeat;
  if (!rep || rep === "none") {
    return occ.isRecurring ? "重复日程" : "";
  }
  const interval = src.repeatInterval ?? 1;
  let text =
    interval <= 1 ? REPEAT_LABELS[rep] : `每 ${interval} ${REPEAT_UNIT[rep]}`;
  if (rep === "weekly" && src.repeatWeekdays && src.repeatWeekdays.length > 0) {
    const days = [...src.repeatWeekdays]
      .sort()
      .map((d) => WEEKDAY_LABEL_BY_ISO[d] ?? d)
      .join("、");
    text += `（周${days}）`;
  }
  if (src.repeatUntil) {
    text += ` · 截至 ${src.repeatUntil}`;
  }
  if (occ.isOverride) {
    text += " · 此日程已单次调整";
  }
  return text;
}

function formatOccurrenceSpan(occ: CalendarOccurrence): string {
  const multiDay = occ.startDay !== occ.endDay;
  if (occ.allDay) {
    return multiDay
      ? `${formatDayShort(occ.startDay)} – ${formatDayShort(occ.endDay)} · 全天`
      : `${formatDayHeading(occ.startDay)} · 全天`;
  }
  const startClock = occ.data.startTime ?? occ.startTime ?? "";
  const endClock = occ.data.endTime ?? occ.endTime ?? "";
  if (multiDay) {
    return `${formatDayShort(occ.startDay)} ${startClock} – ${formatDayShort(occ.endDay)} ${endClock}`;
  }
  return `${formatDayHeading(occ.startDay)} · ${startClock}${endClock ? `–${endClock}` : ""}`;
}

function layoutGridColumns(
  items: readonly Extract<UnifiedTimelineItem, { kind: "event" | "task" }>[],
): Map<string, { col: number; colCount: number }> {
  const result = new Map<string, { col: number; colCount: number }>();
  const sorted = [...items].sort(
    (a, b) =>
      a.startMin - b.startMin ||
      b.endMin - b.startMin - (a.endMin - a.startMin) ||
      a.key.localeCompare(b.key),
  );
  let cluster: typeof sorted = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const placed: { key: string; col: number }[] = [];
    for (const item of cluster) {
      const visualEnd = Math.max(item.startMin + 25, item.endMin);
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(visualEnd);
      } else {
        colEnds[col] = visualEnd;
      }
      placed.push({ key: item.key, col });
    }
    const colCount = Math.max(1, colEnds.length);
    for (const p of placed) {
      result.set(p.key, { col: p.col, colCount });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of sorted) {
    const visualEnd = Math.max(item.startMin + 25, item.endMin);
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      flush();
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, visualEnd);
  }
  flush();
  return result;
}

export function MobileSchedule({
  initialDay,
  onOpenFeature,
}: {
  initialDay?: string;
  onOpenFeature?: (key: FeatureKey) => void;
} = {}) {
  const { isEnabled } = useReleaseChannel();
  const { entities } = useEntities(
    "calendarEvent",
    "importantDay",
    "focus",
    "session",
    "domain",
  );
  const { tasks, pending: taskPending } = useTasks();

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayIso = today();
  const clock = useMemo(() => nowShanghaiClock(now), [now]);
  const nowMin = clock.minutes;
  const firstDay = initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) ? initialDay : todayIso;
  const [selectedDay, setSelectedDay] = useCurrentPeriod(todayIso, firstDay);
  const [visibleMonth, setVisibleMonth] = useCurrentPeriod(todayIso.slice(0, 7), firstDay.slice(0, 7));
  const [monthOpen, setMonthOpen] = useState(false);

  const [mode, setMode] = usePreference<ScheduleViewMode>(
    "mobile-schedule-mode",
    "compact",
  );
  const [showTrace, setShowTrace] = usePreference<boolean>(
    "schedule-show-trace",
    false,
  );

  // Sync external initialDay prop updates
  useEffect(() => {
    if (initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay)) {
      setSelectedDay(initialDay);
      setVisibleMonth(initialDay.slice(0, 7));
    }
  }, [initialDay]);

  // Sheets & modals state
  const [detailOcc, setDetailOcc] = useState<CalendarOccurrence | null>(null);
  const [editorState, setEditorState] = useState<{
    open: boolean;
    occurrence: CalendarOccurrence | null;
    prefillHour?: number;
  }>({ open: false, occurrence: null });
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [traceNotice, setTraceNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!traceNotice) return;
    const timer = window.setTimeout(() => setTraceNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [traceNotice]);

  // Narrowed entity collections
  const allCalendarEvents = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"calendarEvent"> => e.type === "calendarEvent",
      ),
    [entities],
  );
  const calendarEventById = useMemo(
    () => new Map(allCalendarEvents.map((e) => [e.id, e])),
    [allCalendarEvents],
  );
  const importantDays = useMemo(
    () =>
      entities.filter((e) => e.type === "importantDay" && !e.deleted),
    [entities],
  );
  const focuses = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"focus"> => e.type === "focus" && !e.deleted,
      ),
    [entities],
  );
  const focusById = useMemo(
    () => new Map(focuses.map((f) => [f.id, f])),
    [focuses],
  );
  const sessions = useMemo(
    () =>
      entities.filter(
        (e): e is Entity<"session"> => e.type === "session" && !e.deleted,
      ),
    [entities],
  );
  const domainsById = useMemo(
    () =>
      new Map(
        entities
          .filter(
            (e): e is Entity<"domain"> => e.type === "domain" && !e.deleted,
          )
          .map((d) => [d.id, d]),
      ),
    [entities],
  );

  const blockers = useMemo(() => taskBlockers(tasks), [tasks]);
  const taskIssueIds = useMemo(
    () =>
      new Set(
        taskPending
          .filter((op) => op.state === "conflict" || op.state === "error")
          .map((op) => op.entityId),
      ),
    [taskPending],
  );
  const taskById = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks],
  );

  // Calendar grid & week strip days
  const weekMonday = useMemo(
    () => weekStartMonday(selectedDay),
    [selectedDay],
  );
  const weekDays = useMemo(() => weekDaysFrom(weekMonday), [weekMonday]);
  const monthDays = useMemo(
    () => monthGridDays(visibleMonth),
    [visibleMonth],
  );

  const rangeStart = monthOpen
    ? monthDays[0]! < weekDays[0]!
      ? monthDays[0]!
      : weekDays[0]!
    : weekDays[0]!;
  const rangeEnd = monthOpen
    ? monthDays[41]! > weekDays[6]!
      ? monthDays[41]!
      : weekDays[6]!
    : weekDays[6]!;

  const rangeOccurrences = useMemo(
    () => expandCalendarEvents(allCalendarEvents, rangeStart, rangeEnd),
    [allCalendarEvents, rangeStart, rangeEnd],
  );

  const occurrencesByDay = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>();
    for (const occ of rangeOccurrences) {
      const bucket = map.get(occ.day);
      if (bucket) bucket.push(occ);
      else map.set(occ.day, [occ]);
    }
    return map;
  }, [rangeOccurrences]);

  const timedTaskDaysSet = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) {
      if (t.status === "discarded" || !t.scheduleTime) continue;
      if (t.schedule.kind === "day" || t.schedule.kind === "deadline") {
        set.add(t.schedule.date);
      }
    }
    return set;
  }, [tasks]);

  const importantDayMarks = useMemo(() => {
    const checkDays = monthOpen
      ? Array.from(new Set([...weekDays, ...monthDays]))
      : weekDays;
    const set = new Set<string>();
    for (const d of checkDays) {
      if (importantDaysOn(importantDays, d).length > 0) {
        set.add(d);
      }
    }
    return set;
  }, [monthOpen, weekDays, monthDays, importantDays]);

  const dayOccurrences = useMemo(
    () => occurrencesByDay.get(selectedDay) ?? [],
    [occurrencesByDay, selectedDay],
  );
  const allDayEvents = useMemo(
    () => dayOccurrences.filter((o) => o.allDay),
    [dayOccurrences],
  );
  const timedEvents = useMemo(
    () => dayOccurrences.filter((o) => !o.allDay),
    [dayOccurrences],
  );
  const dayImportantDays = useMemo(
    () => importantDaysOn(importantDays, selectedDay),
    [importantDays, selectedDay],
  );
  const dayTimedTasks = useMemo(
    () => timedTasksOn(tasks, selectedDay),
    [tasks, selectedDay],
  );
  const unscheduledTasks = useMemo(
    () => unscheduledTasksForDay(tasks, selectedDay, todayIso),
    [tasks, selectedDay, todayIso],
  );
  const dayTraces = useMemo(
    () =>
      showTrace
        ? actualTraceOn(sessions, domainsById, selectedDay, now)
        : [],
    [showTrace, sessions, domainsById, selectedDay, now],
  );

  const timeline = useMemo(
    () =>
      buildTimedTimeline(
        selectedDay,
        timedEvents,
        dayTimedTasks,
        dayTraces,
        showTrace,
        todayIso,
        nowMin,
      ),
    [
      selectedDay,
      timedEvents,
      dayTimedTasks,
      dayTraces,
      showTrace,
      todayIso,
      nowMin,
    ],
  );

  // Auto-scroll 24-hour grid to current hour or 08:00 when entering grid mode or changing day
  const gridScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode !== "grid") return;
    const el = gridScrollRef.current;
    if (!el) return;
    const targetHour =
      selectedDay === todayIso
        ? Math.max(0, Math.floor(nowMin / 60) - 1)
        : 8;
    el.scrollTop = Math.max(0, targetHour * HOUR_PX - 12);
    // Only auto-scroll on mode switch or selectedDay change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedDay]);

  const gridTimedItems = useMemo(
    () =>
      timeline.filter(
        (
          item,
        ): item is Extract<UnifiedTimelineItem, { kind: "event" | "task" }> =>
          item.kind === "event" || item.kind === "task",
      ),
    [timeline],
  );
  const gridColumns = useMemo(
    () => layoutGridColumns(gridTimedItems),
    [gridTimedItems],
  );

  const selectDay = (iso: string) => {
    setSelectedDay(iso);
    setVisibleMonth(iso.slice(0, 7));
  };

  const stepPrev = () => {
    if (monthOpen) {
      setVisibleMonth((m) => shiftMonth(m, -1));
    } else {
      selectDay(shiftDay(selectedDay, -7));
    }
  };

  const stepNext = () => {
    if (monthOpen) {
      setVisibleMonth((m) => shiftMonth(m, 1));
    } else {
      selectDay(shiftDay(selectedDay, 7));
    }
  };

  function handleToggleTask(task: Task) {
    perform(
      (async () => {
        if (task.status === "completed") {
          await enqueueTask("reopen", task.id);
        } else {
          await enqueueTask("complete", task.id);
        }
        void synchronize();
      })(),
    );
  }

  function hasDayScheduleDot(iso: string): boolean {
    return (
      (occurrencesByDay.get(iso)?.length ?? 0) > 0 ||
      timedTaskDaysSet.has(iso)
    );
  }

  const nowInsertIdx = useMemo(() => {
    if (selectedDay !== todayIso || timeline.length === 0) return -1;
    const idx = timeline.findIndex((item) => item.startMin > nowMin);
    return idx === -1 ? timeline.length : idx;
  }, [selectedDay, todayIso, timeline, nowMin]);

  const activeEditingTask = editingTaskId
    ? (taskById.get(editingTaskId) ?? null)
    : null;

  const summaryParts: string[] = [];
  if (dayOccurrences.length > 0) summaryParts.push(`${dayOccurrences.length} 项日程`);
  if (dayTimedTasks.length > 0) summaryParts.push(`${dayTimedTasks.length} 项任务`);
  if (showTrace && dayTraces.length > 0) summaryParts.push(`${dayTraces.length} 段轨迹`);

  return (
    <>
      <MobileToolbar>
        <button
          type="button"
          className="msch-nav-pill"
          onClick={() => setUnscheduledOpen(true)}
        >
          <span>待排</span>
          {unscheduledTasks.length > 0 && (
            <span className="msch-nav-badge">{unscheduledTasks.length}</span>
          )}
        </button>
        <button
          type="button"
          className="msch-nav-add"
          aria-label="新建日程"
          onClick={() =>
            setEditorState({ open: true, occurrence: null, prefillHour: undefined })
          }
        >
          <Icon name="plus" size={16} />
        </button>
      </MobileToolbar>

      <InkScreen>
        {/* Date Header + 7-Day Week Strip / Collapsible Month Grid */}
        <InkCard className="msch-cal-card">
          <div className="msch-cal-head">
            <button
              type="button"
              className="mk-month-nav"
              aria-label={monthOpen ? "上一月" : "上一周"}
              onClick={stepPrev}
            >
              <Icon name="chevron-left" size={16} />
            </button>
            <button
              type="button"
              className="msch-month-trigger"
              aria-expanded={monthOpen}
              onClick={() => setMonthOpen((v) => !v)}
            >
              <span>{monthTitle(visibleMonth)}</span>
              <Icon
                name={monthOpen ? "chevron-up" : "chevron-down"}
                size={14}
              />
            </button>
            <button
              type="button"
              className="mk-month-nav"
              aria-label={monthOpen ? "下一月" : "下一周"}
              onClick={stepNext}
            >
              <Icon name="chevron-right" size={16} />
            </button>
            {selectedDay !== todayIso && (
              <button
                type="button"
                className="msch-cal-today"
                onClick={() => {
                  selectDay(todayIso);
                  setMonthOpen(false);
                }}
              >
                今天
              </button>
            )}
          </div>

          {monthOpen ? (
            <>
              <div className="msch-month-weekdays" aria-hidden="true">
                {WEEKDAY_OPTIONS.map(([, label]) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
              <div className="msch-month-grid">
                {monthDays.map((iso) => {
                  const isOutside = !iso.startsWith(visibleMonth);
                  const isActive = iso === selectedDay;
                  const isToday = iso === todayIso;
                  const hasSched = hasDayScheduleDot(iso);
                  const hasImp = importantDayMarks.has(iso);
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={
                        "msch-month-cell" +
                        (isOutside ? " outside" : "") +
                        (isToday ? " today" : "") +
                        (isActive ? " active" : "")
                      }
                      onClick={() => {
                        selectDay(iso);
                        setMonthOpen(false);
                      }}
                    >
                      <span>{Number(iso.slice(8, 10))}</span>
                      <span className="msch-day-dots">
                        {hasSched && <span className="msch-dot" />}
                        {hasImp && <span className="msch-dot important" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="msch-week-grid">
              {weekDays.map((iso) => {
                const isActive = iso === selectedDay;
                const isToday = iso === todayIso;
                const hasSched = hasDayScheduleDot(iso);
                const hasImp = importantDayMarks.has(iso);
                return (
                  <button
                    key={iso}
                    type="button"
                    className={
                      "msch-week-cell" +
                      (isToday ? " today" : "") +
                      (isActive ? " active" : "")
                    }
                    onClick={() => selectDay(iso)}
                  >
                    <small>{isToday ? "今" : weekdayChar(iso)}</small>
                    <strong>{Number(iso.slice(8, 10))}</strong>
                    <span className="msch-day-dots">
                      {hasSched && <span className="msch-dot" />}
                      {hasImp && <span className="msch-dot important" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="msch-day-summary">
            <strong>
              {formatDayHeading(selectedDay)}
              {selectedDay === todayIso ? " · 今天" : ""}
            </strong>
            <span>
              {summaryParts.length > 0 ? summaryParts.join(" · ") : "空闲"}
            </span>
          </div>
        </InkCard>

        {/* View Mode Switcher + Trace Toggle */}
        <div className="msch-mode-row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <InkSegmented
              options={[
                { value: "compact" as const, label: "紧凑时间线" },
                { value: "grid" as const, label: "小时网格" },
              ]}
              value={mode}
              onChange={setMode}
            />
          </div>
          <button
            type="button"
            className={"msch-trace-toggle" + (showTrace ? " active" : "")}
            aria-pressed={showTrace}
            onClick={() => setShowTrace(!showTrace)}
          >
            {showTrace && <span className="msch-nav-dot" />}
            <span>轨迹</span>
          </button>
        </div>

        {/* All-Day & Important Days Strip */}
        {(dayImportantDays.length > 0 || allDayEvents.length > 0) && (
          <InkCard className="msch-allday-card">
            <div className="msch-allday-list">
              {dayImportantDays.map((imp) => (
                <button
                  key={imp.id}
                  type="button"
                  className="msch-allday-pill"
                  onClick={() => onOpenFeature?.("days")}
                >
                  <span className="msch-allday-main">
                    <span className="msch-allday-tag important">重要日子</span>
                    <span className="msch-allday-title">
                      {str(imp, "name", "重要日子")}
                    </span>
                  </span>
                  {onOpenFeature && (
                    <Icon name="chevron-right" size={14} />
                  )}
                </button>
              ))}
              {allDayEvents.map((occ) => {
                const swatch = TONE_MAP[toneOf(occ.data.tone)].swatch;
                const multi = occ.startDay !== occ.endDay;
                return (
                  <button
                    key={`ad:${occ.sourceId}:${occ.occurrenceDay}`}
                    type="button"
                    className="msch-allday-pill event"
                    onClick={() => setDetailOcc(occ)}
                  >
                    <span
                      className="msch-allday-bar"
                      style={{ background: swatch }}
                    />
                    <span className="msch-allday-main">
                      <span className="msch-allday-tag">全天</span>
                      <span className="msch-allday-title">
                        {occ.data.title}
                      </span>
                    </span>
                    <span className="msch-allday-sub">
                      {occ.isRecurring ? "↻ " : ""}
                      {multi
                        ? `${formatDayShort(occ.startDay)}–${formatDayShort(occ.endDay)}`
                        : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </InkCard>
        )}

        {/* Main Content: Compact Timeline vs 24-Hour Grid */}
        {mode === "compact" ? (
          timeline.length === 0 ? (
            <InkCard>
              <InkEmpty
                text={
                  selectedDay === todayIso
                    ? "今天还没有定时安排"
                    : `${formatDayShort(selectedDay)} 还没有定时安排`
                }
              />
              <div className="msch-empty-actions">
                <button
                  type="button"
                  className="mk-pill sm solid"
                  onClick={() =>
                    setEditorState({
                      open: true,
                      occurrence: null,
                      prefillHour: undefined,
                    })
                  }
                >
                  <Icon name="plus" size={14} />
                  <span>新建日程</span>
                </button>
                {unscheduledTasks.length > 0 && (
                  <button
                    type="button"
                    className="mk-pill sm"
                    onClick={() => setUnscheduledOpen(true)}
                  >
                    <span>从待排任务安排 ({unscheduledTasks.length})</span>
                  </button>
                )}
              </div>
            </InkCard>
          ) : (
            <div className="msch-timeline-list">
              {timeline.map((item, idx) => (
                <React.Fragment key={item.key}>
                  {idx === nowInsertIdx && (
                    <div className="msch-now-line" aria-label={`此刻 ${clock.hhmm}`}>
                      <span className="msch-now-pill">此刻 {clock.hhmm}</span>
                      <span className="msch-now-rule" />
                    </div>
                  )}
                  <CompactTimelineRow
                    item={item}
                    focusById={focusById}
                    blockers={blockers}
                    taskIssueIds={taskIssueIds}
                    onOpenEvent={setDetailOcc}
                    onToggleTask={handleToggleTask}
                    onOpenTask={(t) => setEditingTaskId(t.id)}
                  />
                </React.Fragment>
              ))}
              {nowInsertIdx === timeline.length && (
                <div className="msch-now-line" aria-label={`此刻 ${clock.hhmm}`}>
                  <span className="msch-now-pill">此刻 {clock.hhmm}</span>
                  <span className="msch-now-rule" />
                </div>
              )}
            </div>
          )
        ) : (
          <InkCard className="msch-grid-card">
            <div className="msch-grid-hint">
              <span>轻点空白时段可快速新建日程</span>
              {showTrace && dayTraces.length > 0 && <span>右侧为实际轨迹</span>}
            </div>
            <div className="msch-grid-scroll" ref={gridScrollRef}>
              <div
                className="msch-grid-body"
                style={{ height: 24 * HOUR_PX }}
              >
                <div className="msch-grid-hours" aria-hidden="true">
                  {HOURS.map((h) => (
                    <div key={h} className="msch-grid-hour-lbl">
                      {String(h).padStart(2, "0")}:00
                    </div>
                  ))}
                </div>

                <div className="msch-grid-canvas">
                  <div className="msch-grid-main">
                    {HOURS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        className="msch-grid-slot"
                        aria-label={`在 ${String(h).padStart(2, "0")}:00 新建日程`}
                        onClick={() =>
                          setEditorState({
                            open: true,
                            occurrence: null,
                            prefillHour: h,
                          })
                        }
                      />
                    ))}

                    {/* Current time hairline */}
                    {selectedDay === todayIso && (
                      <div
                        className="msch-grid-now"
                        style={{ top: (nowMin / 60) * HOUR_PX }}
                      >
                        <span className="msch-grid-now-dot" />
                        <span className="msch-grid-now-bar" />
                      </div>
                    )}

                    {/* Timed events & tasks */}
                    {gridTimedItems.map((item) => {
                      const pos = gridColumns.get(item.key) ?? {
                        col: 0,
                        colCount: 1,
                      };
                      const top = (item.startMin / 60) * HOUR_PX;
                      const spanMin = Math.max(25, item.endMin - item.startMin);
                      const height = Math.max(28, (spanMin / 60) * HOUR_PX - 2);
                      const widthPct = 100 / pos.colCount;
                      const leftPct = pos.col * widthPct;

                      if (item.kind === "event") {
                        const occ = item.occurrence;
                        const swatch = TONE_MAP[toneOf(occ.data.tone)].swatch;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className={
                              "msch-grid-ev" + (item.isPast ? " past" : "")
                            }
                            style={{
                              top,
                              height,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                            }}
                            onClick={() => setDetailOcc(occ)}
                          >
                            <span
                              className="msch-ev-stripe"
                              style={{ background: swatch }}
                            />
                            <span className="msch-grid-ev-title">
                              {occ.data.title}
                            </span>
                            {height >= 36 && (
                              <span className="msch-grid-ev-sub">
                                {item.startTime}
                                {item.endTime ? `–${item.endTime}` : ""}
                                {occ.isRecurring ? " ↻" : ""}
                              </span>
                            )}
                          </button>
                        );
                      }

                      const task = item.task;
                      const isDone = task.status === "completed";
                      const waits =
                        task.status === "pending"
                          ? (blockers.get(task.id)?.length ?? 0)
                          : 0;
                      const canCheck =
                        (isDone || waits === 0) && !taskIssueIds.has(task.id);
                      return (
                        <div
                          key={item.key}
                          className={"msch-grid-tk" + (isDone ? " done" : "")}
                          style={{
                            top,
                            height,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                          }}
                        >
                          <button
                            type="button"
                            className="msch-grid-tk-check"
                            disabled={!canCheck}
                            aria-label={(isDone ? "恢复 " : "完成 ") + task.title}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleTask(task);
                            }}
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              aria-hidden="true"
                            >
                              {isDone ? (
                                <>
                                  <circle
                                    cx="12"
                                    cy="12"
                                    r="10"
                                    fill="var(--solid)"
                                  />
                                  <path
                                    d="M7.5 12.2 10.6 15.2 16.6 9.2"
                                    fill="none"
                                    stroke="var(--solid-text)"
                                    strokeWidth="2.4"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </>
                              ) : (
                                <circle
                                  cx="12"
                                  cy="12"
                                  r="9.2"
                                  fill="none"
                                  stroke="var(--line-3)"
                                  strokeWidth="2.2"
                                />
                              )}
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="msch-grid-tk-btn"
                            onClick={() => setEditingTaskId(task.id)}
                          >
                            <span className="msch-grid-tk-title">
                              {task.title}
                            </span>
                            {height >= 36 && (
                              <span className="msch-grid-ev-sub">
                                {item.startTime}
                                {task.scheduleDuration
                                  ? ` · ${formatDurationMinutes(task.scheduleDuration)}`
                                  : ""}
                              </span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Slim side track for Actual Traces when enabled & present */}
                  {showTrace && dayTraces.length > 0 && (
                    <div
                      className="msch-grid-trace-lane"
                      aria-label="实际推进轨迹"
                    >
                      {dayTraces.map((tr) => {
                        const top = (tr.startMin / 60) * HOUR_PX;
                        const height = Math.max(
                          18,
                          ((tr.endMin - tr.startMin) / 60) * HOUR_PX,
                        );
                        return (
                          <button
                            key={tr.id}
                            type="button"
                            className={
                              "msch-grid-trace-block" +
                              (tr.running ? " live" : "")
                            }
                            style={{ top, height }}
                            onClick={() =>
                              setTraceNotice(
                                `实际 · ${tr.startTime}–${tr.endTime} · ${tr.title} · ${formatDurationMinutes(tr.durationMin) || `${tr.durationMin} 分钟`}`,
                              )
                            }
                          >
                            <span className="msch-grid-trace-title">
                              {tr.title}
                            </span>
                            {height >= 30 && (
                              <span>{tr.durationMin}m</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </InkCard>
        )}
      </InkScreen>

      {traceNotice && (
        <div className="mk-undo-toast" role="status">
          <span>{traceNotice}</span>
          <button type="button" onClick={() => setTraceNotice(null)}>
            知道了
          </button>
        </div>
      )}

      {/* Event Detail Sheet */}
      <EventDetailSheet
        occurrence={detailOcc}
        allCalendarEvents={allCalendarEvents}
        calendarEventById={calendarEventById}
        focusById={focusById}
        onOpenFeature={onOpenFeature && isEnabled("focus") ? onOpenFeature : undefined}
        onEdit={(occ) => {
          setDetailOcc(null);
          setEditorState({ open: true, occurrence: occ, prefillHour: undefined });
        }}
        onClose={() => setDetailOcc(null)}
      />

      {/* Event Create / Edit Sheet */}
      <EventEditorSheet
        open={editorState.open}
        occurrence={editorState.occurrence}
        prefillHour={editorState.prefillHour}
        selectedDay={selectedDay}
        todayIso={todayIso}
        nowMin={nowMin}
        allCalendarEvents={allCalendarEvents}
        calendarEventById={calendarEventById}
        focuses={focuses}
        onClose={() =>
          setEditorState({ open: false, occurrence: null, prefillHour: undefined })
        }
      />

      {/* Time-Blocking Unscheduled Tasks Sheet */}
      <TimeBlockingSheet
        open={unscheduledOpen}
        selectedDay={selectedDay}
        todayIso={todayIso}
        nowMin={nowMin}
        tasks={unscheduledTasks}
        timedOccurrences={timedEvents}
        timedTasks={dayTimedTasks}
        onOpenFeature={onOpenFeature}
        onClose={() => setUnscheduledOpen(false)}
      />

      {/* Quick Timed Task Editor Sheet */}
      <TaskTimeBlockSheet
        task={activeEditingTask}
        blockers={blockers}
        taskIssueIds={taskIssueIds}
        todayIso={todayIso}
        onToggleTask={handleToggleTask}
        onOpenFeature={onOpenFeature}
        onClose={() => setEditingTaskId(null)}
      />
    </>
  );
}

/* ─────────────────────────── Compact Timeline Row ─────────────────────────── */

function CompactTimelineRow({
  item,
  focusById,
  blockers,
  taskIssueIds,
  onOpenEvent,
  onToggleTask,
  onOpenTask,
}: {
  item: UnifiedTimelineItem;
  focusById: Map<string, Entity<"focus">>;
  blockers: Map<string, string[]>;
  taskIssueIds: Set<string>;
  onOpenEvent: (occ: CalendarOccurrence) => void;
  onToggleTask: (task: Task) => void;
  onOpenTask: (task: Task) => void;
}) {
  if (item.kind === "event") {
    const occ = item.occurrence;
    const swatch = TONE_MAP[toneOf(occ.data.tone)].swatch;
    const focusTitle = occ.data.focusId
      ? (focusById.get(occ.data.focusId)?.data.title ?? "")
      : "";
    const timeText =
      occ.startDay !== occ.endDay
        ? `${formatDayShort(occ.startDay)} ${occ.data.startTime ?? ""} – ${formatDayShort(occ.endDay)} ${occ.data.endTime ?? ""}`
        : `${item.startTime}${item.endTime ? `–${item.endTime}` : ""}`;

    return (
      <div className={"msch-tl-row" + (item.isPast ? " past" : "")}>
        <div className="msch-tl-time">
          <strong>{item.startTime}</strong>
          {item.endTime && <small>{item.endTime}</small>}
        </div>
        <div className="msch-tl-axis">
          <span
            className="msch-tl-node"
            style={{
              background: swatch,
              opacity: item.isPast ? 0.56 : 1,
            }}
          />
        </div>
        <div className="msch-tl-card-wrap">
          <button
            type="button"
            className={"msch-ev-card" + (item.isPast ? " past" : "")}
            onClick={() => onOpenEvent(occ)}
          >
            <span className="msch-ev-stripe" style={{ background: swatch }} />
            <span className="msch-ev-title">{occ.data.title}</span>
            <span className="msch-item-meta">
              <span className="msch-meta-seg">{timeText}</span>
              {occ.data.location && (
                <span className="msch-meta-seg">· {occ.data.location}</span>
              )}
              {occ.isRecurring && (
                <span className="msch-meta-seg" aria-label="重复日程">
                  ↻
                </span>
              )}
              {focusTitle && (
                <span className="msch-focus-pill">
                  <span>◎</span>
                  <span>{focusTitle}</span>
                </span>
              )}
            </span>
          </button>
        </div>
      </div>
    );
  }

  if (item.kind === "task") {
    const task = item.task;
    const isDone = task.status === "completed";
    const waits =
      task.status === "pending" ? (blockers.get(task.id)?.length ?? 0) : 0;
    const canCheck = (isDone || waits === 0) && !taskIssueIds.has(task.id);
    const durText = formatDurationMinutes(task.scheduleDuration);
    const focusTitle = task.focusId
      ? (focusById.get(task.focusId)?.data.title ?? "")
      : "";

    return (
      <div className={"msch-tl-row" + (isDone ? " past" : "")}>
        <div className="msch-tl-time">
          <strong>{item.startTime}</strong>
          {item.endTime && <small>{item.endTime}</small>}
        </div>
        <div className="msch-tl-axis">
          <span className={"msch-tl-node task" + (isDone ? " done" : "")} />
        </div>
        <div className="msch-tl-card-wrap">
          <div className={"msch-tk-card" + (isDone ? " done" : "")}>
            <div className="msch-tk-ring">
              <InkRing
                done={isDone}
                disabled={!canCheck}
                label={(isDone ? "恢复 " : "完成 ") + task.title}
                onClick={() => onToggleTask(task)}
              />
            </div>
            <button
              type="button"
              className="msch-tk-body"
              onClick={() => onOpenTask(task)}
            >
              <span className={"msch-tk-title" + (isDone ? " done" : "")}>
                {task.title}
              </span>
              <span className="msch-item-meta">
                <span className="msch-meta-seg">
                  {item.startTime}
                  {item.endTime ? `–${item.endTime}` : ""}
                </span>
                {durText && <span className="msch-dur-badge">{durText}</span>}
                {waits > 0 && (
                  <span className="msch-meta-seg warn">↳ 等 {waits} 项</span>
                )}
                {focusTitle && (
                  <span className="msch-focus-pill">
                    <span>◎</span>
                    <span>{focusTitle}</span>
                  </span>
                )}
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Actual trace block
  const tr: ActualTraceBlock = item.trace;
  const durLabel =
    formatDurationMinutes(tr.durationMin) || `${tr.durationMin} 分钟`;
  return (
    <div className="msch-tl-row">
      <div className="msch-tl-time">
        <strong>{tr.startTime}</strong>
        <small>{tr.endTime}</small>
      </div>
      <div className="msch-tl-axis">
        <span className={"msch-tl-node trace" + (tr.running ? " live" : "")} />
      </div>
      <div className="msch-tl-card-wrap">
        <div className={"msch-trace-strip" + (tr.running ? " live" : "")}>
          {tr.running && <span className="msch-live-dot" />}
          <span className="msch-trace-text">
            实际 · {tr.startTime}–{tr.endTime} · {tr.title} · {durLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── Event Detail Sheet ─────────────────────────── */

function EventDetailSheet({
  occurrence,
  allCalendarEvents,
  calendarEventById,
  focusById,
  onOpenFeature,
  onEdit,
  onClose,
}: {
  occurrence: CalendarOccurrence | null;
  allCalendarEvents: readonly Entity<"calendarEvent">[];
  calendarEventById: Map<string, Entity<"calendarEvent">>;
  focusById: Map<string, Entity<"focus">>;
  onOpenFeature?: (key: FeatureKey) => void;
  onEdit: (occ: CalendarOccurrence) => void;
  onClose: () => void;
}) {
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    setDeleteMenuOpen(false);
  }, [occurrence?.sourceId, occurrence?.occurrenceDay]);

  const root = occurrence?.seriesId
    ? calendarEventById.get(occurrence.seriesId)
    : occurrence
      ? calendarEventById.get(occurrence.sourceId)
      : undefined;
  const swatch = occurrence
    ? TONE_MAP[toneOf(occurrence.data.tone)].swatch
    : TONE_MAP.default.swatch;
  const repeatText = occurrence ? formatRepeatDescription(occurrence, root) : "";
  const focusTitle = occurrence?.data.focusId
    ? (focusById.get(occurrence.data.focusId)?.data.title ?? "")
    : "";

  function executeDelete(scope: CalendarEditScope) {
    if (!occurrence || busy) return;
    setBusy(true);
    setError("");
    void (async () => {
      try {
        const writes = planDeleteOccurrence(
          allCalendarEvents,
          occurrence,
          scope,
        );
        await commitCalendarWrites(writes, allCalendarEvents);
        void synchronize();
        onClose();
      } catch (err) {
        setError(scheduleErrorText(err));
      } finally {
        setBusy(false);
      }
    })();
  }

  const isRecurring = Boolean(
    occurrence && (occurrence.isRecurring || occurrence.seriesId !== null),
  );

  return (
    <>
      <InkSheet
        open={Boolean(occurrence)}
        title="日程详情"
        leftLabel="关闭"
        rightLabel="编辑"
        rightDisabled={busy || !occurrence}
        onClose={onClose}
        onRight={() => {
          if (occurrence) onEdit(occurrence);
        }}
      >
        {occurrence && (
          <>
            {error && (
              <div className="msch-error-banner" role="alert">
                {error}
              </div>
            )}

            <div className="msch-detail-hero">
              <span
                className="msch-ev-stripe"
                style={{ background: swatch }}
              />
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                  minWidth: 0,
                  paddingLeft: 4,
                }}
              >
                <div className="msch-detail-title">{occurrence.data.title}</div>
                <div className="msch-detail-sub">
                  {formatOccurrenceSpan(occurrence)}
                </div>
              </div>
            </div>

            {(repeatText || occurrence.data.location || focusTitle) && (
              <div className="mk-form-group">
                {repeatText && (
                  <div className="mk-form-row">
                    <span className="mk-form-label">重复</span>
                    <span
                      style={{
                        fontSize: 14,
                        color: "var(--text)",
                        textAlign: "right",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {repeatText}
                    </span>
                  </div>
                )}
                {occurrence.data.location && (
                  <div className="mk-form-row">
                    <span className="mk-form-label">地点</span>
                    <span
                      style={{
                        fontSize: 14,
                        color: "var(--text)",
                        textAlign: "right",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {occurrence.data.location}
                    </span>
                  </div>
                )}
                {focusTitle && (
                  <div className="mk-form-row">
                    <span className="mk-form-label">关联焦点</span>
                    {onOpenFeature ? (
                      <button
                        type="button"
                        className="mk-text-btn accent"
                        style={{ padding: 0 }}
                        onClick={() => {
                          onClose();
                          onOpenFeature("focus");
                        }}
                      >
                        <span>◎ {focusTitle}</span>
                      </button>
                    ) : (
                      <span style={{ fontSize: 14, color: "var(--text)" }}>
                        ◎ {focusTitle}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {occurrence.data.note && (
              <>
                <InkSectionLabel title="备注" />
                <InkCard variant="tight" className="raised">
                  <p className="msch-detail-note selectable-text">{occurrence.data.note}</p>
                </InkCard>
              </>
            )}

            <div className="msch-sheet-actions">
              <button
                type="button"
                className="mk-pill lg full solid"
                disabled={busy}
                onClick={() => onEdit(occurrence)}
              >
                <Icon name="edit" size={15} />
                <span>编辑日程</span>
              </button>
              <button
                type="button"
                className="mk-pill lg full danger"
                disabled={busy}
                onClick={() => setDeleteMenuOpen(true)}
              >
                <Icon name="trash" size={15} />
                <span>删除日程</span>
              </button>
            </div>
          </>
        )}
      </InkSheet>

      <InkActionSheet
        open={Boolean(occurrence) && deleteMenuOpen}
        title={isRecurring ? "删除重复日程" : "确认删除此日程？"}
        onClose={() => setDeleteMenuOpen(false)}
        items={
          isRecurring && occurrence
            ? [
                {
                  label: `仅这一次（${occurrence.occurrenceDay}）`,
                  onClick: () => executeDelete("single"),
                },
                {
                  label: "此日程及以后",
                  onClick: () => executeDelete("following"),
                },
                {
                  label: "全部系列日程",
                  danger: true,
                  onClick: () => executeDelete("all"),
                },
              ]
            : [
                {
                  label: "删除日程",
                  danger: true,
                  onClick: () => executeDelete("all"),
                },
              ]
        }
      />
    </>
  );
}

/* ─────────────────────────── Create / Edit Event Sheet ─────────────────────────── */

function EventEditorSheet({
  open,
  occurrence,
  prefillHour,
  selectedDay,
  todayIso,
  nowMin,
  allCalendarEvents,
  calendarEventById,
  focuses,
  onClose,
}: {
  open: boolean;
  occurrence: CalendarOccurrence | null;
  prefillHour?: number;
  selectedDay: string;
  todayIso: string;
  nowMin: number;
  allCalendarEvents: readonly Entity<"calendarEvent">[];
  calendarEventById: Map<string, Entity<"calendarEvent">>;
  focuses: readonly Entity<"focus">[];
  onClose: () => void;
}) {
  const { isEnabled } = useReleaseChannel();
  const focusEnabled = isEnabled("focus");
  const [title, setTitle] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [startDay, setStartDay] = useState(selectedDay);
  const [endDay, setEndDay] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [tone, setTone] = useState<ScheduleTone>("default");
  const [repeat, setRepeat] = useState<ScheduleRepeat>("none");
  const [repeatInterval, setRepeatInterval] = useState("1");
  const [repeatWeekdays, setRepeatWeekdays] = useState<string[]>([]);
  const [repeatUntil, setRepeatUntil] = useState("");
  const [location, setLocation] = useState("");
  const [focusId, setFocusId] = useState("");
  const [initialFocusId, setInitialFocusId] = useState("");
  const [note, setNote] = useState("");

  const [initialStartDay, setInitialStartDay] = useState(selectedDay);
  const [initialEndDay, setInitialEndDay] = useState("");
  const [scopePromptOpen, setScopePromptOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setScopePromptOpen(false);
    setSaving(false);

    if (!occurrence) {
      const def = defaultTimeWindow(selectedDay, todayIso, nowMin, prefillHour);
      setTitle("");
      setAllDay(false);
      setStartDay(selectedDay);
      setEndDay("");
      setInitialStartDay(selectedDay);
      setInitialEndDay("");
      setStartTime(def.startTime);
      setEndTime(def.endTime);
      setTone("default");
      setRepeat("none");
      setRepeatInterval("1");
      setRepeatWeekdays([String(isoWeekday(selectedDay))]);
      setRepeatUntil("");
      setLocation("");
      setFocusId("");
      setInitialFocusId("");
      setNote("");
      return;
    }

    const root = occurrence.seriesId
      ? calendarEventById.get(occurrence.seriesId)
      : calendarEventById.get(occurrence.sourceId);
    const recSource = root?.data ?? occurrence.data;

    const initStart = occurrence.startDay;
    const initEnd =
      occurrence.endDay !== occurrence.startDay ? occurrence.endDay : "";

    setTitle(occurrence.data.title);
    setAllDay(occurrence.allDay);
    setStartDay(initStart);
    setEndDay(initEnd);
    setInitialStartDay(initStart);
    setInitialEndDay(initEnd);
    setStartTime(occurrence.data.startTime ?? "09:00");
    setEndTime(occurrence.data.endTime ?? "");
    setTone(toneOf(occurrence.data.tone));

    const rep = (recSource.repeat ?? "none") as ScheduleRepeat;
    setRepeat(rep);
    setRepeatInterval(String(recSource.repeatInterval ?? 1));
    setRepeatWeekdays(
      recSource.repeatWeekdays && recSource.repeatWeekdays.length > 0
        ? [...recSource.repeatWeekdays]
        : [String(isoWeekday(initStart))],
    );
    setRepeatUntil(recSource.repeatUntil ?? "");
    setLocation(occurrence.data.location ?? "");
    const initFocus = occurrence.data.focusId ?? "";
    setFocusId(initFocus);
    setInitialFocusId(initFocus);
    setNote(occurrence.data.note ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, occurrence?.sourceId, occurrence?.occurrenceDay, prefillHour, selectedDay]);

  const focusOptions = useMemo(() => {
    const rank = (s: string) =>
      s === "active" ? 0 : s === "paused" ? 1 : 2;
    return focuses
      .filter(
        (f) =>
          f.data.status === "active" ||
          f.data.status === "paused" ||
          f.id === focusId,
      )
      .sort(
        (a, b) =>
          rank(a.data.status) - rank(b.data.status) ||
          (a.data.order ?? 0) - (b.data.order ?? 0),
      );
  }, [focuses, focusId]);

  function validateForm(): string | null {
    if (!title.trim()) return "请填写日程标题";
    if (!startDay) return "请选择开始日期";
    if (endDay && endDay < startDay) return "结束日期不能早于开始日期";
    if (!allDay) {
      if (!TIME_RE.test(startTime)) return "请填写合法的开始时间";
      if (endTime && !TIME_RE.test(endTime)) return "请填写合法的结束时间";
      if (endTime && (!endDay || endDay === startDay) && endTime <= startTime) {
        return "同日日程的结束时间必须晚于开始时间";
      }
    }
    if (repeat !== "none") {
      const iv = Number(repeatInterval);
      if (!Number.isInteger(iv) || iv < 1 || iv > 365) {
        return "重复间隔需为 1–365 的整数";
      }
      if (repeat === "weekly" && repeatWeekdays.length === 0) {
        return "每周重复请至少选择一个星期";
      }
      if (repeatUntil && repeatUntil < startDay) {
        return "重复截止日不能早于开始日期";
      }
    }
    return null;
  }

  function buildChanges(scope: CalendarEditScope): CalendarEventEdit {
    const cleanTitle = title.trim();
    const cleanLocation = location.trim();
    const cleanNote = note.trim();
    const effectiveEndDay = endDay && endDay > startDay ? endDay : null;

    // Avoid shifting an entire series when opening a moved override without changing dates
    const keepUnchangedSeriesDates =
      scope !== "single" &&
      Boolean(occurrence?.isOverride) &&
      startDay === initialStartDay &&
      endDay === initialEndDay;

    const changes: CalendarEventEdit = {
      title: cleanTitle,
      allDay,
      startTime: allDay ? null : startTime,
      endTime: allDay ? null : endTime || null,
      location: cleanLocation || null,
      note: cleanNote || null,
      tone,
      ...(focusEnabled && focusId !== initialFocusId ? { focusId: focusId || null } : {}),
    };

    if (!keepUnchangedSeriesDates) {
      changes.startDay = startDay;
      changes.endDay = effectiveEndDay;
    }

    if (scope !== "single") {
      changes.repeat = repeat;
      if (repeat === "none") {
        changes.repeatInterval = null;
        changes.repeatWeekdays = null;
        changes.repeatUntil = null;
      } else {
        changes.repeatInterval = Number(repeatInterval) || 1;
        changes.repeatWeekdays =
          repeat === "weekly" ? [...repeatWeekdays].sort() : null;
        changes.repeatUntil = repeatUntil || null;
      }
    }

    return changes;
  }

  function commitEdit(scope: CalendarEditScope) {
    if (!occurrence || saving) return;
    setSaving(true);
    setError("");
    void (async () => {
      try {
        const changes = buildChanges(scope);
        const writes = planEditOccurrence(
          allCalendarEvents,
          occurrence,
          scope,
          changes,
          crypto.randomUUID(),
        );
        await commitCalendarWrites(writes, allCalendarEvents);
        void synchronize();
        onClose();
      } catch (err) {
        setError(scheduleErrorText(err));
      } finally {
        setSaving(false);
      }
    })();
  }

  function handleSaveTap() {
    const validationErr = validateForm();
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError("");

    if (!occurrence) {
      // Create new calendar event
      setSaving(true);
      void (async () => {
        try {
          const data: CalendarEventData = {
            title: title.trim(),
            allDay,
            startDay,
            tone,
            repeat,
          };
          if (endDay && endDay > startDay) data.endDay = endDay;
          if (!allDay) {
            data.startTime = startTime;
            if (endTime) data.endTime = endTime;
          }
          if (location.trim()) data.location = location.trim();
          if (note.trim()) data.note = note.trim();
          if (focusEnabled && focusId) data.focusId = focusId;
          if (repeat !== "none") {
            data.repeatInterval = Number(repeatInterval) || 1;
            if (repeat === "weekly") {
              data.repeatWeekdays = [...repeatWeekdays].sort();
            }
            if (repeatUntil) data.repeatUntil = repeatUntil;
          }
          await put("calendarEvent", data);
          void synchronize();
          onClose();
        } catch (err) {
          setError(scheduleErrorText(err));
        } finally {
          setSaving(false);
        }
      })();
      return;
    }

    if (occurrence.isRecurring || occurrence.seriesId !== null) {
      setScopePromptOpen(true);
      return;
    }

    commitEdit("all");
  }

  const toggleWeekday = (code: string) => {
    setRepeatWeekdays((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  return (
    <>
      <InkSheet
        open={open}
        title={occurrence ? "编辑日程" : "新建日程"}
        rightLabel={saving ? "保存中" : "保存"}
        rightDisabled={saving || !title.trim()}
        onClose={onClose}
        onRight={handleSaveTap}
      >
        {error && (
          <div className="msch-error-banner" role="alert">
            {error}
          </div>
        )}

        {/* Title & Location */}
        <div className="mk-form-group">
          <div className="mk-form-row">
            <input
              autoFocus={!occurrence}
              className="mk-form-input"
              placeholder="日程标题"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="mk-form-row">
            <span className="mk-form-label">地点</span>
            <input
              className="mk-form-input right"
              placeholder="可选"
              maxLength={300}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
        </div>

        {/* Date & Time */}
        <InkSectionLabel title="时间" />
        <div className="mk-form-group">
          <div className="mk-form-row">
            <span className="mk-form-label">全天</span>
            <InkSwitch checked={allDay} onChange={setAllDay} label="全天日程" />
          </div>
          <div className="mk-form-row">
            <span className="mk-form-label">开始日期</span>
            <input
              type="date"
              className="mk-form-input right"
              value={startDay}
              onChange={(e) => {
                const v = e.target.value;
                setStartDay(v);
                if (endDay && v && endDay < v) setEndDay(v);
              }}
            />
          </div>
          <div className="mk-form-row">
            <span className="mk-form-label">结束日期</span>
            <div className="msch-date-clear-wrap">
              <input
                type="date"
                className="mk-form-input right"
                min={startDay}
                value={endDay}
                aria-label="结束日期（跨日可选）"
                onChange={(e) => setEndDay(e.target.value)}
              />
              {endDay && (
                <button
                  type="button"
                  className="msch-clear-btn"
                  aria-label="清除结束日期"
                  onClick={() => setEndDay("")}
                >
                  <Icon name="close" size={11} />
                </button>
              )}
            </div>
          </div>
          {!allDay && (
            <>
              <div className="mk-form-row">
                <span className="mk-form-label">开始时间</span>
                <input
                  type="time"
                  className="mk-form-input right"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              </div>
              <div className="mk-form-row">
                <span className="mk-form-label">结束时间</span>
                <input
                  type="time"
                  className="mk-form-input right"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              </div>
            </>
          )}
        </div>

        {/* Tone Chips */}
        <InkSectionLabel title="色调标记" />
        <div className="msch-tone-row">
          {TONE_LIST.map((item) => (
            <button
              key={item.key}
              type="button"
              className={"msch-tone-chip" + (tone === item.key ? " active" : "")}
              onClick={() => setTone(item.key)}
            >
              <span
                className="msch-tone-dot"
                style={{ background: item.swatch }}
              />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Repeat Settings */}
        <InkSectionLabel title="重复规则" />
        <div className="mk-form-group">
          <div className="mk-form-row">
            <span className="mk-form-label">重复</span>
            <select
              className="mk-form-select"
              value={repeat}
              onChange={(e) => {
                const next = e.target.value as ScheduleRepeat;
                setRepeat(next);
                if (next === "weekly" && repeatWeekdays.length === 0) {
                  setRepeatWeekdays([String(isoWeekday(startDay || selectedDay))]);
                }
              }}
            >
              {(Object.keys(REPEAT_LABELS) as ScheduleRepeat[]).map((key) => (
                <option key={key} value={key}>
                  {REPEAT_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          {repeat !== "none" && (
            <>
              <div className="mk-form-row">
                <span className="mk-form-label">
                  每隔（{REPEAT_UNIT[repeat]}）
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={365}
                  className="mk-form-input right"
                  value={repeatInterval}
                  onChange={(e) => setRepeatInterval(e.target.value)}
                />
              </div>

              {repeat === "weekly" && (
                <div className="mk-form-row col">
                  <span className="mk-form-label">重复星期</span>
                  <div className="msch-weekday-grid">
                    {WEEKDAY_OPTIONS.map(([code, label]) => {
                      const active = repeatWeekdays.includes(code);
                      return (
                        <button
                          key={code}
                          type="button"
                          className={
                            "msch-weekday-chip" + (active ? " active" : "")
                          }
                          aria-pressed={active}
                          onClick={() => toggleWeekday(code)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mk-form-row">
                <span className="mk-form-label">截止日期</span>
                <div className="msch-date-clear-wrap">
                  <input
                    type="date"
                    className="mk-form-input right"
                    min={startDay}
                    value={repeatUntil}
                    aria-label="重复截止日期（可选）"
                    onChange={(e) => setRepeatUntil(e.target.value)}
                  />
                  {repeatUntil && (
                    <button
                      type="button"
                      className="msch-clear-btn"
                      aria-label="清除截止日期"
                      onClick={() => setRepeatUntil("")}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Linked Focus & Note */}
        <InkSectionLabel title={focusEnabled ? "关联与备注" : "备注"} />
        <div className="mk-form-group">
          {focusEnabled && (
            <div className="mk-form-row">
              <span className="mk-form-label">所属当下焦点</span>
              <select
                className="mk-form-select"
                value={focusId}
                onChange={(e) => setFocusId(e.target.value)}
              >
                <option value="">不关联</option>
                {focusOptions.map((f) => {
                  const tag =
                    f.data.status === "paused"
                      ? "（储备）"
                      : f.data.status === "completed"
                        ? "（已完成）"
                        : f.data.status === "archived"
                          ? "（已归档）"
                          : "";
                  return (
                    <option key={f.id} value={f.id}>
                      {f.data.title}
                      {tag}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
          <div className="mk-form-row col">
            <textarea
              className="mk-form-textarea"
              placeholder="备注（可选）"
              maxLength={10000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
      </InkSheet>

      <InkActionSheet
        open={open && scopePromptOpen && Boolean(occurrence)}
        title="保存重复日程修改"
        onClose={() => setScopePromptOpen(false)}
        items={
          occurrence
            ? [
                {
                  label: `仅这一次（${occurrence.occurrenceDay}）`,
                  onClick: () => commitEdit("single"),
                },
                {
                  label: "此日程及以后",
                  onClick: () => commitEdit("following"),
                },
                {
                  label: "全部系列日程",
                  onClick: () => commitEdit("all"),
                },
              ]
            : []
        }
      />
    </>
  );
}

/* ─────────────────────────── Time-Blocking Sheet ("待排任务") ─────────────────────────── */

function TimeBlockingSheet({
  open,
  selectedDay,
  todayIso,
  nowMin,
  tasks,
  timedOccurrences,
  timedTasks,
  onOpenFeature,
  onClose,
}: {
  open: boolean;
  selectedDay: string;
  todayIso: string;
  nowMin: number;
  tasks: readonly Task[];
  timedOccurrences: readonly CalendarOccurrence[];
  timedTasks: readonly Task[];
  onOpenFeature?: (key: FeatureKey) => void;
  onClose: () => void;
}) {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [customTime, setCustomTime] = useState("09:00");
  const [customDuration, setCustomDuration] = useState<number>(30);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setExpandedTaskId(null);
      setBusyTaskId(null);
    }
  }, [open]);

  function scheduleTask(task: Task, slot: string, duration: number) {
    if (busyTaskId) return;
    setBusyTaskId(task.id);
    perform(
      (async () => {
        try {
          await enqueueTask(
            "edit",
            task.id,
            undefined,
            { kind: "day", date: selectedDay },
            { scheduleTime: slot, scheduleDuration: duration },
          );
          void synchronize();
          if (expandedTaskId === task.id) setExpandedTaskId(null);
        } finally {
          setBusyTaskId(null);
        }
      })(),
    );
  }

  return (
    <InkSheet
      open={open}
      title={`待排任务 · ${formatDayShort(selectedDay)}`}
      leftLabel="完成"
      onClose={onClose}
    >
      {tasks.length === 0 ? (
        <InkCard variant="raised">
          <InkEmpty text="这一天没有待排任务" />
          {onOpenFeature && (
            <div className="msch-empty-actions">
              <button
                type="button"
                className="mk-pill sm"
                onClick={() => {
                  onClose();
                  onOpenFeature("tasks");
                }}
              >
                <span>前往任务模块</span>
              </button>
            </div>
          )}
        </InkCard>
      ) : (
        <InkCard variant="compact">
          {tasks.map((task, idx) => {
            const dur = task.scheduleDuration ?? 30;
            const slots = suggestFreeSlots(
              selectedDay,
              timedOccurrences,
              timedTasks,
              dur,
              todayIso,
              nowMin,
            );
            const isExpanded = expandedTaskId === task.id;
            const busy = busyTaskId === task.id;
            return (
              <React.Fragment key={task.id}>
                <div className="msch-unsched-item">
                  <div className="msch-unsched-head">
                    <span className="msch-unsched-title">{task.title}</span>
                    <span className="msch-dur-badge">
                      {formatDurationMinutes(dur)}
                    </span>
                  </div>

                  <div className="msch-unsched-slots">
                    {slots.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        className="msch-slot-btn"
                        disabled={busy}
                        onClick={() => scheduleTask(task, slot, dur)}
                      >
                        <Icon name="clock" size={12} />
                        <span>{slot}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className={"mk-chip sm" + (isExpanded ? " active" : "")}
                      disabled={busy}
                      onClick={() => {
                        if (isExpanded) {
                          setExpandedTaskId(null);
                        } else {
                          setExpandedTaskId(task.id);
                          setCustomTime(slots[0] ?? "09:00");
                          setCustomDuration(dur);
                        }
                      }}
                    >
                      自选
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="msch-custom-block">
                      <div className="msch-custom-row">
                        <span className="mk-form-label" style={{ fontSize: 13 }}>
                          开始时间
                        </span>
                        <input
                          type="time"
                          className="msch-custom-time"
                          value={customTime}
                          onChange={(e) => setCustomTime(e.target.value)}
                        />
                      </div>
                      <div className="mk-flow-chips">
                        {DURATION_PRESETS.map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            className={
                              "mk-chip sm" +
                              (customDuration === mins ? " active" : "")
                            }
                            onClick={() => setCustomDuration(mins)}
                          >
                            {mins}m
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="mk-pill sm full solid"
                        disabled={busy || !TIME_RE.test(customTime)}
                        onClick={() =>
                          scheduleTask(task, customTime, customDuration)
                        }
                      >
                        <span>
                          排入 {customTime}（{formatDurationMinutes(customDuration)}）
                        </span>
                      </button>
                    </div>
                  )}
                </div>
                {idx < tasks.length - 1 && <InkHairline />}
              </React.Fragment>
            );
          })}
        </InkCard>
      )}
    </InkSheet>
  );
}

/* ─────────────────────────── Quick Task Time-Block Editor Sheet ─────────────────────────── */

function TaskTimeBlockSheet({
  task,
  blockers,
  taskIssueIds,
  todayIso,
  onToggleTask,
  onOpenFeature,
  onClose,
}: {
  task: Task | null;
  blockers: Map<string, string[]>;
  taskIssueIds: Set<string>;
  todayIso: string;
  onToggleTask: (task: Task) => void;
  onOpenFeature?: (key: FeatureKey) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(todayIso);
  const [time, setTime] = useState("09:00");
  const [duration, setDuration] = useState<number | null>(null);
  const [customMinText, setCustomMinText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!task) return;
    const d =
      task.schedule.kind === "day" || task.schedule.kind === "deadline"
        ? task.schedule.date
        : todayIso;
    setDate(d);
    setTime(task.scheduleTime || "09:00");
    const initDur = task.scheduleDuration ?? null;
    setDuration(initDur);
    setCustomMinText(
      initDur &&
        !DURATION_PRESETS.includes(initDur as (typeof DURATION_PRESETS)[number])
        ? String(initDur)
        : "",
    );
    setSaving(false);
  }, [task?.id, task?.version, todayIso]);

  const customInvalid =
    customMinText.trim() !== "" &&
    (!Number.isInteger(Number(customMinText)) ||
      Number(customMinText) < 5 ||
      Number(customMinText) > 1440);

  const canSave =
    Boolean(task) &&
    !saving &&
    Boolean(date) &&
    TIME_RE.test(time) &&
    !customInvalid;

  function handleSave() {
    if (!task || !canSave) return;
    setSaving(true);
    const kind = task.schedule.kind === "deadline" ? "deadline" : "day";
    perform(
      (async () => {
        try {
          await enqueueTask(
            "edit",
            task.id,
            undefined,
            { kind, date },
            { scheduleTime: time, scheduleDuration: duration },
          );
          void synchronize();
          onClose();
        } finally {
          setSaving(false);
        }
      })(),
    );
  }

  function handleRemoveFromTimeline() {
    if (!task || saving) return;
    setSaving(true);
    perform(
      (async () => {
        try {
          await enqueueTask("edit", task.id, undefined, undefined, {
            scheduleTime: "",
          });
          void synchronize();
          onClose();
        } finally {
          setSaving(false);
        }
      })(),
    );
  }

  const isDone = task?.status === "completed";
  const waits =
    task && task.status === "pending" ? (blockers.get(task.id)?.length ?? 0) : 0;
  const canCheck = Boolean(
    task && (isDone || waits === 0) && !taskIssueIds.has(task.id),
  );

  return (
    <InkSheet
      open={Boolean(task)}
      title="调整任务时间块"
      rightLabel="保存"
      rightDisabled={!canSave}
      onClose={onClose}
      onRight={handleSave}
    >
      {task && (
        <>
          <div className="msch-detail-hero">
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                minWidth: 0,
              }}
            >
              <div className="msch-detail-title">{task.title}</div>
              <div className="msch-detail-sub">
                {isDone ? "已完成" : waits > 0 ? `需先完成 ${waits} 项前置任务` : "待完成"}
              </div>
            </div>
          </div>

          <div className="mk-form-group">
            <div className="mk-form-row">
              <span className="mk-form-label">日期</span>
              <input
                type="date"
                className="mk-form-input right"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="mk-form-row">
              <span className="mk-form-label">开始时间</span>
              <input
                type="time"
                className="mk-form-input right"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </div>
            <div className="mk-form-row col">
              <span className="mk-form-label">预计耗时</span>
              <div className="mk-flow-chips">
                <button
                  type="button"
                  className={
                    "mk-chip sm" +
                    (duration === null && !customMinText ? " active" : "")
                  }
                  onClick={() => {
                    setDuration(null);
                    setCustomMinText("");
                  }}
                >
                  不设
                </button>
                {DURATION_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    className={
                      "mk-chip sm" +
                      (duration === mins && !customMinText ? " active" : "")
                    }
                    onClick={() => {
                      setDuration(mins);
                      setCustomMinText("");
                    }}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
              <div className="msch-custom-row" style={{ marginTop: 4 }}>
                <span style={{ fontSize: 12.5, color: "var(--text-3)" }}>
                  自定义分钟（5–1440）
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={1440}
                  placeholder="例如 25"
                  className="msch-custom-time"
                  style={{ width: 108, textAlign: "right" }}
                  value={customMinText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomMinText(val);
                    if (!val.trim()) {
                      setDuration(null);
                      return;
                    }
                    const n = Number(val);
                    if (Number.isInteger(n) && n >= 5 && n <= 1440) {
                      setDuration(n);
                    }
                  }}
                />
              </div>
              {customInvalid && (
                <span style={{ fontSize: 12, color: "var(--danger)" }}>
                  请输入 5 到 1440 之间的整数分钟
                </span>
              )}
            </div>
          </div>

          <div className="msch-sheet-actions">
            <button
              type="button"
              className="mk-pill lg full solid"
              disabled={!canCheck || saving}
              onClick={() => {
                onToggleTask(task);
                onClose();
              }}
            >
              <Icon name={isDone ? "undo" : "check"} size={15} />
              <span>{isDone ? "恢复待办" : "标记完成"}</span>
            </button>
            <button
              type="button"
              className="mk-pill lg full"
              disabled={saving}
              onClick={handleRemoveFromTimeline}
            >
              <span>移出时间线（保留任务）</span>
            </button>
            {onOpenFeature && (
              <button
                type="button"
                className="mk-text-btn"
                onClick={() => {
                  onClose();
                  onOpenFeature("tasks");
                }}
              >
                <span>在「任务」中查看完整详情</span>
              </button>
            )}
          </div>
        </>
      )}
    </InkSheet>
  );
}
