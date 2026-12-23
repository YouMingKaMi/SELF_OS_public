import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  expandCalendarEvents,
  planDeleteOccurrence,
  planEditOccurrence,
  type CalendarEditScope,
  type CalendarEventData,
  type CalendarEventEdit,
  type CalendarOccurrence,
} from "../../../../modules/calendar/index.ts";
import { put, useEntities, type Entity } from "../data/entities.ts";
import { enqueue, taskBlockers, useTasks, type Task } from "../data/tasks.ts";
import type { Navigate } from "../navigation.ts";
import { useReleaseChannel } from "./workspace-config.ts";
import { Icon } from "../ui/Icon.tsx";
import { useCurrentPeriod, Empty, Heading, perform, str, today, usePreference } from "../ui/shared.tsx";
import {
  DURATION_PRESETS,
  REPEAT_LABELS,
  TONE_LIST,
  WEEKDAY_OPTIONS,
  actualTraceOn,
  addMinutesToTime,
  buildTimedTimeline,
  commitCalendarWrites,
  formatDayHeading,
  formatDayShort,
  formatDurationMinutes,
  importantDaysOn,
  isoWeekday,
  minutesToTime,
  monthGridDays,
  monthTitle,
  nowShanghaiClock,
  scheduleErrorText,
  shiftDay,
  shiftMonth,
  suggestFreeSlots,
  timeToMinutes,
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
} from "./schedule-model.ts";
import "./schedule.css";

type ViewMode = "compact" | "grid" | "week" | "month";

type PositionedItem = {
  item: Exclude<UnifiedTimelineItem, { kind: "trace" }>;
  col: number;
  cols: number;
};

/** Simple greedy column assignment for overlapping blocks inside an hour grid. */
function layoutColumns(
  items: Exclude<UnifiedTimelineItem, { kind: "trace" }>[],
): PositionedItem[] {
  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.endMin - a.endMin,
  );
  const placed: PositionedItem[] = [];
  let cluster: PositionedItem[] = [];
  let clusterEnd = -1;
  let colEnds: number[] = [];

  const flush = () => {
    const total = Math.max(1, colEnds.length);
    for (const p of cluster) {
      p.cols = total;
      placed.push(p);
    }
    cluster = [];
    colEnds = [];
    clusterEnd = -1;
  };

  for (const item of sorted) {
    const start = item.startMin;
    const end = Math.max(start + 20, item.endMin);
    if (cluster.length > 0 && start >= clusterEnd) flush();
    let col = colEnds.findIndex((cEnd) => cEnd <= start);
    if (col < 0) {
      col = colEnds.length;
      colEnds.push(end);
    } else {
      colEnds[col] = end;
    }
    clusterEnd = Math.max(clusterEnd, end);
    cluster.push({ item, col, cols: 1 });
  }
  if (cluster.length > 0) flush();
  return placed;
}

function describeRepeat(data: CalendarEventData): string {
  const rep = data.repeat ?? "none";
  if (rep === "none") return "不重复";
  const interval = data.repeatInterval ?? 1;
  const base =
    interval === 1
      ? REPEAT_LABELS[rep]
      : rep === "daily"
        ? `每 ${interval} 天`
        : rep === "weekly"
          ? `每 ${interval} 周`
          : rep === "monthly"
            ? `每 ${interval} 个月`
            : `每 ${interval} 年`;
  const wk =
    rep === "weekly" && data.repeatWeekdays?.length
      ? `（周${data.repeatWeekdays.map((d) => WEEKDAY_OPTIONS[Number(d) - 1]?.[1] ?? d).join("、")}）`
      : "";
  const until = data.repeatUntil ? ` · 至 ${data.repeatUntil}` : "";
  return `${base}${wk}${until}`;
}

export function Schedule({ navigate }: { navigate: Navigate }) {
  const { entities: calendarEvents } = useEntities("calendarEvent");
  const { entities: importantDays } = useEntities("importantDay");
  const { entities: focuses } = useEntities("focus");
  const { entities: sessions } = useEntities("session");
  const { entities: domains } = useEntities("domain");
  const { tasks } = useTasks();

  const todayIso = today();
  const [selectedDay, setSelectedDay] = useCurrentPeriod(todayIso);
  const [view, setView] = usePreference<ViewMode>("schedule-view", "compact");
  const [showTrace, setShowTrace] = usePreference<boolean>(
    "schedule-show-trace",
    false,
  );
  const [showBacklog, setShowBacklog] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState("");

  // Modals
  const [detailOcc, setDetailOcc] = useState<CalendarOccurrence | null>(null);
  const [editor, setEditor] = useState<{
    mode: "create" | "edit";
    occurrence?: CalendarOccurrence;
    defaultDay?: string;
    defaultStartTime?: string;
  } | null>(null);
  const [scopePrompt, setScopePrompt] = useState<
    | {
        kind: "edit";
        occurrence: CalendarOccurrence;
        changes: CalendarEventEdit;
      }
    | {
        kind: "delete";
        occurrence: CalendarOccurrence;
      }
    | null
  >(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const gridScrollRef = useRef<HTMLDivElement>(null);

  // Tick live clock once a minute for current-time hairline
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-scroll 24h grid to around 07:30 or current hour - 1
  useEffect(() => {
    if ((view === "grid" || view === "week") && gridScrollRef.current) {
      const clk = nowShanghaiClock(now);
      const targetHour =
        selectedDay === clk.day
          ? Math.max(0, Math.floor(clk.minutes / 60) - 1)
          : 8;
      const pxPerHr = view === "week" ? 48 : 52;
      gridScrollRef.current.scrollTop = Math.max(0, targetHour * pxPerHr - 24);
    }
  }, [view]);

  const clock = useMemo(() => nowShanghaiClock(now), [now]);
  const blockers = useMemo(() => taskBlockers(tasks), [tasks]);
  const focusById = useMemo(
    () => new Map(focuses.map((f) => [f.id, f])),
    [focuses],
  );
  const domainsById = useMemo(
    () => new Map(domains.map((d) => [d.id, d])),
    [domains],
  );

  // Visible date range for expansion
  const weekMonday = useMemo(() => weekStartMonday(selectedDay), [selectedDay]);
  const weekDays = useMemo(() => weekDaysFrom(weekMonday), [weekMonday]);
  const currentMonth = selectedDay.slice(0, 7);
  const monthDays = useMemo(() => monthGridDays(currentMonth), [currentMonth]);

  const [rangeStart, rangeEnd] = useMemo(() => {
    if (view === "week") return [weekDays[0]!, weekDays[6]!];
    if (view === "month") return [monthDays[0]!, monthDays[monthDays.length - 1]!];
    return [selectedDay, selectedDay];
  }, [view, selectedDay, weekDays, monthDays]);

  const occurrences = useMemo(
    () => expandCalendarEvents(calendarEvents, rangeStart, rangeEnd),
    [calendarEvents, rangeStart, rangeEnd],
  );

  const occByDay = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>();
    for (const occ of occurrences) {
      const list = map.get(occ.day) ?? [];
      list.push(occ);
      map.set(occ.day, list);
    }
    return map;
  }, [occurrences]);

  const dayOccurrences = occByDay.get(selectedDay) ?? [];
  const dayAllDay = useMemo(
    () => dayOccurrences.filter((o) => o.allDay),
    [dayOccurrences],
  );
  const dayTimedEvents = useMemo(
    () => dayOccurrences.filter((o) => !o.allDay),
    [dayOccurrences],
  );
  const dayImportant = useMemo(
    () => importantDaysOn(importantDays, selectedDay),
    [importantDays, selectedDay],
  );
  const dayTimedTasks = useMemo(
    () => timedTasksOn(tasks, selectedDay),
    [tasks, selectedDay],
  );
  const dayTraces = useMemo(
    () =>
      showTrace ? actualTraceOn(sessions, domainsById, selectedDay, now) : [],
    [showTrace, sessions, domainsById, selectedDay, now],
  );
  const dayTimeline = useMemo(
    () =>
      buildTimedTimeline(
        selectedDay,
        dayTimedEvents,
        dayTimedTasks,
        dayTraces,
        showTrace,
        clock.day,
        clock.minutes,
      ),
    [
      selectedDay,
      dayTimedEvents,
      dayTimedTasks,
      dayTraces,
      showTrace,
      clock.day,
      clock.minutes,
    ],
  );

  const backlogTasks = useMemo(
    () => unscheduledTasksForDay(tasks, selectedDay, todayIso),
    [tasks, selectedDay, todayIso],
  );

  function stepRange(dir: -1 | 1) {
    if (view === "week") setSelectedDay(shiftDay(selectedDay, dir * 7));
    else if (view === "month") setSelectedDay(shiftMonth(currentMonth, dir) + "-01");
    else setSelectedDay(shiftDay(selectedDay, dir));
  }

  const rangeHeading =
    view === "month"
      ? monthTitle(currentMonth)
      : view === "week"
        ? `${formatDayShort(weekDays[0]!)} – ${formatDayShort(weekDays[6]!)}`
        : formatDayHeading(selectedDay);

  async function runCalendarAction(fn: () => Promise<void>) {
    try {
      setErrorMsg("");
      await fn();
    } catch (e) {
      setErrorMsg(scheduleErrorText(e));
    }
  }

  async function executeScopedEdit(
    occ: CalendarOccurrence,
    scope: CalendarEditScope,
    changes: CalendarEventEdit,
  ) {
    const scopedChanges: CalendarEventEdit =
      scope === "single"
        ? (() => {
            const {
              repeat: _r,
              repeatInterval: _ri,
              repeatWeekdays: _rw,
              repeatUntil: _ru,
              ...rest
            } = changes;
            return rest;
          })()
        : changes;
    await runCalendarAction(async () => {
      const writes = planEditOccurrence(
        calendarEvents,
        occ,
        scope,
        scopedChanges,
        crypto.randomUUID(),
      );
      await commitCalendarWrites(writes, calendarEvents);
      setScopePrompt(null);
      setEditor(null);
      setDetailOcc(null);
    });
  }

  async function executeScopedDelete(
    occ: CalendarOccurrence,
    scope: CalendarEditScope,
  ) {
    await runCalendarAction(async () => {
      const writes = planDeleteOccurrence(calendarEvents, occ, scope);
      await commitCalendarWrites(writes, calendarEvents);
      setScopePrompt(null);
      setDetailOcc(null);
    });
  }

  function requestDelete(occ: CalendarOccurrence) {
    if (occ.isRecurring) {
      setScopePrompt({ kind: "delete", occurrence: occ });
    } else {
      void executeScopedDelete(occ, "all");
    }
  }

  function handleSaveEditor(
    payload: CalendarEventData,
    changes: CalendarEventEdit,
  ) {
    if (!editor) return;
    if (editor.mode === "create") {
      void runCalendarAction(async () => {
        await put("calendarEvent", payload);
        setEditor(null);
      });
      return;
    }
    const occ = editor.occurrence!;
    if (occ.isRecurring) {
      setEditor(null);
      setScopePrompt({ kind: "edit", occurrence: occ, changes });
    } else {
      void executeScopedEdit(occ, "all", changes);
    }
  }

  function timeBlockTask(task: Task, time: string, duration: number) {
    perform(
      enqueue(
        "edit",
        task.id,
        undefined,
        { kind: "day", date: selectedDay },
        { scheduleTime: time, scheduleDuration: duration },
      ),
    );
  }

  // Insert live clock divider index in compact timeline
  const nowInsertIndex = useMemo(() => {
    if (selectedDay !== clock.day || dayTimeline.length === 0) return -1;
    const idx = dayTimeline.findIndex((i) => i.startMin >= clock.minutes);
    return idx === -1 ? dayTimeline.length : idx;
  }, [selectedDay, clock.day, clock.minutes, dayTimeline]);

  const gridBlocks = useMemo(
    () =>
      layoutColumns(
        dayTimeline.filter(
          (i): i is Exclude<UnifiedTimelineItem, { kind: "trace" }> =>
            i.kind !== "trace",
        ),
      ),
    [dayTimeline],
  );

  return (
    <div className="sch-page">
      <Heading
        eyebrow="SCHEDULE · TIMELINE"
        title="日程"
        description="发生型日程与完成式任务同轴呈现，清晰看见今天的时间分布。"
      >
        <div className="segmented" aria-label="日程视图">
          {(
            [
              ["compact", "紧凑时间线"],
              ["grid", "小时日视图"],
              ["week", "周视图"],
              ["month", "月视图"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={view === k ? "active" : ""}
              onClick={() => setView(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="primary"
          onClick={() =>
            setEditor({
              mode: "create",
              defaultDay: selectedDay,
              defaultStartTime: minutesToTime(
                Math.min(22 * 60, Math.ceil(clock.minutes / 30) * 30),
              ),
            })
          }
        >
          ＋ 新建日程
        </button>
      </Heading>

      <div className="sch-toolbar">
        <div className="sch-nav-group">
          <button
            type="button"
            aria-label="上一周期"
            onClick={() => stepRange(-1)}
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <button
            type="button"
            onClick={() => setSelectedDay(todayIso)}
            className={selectedDay === todayIso ? "muted" : ""}
          >
            今天
          </button>
          <button
            type="button"
            aria-label="下一周期"
            onClick={() => stepRange(1)}
          >
            <Icon name="chevron-right" size={14} />
          </button>
          <span className="sch-nav-label">{rangeHeading}</span>
        </div>

        <div className="sch-tool-right">
          {(view === "compact" || view === "grid") && (
            <button
              type="button"
              className={"sch-toggle-btn" + (showTrace ? " active" : "")}
              aria-pressed={showTrace}
              onClick={() => setShowTrace(!showTrace)}
              title="对照个人推进台的实际计时轨迹"
            >
              <span className="sch-trace-dot" />
              实际轨迹
            </button>
          )}
          <button
            type="button"
            className={"sch-toggle-btn" + (showBacklog ? " active" : "")}
            aria-pressed={showBacklog}
            onClick={() => setShowBacklog(!showBacklog)}
          >
            待排任务 ({backlogTasks.length})
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="toast" role="alert">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg("")}>
            关闭
          </button>
        </div>
      )}

      <div className={"sch-body" + (showBacklog ? " with-sidebar" : "")}>
        <section className="sch-main-panel">
          {/* All-day & Important Days bar in Day views */}
          {(view === "compact" || view === "grid") &&
            (dayImportant.length > 0 || dayAllDay.length > 0) && (
              <div className="sch-allday-strip">
                <span className="sch-allday-label">全天</span>
                <div className="sch-allday-pills">
                  {dayImportant.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className="sch-allday-pill important"
                      onClick={() => navigate("days")}
                    >
                      <span>{str(d, "name", str(d, "title"))}</span>
                      <small>重要日子 ↗</small>
                    </button>
                  ))}
                  {dayAllDay.map((occ) => (
                    <button
                      key={`${occ.sourceId}:${occ.occurrenceDay}:${occ.day}`}
                      type="button"
                      className={`sch-allday-pill sch-tone-${toneOf(occ.data.tone)}`}
                      onClick={() => setDetailOcc(occ)}
                    >
                      <span>{occ.data.title}</span>
                      {occ.isRecurring && <small>↻</small>}
                      {occ.startDay !== occ.endDay && (
                        <small>
                          {formatDayShort(occ.startDay)}–{formatDayShort(occ.endDay)}
                        </small>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

          {/* VIEW 1: Compact Timeline */}
          {view === "compact" && (
            <div className="sch-scroll-area">
              {dayTimeline.length === 0 ? (
                <Empty text="这一天还没有定时日程或任务。点击右上角「＋ 新建日程」，或在右侧把待办排入时间线。" />
              ) : (
                <div className="sch-compact-list">
                  {dayTimeline.map((item, idx) => (
                    <React.Fragment key={item.key}>
                      {nowInsertIndex === idx && (
                        <div className="sch-now-divider" aria-label="当前时间">
                          <span>{clock.hhmm}</span>
                          <i />
                        </div>
                      )}
                      {renderCompactRow(item)}
                    </React.Fragment>
                  ))}
                  {nowInsertIndex === dayTimeline.length && (
                    <div className="sch-now-divider" aria-label="当前时间">
                      <span>{clock.hhmm}</span>
                      <i />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* VIEW 2: 24h Hour Grid */}
          {view === "grid" && (
            <div className="sch-scroll-area" ref={gridScrollRef}>
              <div
                className={
                  "sch-hour-grid-wrap" + (showTrace ? " with-trace" : "")
                }
              >
                <div className="sch-hour-labels">
                  {Array.from({ length: 24 }, (_, h) => (
                    <span
                      key={h}
                      className="sch-hour-label"
                      style={{ top: h * 52 }}
                    >
                      {String(h).padStart(2, "0")}:00
                    </span>
                  ))}
                </div>

                <div className="sch-hour-canvas">
                  {Array.from({ length: 24 }, (_, h) => (
                    <button
                      key={h}
                      type="button"
                      className="sch-hour-slot"
                      style={{ top: h * 52 }}
                      aria-label={`在 ${String(h).padStart(2, "0")}:00 新建日程`}
                      onClick={() =>
                        setEditor({
                          mode: "create",
                          defaultDay: selectedDay,
                          defaultStartTime: `${String(h).padStart(2, "0")}:00`,
                        })
                      }
                    />
                  ))}

                  {selectedDay === clock.day && (
                    <div
                      className="sch-grid-now-line"
                      style={{ top: (clock.minutes / 60) * 52 }}
                    />
                  )}

                  {gridBlocks.map(({ item, col, cols }) => {
                    const top = (item.startMin / 60) * 52;
                    const height = Math.max(
                      26,
                      ((item.endMin - item.startMin) / 60) * 52 - 2,
                    );
                    const widthPct = 100 / cols;
                    const leftPct = col * widthPct;
                    if (item.kind === "event") {
                      const occ = item.occurrence;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={`sch-grid-block sch-tone-${toneOf(occ.data.tone)}${item.isPast ? " past" : ""}`}
                          style={{
                            top,
                            height,
                            left: `calc(${leftPct}% + 4px)`,
                            width: `calc(${widthPct}% - 8px)`,
                          }}
                          onClick={() => setDetailOcc(occ)}
                        >
                          <span className="sch-grid-block-title">
                            {occ.isRecurring ? "↻ " : ""}
                            {occ.data.title}
                          </span>
                          <span className="sch-grid-block-time">
                            {item.startTime}
                            {item.endTime ? `–${item.endTime}` : ""}
                            {occ.data.location ? ` · ${occ.data.location}` : ""}
                          </span>
                        </button>
                      );
                    }
                    const task = item.task;
                    const done = task.status === "completed";
                    return (
                      <div
                        key={item.key}
                        className={`sch-grid-block is-task${item.isPast ? " past" : ""}`}
                        style={{
                          top,
                          height,
                          left: `calc(${leftPct}% + 4px)`,
                          width: `calc(${widthPct}% - 8px)`,
                        }}
                        onClick={() => setEditingTask(task)}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            width: "100%",
                            minWidth: 0,
                          }}
                        >
                          <button
                            type="button"
                            className={"sch-task-check" + (done ? " done" : "")}
                            style={{ width: 15, height: 15 }}
                            disabled={(blockers.get(task.id)?.length ?? 0) > 0}
                            aria-label={(done ? "恢复 " : "完成 ") + task.title}
                            onClick={(e) => {
                              e.stopPropagation();
                              perform(
                                enqueue(done ? "reopen" : "complete", task.id),
                              );
                            }}
                          >
                            <Icon name="check" size={9} />
                          </button>
                          <span
                            className={
                              "sch-grid-block-title" +
                              (done ? " sch-task-title done" : "")
                            }
                          >
                            {task.title}
                          </span>
                        </div>
                        <span className="sch-grid-block-time">
                          {item.startTime}
                          {task.scheduleDuration
                            ? ` · ${task.scheduleDuration}m`
                            : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {showTrace && (
                  <div className="sch-trace-column">
                    <div className="sch-trace-col-head">实际轨迹</div>
                    {dayTraces.map((tr) => (
                      <div
                        key={tr.id}
                        className="sch-trace-block"
                        style={{
                          top: (tr.startMin / 60) * 52,
                          height: Math.max(
                            22,
                            ((tr.endMin - tr.startMin) / 60) * 52,
                          ),
                        }}
                        title={`${tr.title} (${tr.startTime}–${tr.endTime}, ${tr.durationMin} 分钟)`}
                      >
                        <strong>{tr.title}</strong>
                        <span>
                          {tr.startTime}–{tr.endTime}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 3: 7-Column Week View */}
          {view === "week" && (
            <>
              <div className="sch-week-head">
                <span />
                {weekDays.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={
                      "sch-week-day-btn" +
                      (d === todayIso ? " today" : "") +
                      (d === selectedDay ? " selected" : "")
                    }
                    onClick={() => setSelectedDay(d)}
                  >
                    <small>周{weekdayChar(d)}</small>
                    <strong>{Number(d.slice(8))}</strong>
                  </button>
                ))}
              </div>
              <div className="sch-week-allday">
                <span className="sch-allday-label" style={{ padding: "6px 6px" }}>
                  全天
                </span>
                {weekDays.map((d) => {
                  const imps = importantDaysOn(importantDays, d);
                  const ads = (occByDay.get(d) ?? []).filter((o) => o.allDay);
                  return (
                    <div className="sch-week-allday-cell" key={d}>
                      {imps.map((imp) => (
                        <button
                          key={imp.id}
                          type="button"
                          className="sch-allday-pill important"
                          style={{ padding: "2px 5px", fontSize: 11 }}
                          onClick={() => navigate("days")}
                        >
                          {str(imp, "name", str(imp, "title"))}
                        </button>
                      ))}
                      {ads.map((occ) => (
                        <button
                          key={`${occ.sourceId}:${occ.occurrenceDay}:${d}`}
                          type="button"
                          className={`sch-allday-pill sch-tone-${toneOf(occ.data.tone)}`}
                          style={{ padding: "2px 5px", fontSize: 11 }}
                          onClick={() => setDetailOcc(occ)}
                        >
                          {occ.data.title}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="sch-scroll-area" ref={gridScrollRef}>
                <div className="sch-week-grid">
                  <div className="sch-hour-labels" style={{ height: 1152 }}>
                    {Array.from({ length: 24 }, (_, h) => (
                      <span
                        key={h}
                        className="sch-hour-label"
                        style={{ top: h * 48 }}
                      >
                        {String(h).padStart(2, "0")}:00
                      </span>
                    ))}
                  </div>
                  {weekDays.map((d) => {
                    const evs = (occByDay.get(d) ?? []).filter((o) => !o.allDay);
                    const tks = timedTasksOn(tasks, d);
                    const unified = buildTimedTimeline(
                      d,
                      evs,
                      tks,
                      [],
                      false,
                      clock.day,
                      clock.minutes,
                    ).filter(
                      (i): i is Exclude<UnifiedTimelineItem, { kind: "trace" }> =>
                        i.kind !== "trace",
                    );
                    const laid = layoutColumns(unified);
                    return (
                      <div className="sch-week-col" key={d}>
                        {Array.from({ length: 24 }, (_, h) => (
                          <button
                            key={h}
                            type="button"
                            className="sch-hour-slot"
                            style={{ top: h * 48, height: 48 }}
                            onClick={() =>
                              setEditor({
                                mode: "create",
                                defaultDay: d,
                                defaultStartTime: `${String(h).padStart(2, "0")}:00`,
                              })
                            }
                          />
                        ))}
                        {d === clock.day && (
                          <div
                            className="sch-grid-now-line"
                            style={{ top: (clock.minutes / 60) * 48 }}
                          />
                        )}
                        {laid.map(({ item, col, cols }) => {
                          const top = (item.startMin / 60) * 48;
                          const height = Math.max(
                            22,
                            ((item.endMin - item.startMin) / 60) * 48 - 2,
                          );
                          const widthPct = 100 / cols;
                          const leftPct = col * widthPct;
                          if (item.kind === "event") {
                            const occ = item.occurrence;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                className={`sch-grid-block sch-tone-${toneOf(occ.data.tone)}${item.isPast ? " past" : ""}`}
                                style={{
                                  top,
                                  height,
                                  left: `calc(${leftPct}% + 2px)`,
                                  width: `calc(${widthPct}% - 4px)`,
                                  padding: "2px 5px",
                                }}
                                onClick={() => setDetailOcc(occ)}
                              >
                                <span className="sch-grid-block-title">
                                  {occ.data.title}
                                </span>
                                <span className="sch-grid-block-time">
                                  {item.startTime}
                                </span>
                              </button>
                            );
                          }
                          return (
                            <button
                              key={item.key}
                              type="button"
                              className={`sch-grid-block is-task${item.isPast ? " past" : ""}`}
                              style={{
                                top,
                                height,
                                left: `calc(${leftPct}% + 2px)`,
                                width: `calc(${widthPct}% - 4px)`,
                                padding: "2px 5px",
                              }}
                              onClick={() => setEditingTask(item.task)}
                            >
                              <span
                                className={
                                  "sch-grid-block-title" +
                                  (item.task.status === "completed"
                                    ? " sch-task-title done"
                                    : "")
                                }
                              >
                                {item.task.status === "completed" ? "✓ " : "○ "}
                                {item.task.title}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* VIEW 4: Month Grid */}
          {view === "month" && (
            <>
              <div className="sch-month-weekdays">
                {WEEKDAY_OPTIONS.map(([k, label]) => (
                  <span key={k}>周{label}</span>
                ))}
              </div>
              <div className="sch-month-grid">
                {monthDays.map((d) => {
                  const evs = occByDay.get(d) ?? [];
                  const imps = importantDaysOn(importantDays, d);
                  const tks = timedTasksOn(tasks, d);
                  const items: {
                    key: string;
                    label: string;
                    tone?: ScheduleTone;
                    isTask?: boolean;
                  }[] = [
                    ...imps.map((imp) => ({
                      key: "imp-" + imp.id,
                      label: "★ " + str(imp, "name", str(imp, "title")),
                    })),
                    ...evs.map((o) => ({
                      key: `ev-${o.sourceId}-${o.occurrenceDay}`,
                      label: `${o.allDay ? "" : (o.startTime ?? "") + " "}${o.data.title}`,
                      tone: toneOf(o.data.tone),
                    })),
                    ...tks.map((t) => ({
                      key: "tk-" + t.id,
                      label: `${t.scheduleTime} ${t.title}`,
                      isTask: true,
                    })),
                  ];
                  return (
                    <div
                      key={d}
                      className={
                        "sch-month-cell" +
                        (d.slice(0, 7) !== currentMonth ? " other-month" : "") +
                        (d === todayIso ? " today" : "") +
                        (d === selectedDay ? " selected" : "")
                      }
                      onClick={() => {
                        setSelectedDay(d);
                        setView("compact");
                      }}
                    >
                      <div className="sch-month-cell-head">
                        <span>{Number(d.slice(8))}</span>
                        {items.length > 0 && (
                          <span style={{ fontSize: 10, color: "var(--text-3)" }}>
                            {items.length}
                          </span>
                        )}
                      </div>
                      {items.slice(0, 3).map((it) => (
                        <div
                          key={it.key}
                          className={
                            "sch-month-item" +
                            (it.tone ? ` sch-tone-${it.tone}` : "") +
                            (it.isTask ? " task" : "")
                          }
                        >
                          {it.label}
                        </div>
                      ))}
                      {items.length > 3 && (
                        <span className="sch-month-more">
                          +{items.length - 3} 项
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {/* Right Sidebar: Time-blocking Unscheduled Tasks */}
        {showBacklog && (
          <aside className="sch-sidebar" aria-label="待排任务">
            <div className="sch-sidebar-head">
              <h3>待排任务 · {formatDayShort(selectedDay)}</h3>
              <small>{backlogTasks.length} 项</small>
            </div>
            <p style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)", lineHeight: 1.5 }}>
              点下方建议时段，即可把无时刻的待办排进当天时间线（Time-blocking）。
            </p>
            {backlogTasks.length === 0 ? (
              <Empty text="当天及近期没有待排时刻的任务。" />
            ) : (
              backlogTasks.map((task) => {
                const dur = task.scheduleDuration ?? 30;
                const slots = suggestFreeSlots(
                  selectedDay,
                  dayTimedEvents,
                  dayTimedTasks,
                  dur,
                  clock.day,
                  clock.minutes,
                );
                return (
                  <div className="sch-backlog-card" key={task.id}>
                    <div className="sch-backlog-title">{task.title}</div>
                    <div className="sch-backlog-slots">
                      {slots.map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          className="sch-slot-btn"
                          title={`排入 ${slot}（${dur} 分钟）`}
                          onClick={() => timeBlockTask(task, slot, dur)}
                        >
                          ＋ {slot}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="sch-slot-btn"
                        onClick={() => setEditingTask(task)}
                      >
                        自选…
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </aside>
        )}
      </div>

      {/* Event Detail Modal */}
      {detailOcc && (
        <div className="modal-backdrop" onClick={() => setDetailOcc(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <h2>{detailOcc.data.title}</h2>
              <button type="button" onClick={() => setDetailOcc(null)}>
                ×
              </button>
            </header>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span className="pill">
                  {detailOcc.allDay
                    ? detailOcc.startDay === detailOcc.endDay
                      ? `${detailOcc.startDay} · 全天`
                      : `${detailOcc.startDay} 至 ${detailOcc.endDay} · 全天`
                    : `${detailOcc.startDay} ${detailOcc.data.startTime ?? ""}${detailOcc.data.endTime ? `–${detailOcc.endDay !== detailOcc.startDay ? detailOcc.endDay + " " : ""}${detailOcc.data.endTime}` : ""}`}
                </span>
                {detailOcc.isRecurring && (
                  <span className="pill">
                    ↻{" "}
                    {describeRepeat(
                      calendarEvents.find(
                        (e) => e.id === (detailOcc.seriesId ?? detailOcc.sourceId),
                      )?.data ?? detailOcc.data,
                    )}
                  </span>
                )}
                {detailOcc.isOverride && <span className="pill">单次例外</span>}
                {detailOcc.data.focusId && focusById.has(detailOcc.data.focusId) && (
                  <span className="pill">
                    ◎ {focusById.get(detailOcc.data.focusId)!.data.title}
                  </span>
                )}
              </div>
              {detailOcc.data.location && (
                <div style={{ fontSize: "var(--fs-sm)", color: "var(--text-2)" }}>
                  地点：{detailOcc.data.location}
                </div>
              )}
              {detailOcc.data.note && (
                <div
                  className="selectable-text"
                  style={{
                    fontSize: "var(--fs-sm)",
                    color: "var(--text-2)",
                    whiteSpace: "pre-wrap",
                    padding: "10px 12px",
                    borderRadius: "var(--r)",
                    background: "var(--surface-2)",
                  }}
                >
                  {detailOcc.data.note}
                </div>
              )}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: 10,
                  borderTop: "1px solid var(--line)",
                }}
              >
                <button
                  type="button"
                  className="danger muted"
                  onClick={() => requestDelete(detailOcc)}
                >
                  删除日程
                </button>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      const target = detailOcc;
                      setDetailOcc(null);
                      setEditor({ mode: "edit", occurrence: target });
                    }}
                  >
                    编辑
                  </button>
                  <button type="button" onClick={() => setDetailOcc(null)}>
                    关闭
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Event Modal */}
      {editor && (
        <EventEditorModal
          mode={editor.mode}
          occurrence={editor.occurrence}
          seriesRoot={
            editor.occurrence
              ? calendarEvents.find(
                  (e) =>
                    e.id ===
                    (editor.occurrence!.seriesId ?? editor.occurrence!.sourceId),
                )
              : undefined
          }
          defaultDay={editor.defaultDay ?? selectedDay}
          defaultStartTime={editor.defaultStartTime ?? "09:00"}
          focuses={focuses}
          onClose={() => setEditor(null)}
          onSubmit={handleSaveEditor}
        />
      )}

      {/* Recurrence Scope Dialog */}
      {scopePrompt && (
        <div className="modal-backdrop" onClick={() => setScopePrompt(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <h2>
                {scopePrompt.kind === "delete"
                  ? "删除重复日程"
                  : "保存重复日程修改"}
              </h2>
              <button type="button" onClick={() => setScopePrompt(null)}>
                ×
              </button>
            </header>
            <div className="sch-scope-list">
              {(
                [
                  [
                    "single",
                    `仅这一次（${scopePrompt.occurrence.occurrenceDay}）`,
                    "只调整这一天的日程，不影响系列中其他日期",
                  ],
                  [
                    "following",
                    "此日程及以后",
                    "从这一天开始应用改动，保留之前的历史记录",
                  ],
                  [
                    "all",
                    "全部系列日程",
                    "同步应用到整个重复系列",
                  ],
                ] as const
              ).map(([scope, title, desc]) => (
                <button
                  key={scope}
                  type="button"
                  className={
                    "sch-scope-btn" +
                    (scopePrompt.kind === "delete" ? " danger" : "")
                  }
                  onClick={() => {
                    if (scopePrompt.kind === "delete") {
                      void executeScopedDelete(scopePrompt.occurrence, scope);
                    } else {
                      void executeScopedEdit(
                        scopePrompt.occurrence,
                        scope,
                        scopePrompt.changes,
                      );
                    }
                  }}
                >
                  <strong>{title}</strong>
                  <small>{desc}</small>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Quick Task Time-block Modal */}
      {editingTask && (
        <TaskTimeBlockModal
          task={editingTask}
          defaultDay={selectedDay}
          onClose={() => setEditingTask(null)}
          onSave={(day, time, duration) => {
            perform(
              enqueue(
                "edit",
                editingTask.id,
                undefined,
                time ? { kind: "day", date: day } : editingTask.schedule,
                {
                  scheduleTime: time,
                  scheduleDuration: duration,
                },
              ),
            );
            setEditingTask(null);
          }}
        />
      )}
    </div>
  );

  function renderCompactRow(item: UnifiedTimelineItem) {
    if (item.kind === "event") {
      const occ = item.occurrence;
      const tone = toneOf(occ.data.tone);
      const focus = occ.data.focusId ? focusById.get(occ.data.focusId) : undefined;
      return (
        <div
          className={`sch-tl-row kind-event sch-tone-${tone}${item.isPast ? " past" : ""}`}
        >
          <div className="sch-tl-time">
            <span>{item.startTime}</span>
            {item.endTime && <small>{item.endTime}</small>}
          </div>
          <div className="sch-tl-axis">
            <span className="sch-tl-dot" />
          </div>
          <div className="sch-tl-card-wrap">
            <button
              type="button"
              className={`sch-event-card sch-tone-${tone}`}
              onClick={() => setDetailOcc(occ)}
            >
              <div className="sch-card-head">
                <strong className="sch-card-title">{occ.data.title}</strong>
                <span className="sch-card-badges">
                  {occ.isRecurring && <span className="sch-chip">↻ 重复</span>}
                  {focus && <span className="sch-chip">◎ {focus.data.title}</span>}
                </span>
              </div>
              {(occ.data.location || occ.data.note || occ.startDay !== occ.endDay) && (
                <div className="sch-card-meta">
                  {occ.startDay !== occ.endDay && (
                    <span>
                      跨日 {formatDayShort(occ.startDay)}–{formatDayShort(occ.endDay)}
                    </span>
                  )}
                  {occ.data.location && <span>📍 {occ.data.location}</span>}
                  {occ.data.note && (
                    <span>
                      {occ.data.note.length > 48
                        ? occ.data.note.slice(0, 48) + "…"
                        : occ.data.note}
                    </span>
                  )}
                </div>
              )}
            </button>
          </div>
        </div>
      );
    }

    if (item.kind === "task") {
      const task = item.task;
      const done = task.status === "completed";
      const blocked = (blockers.get(task.id)?.length ?? 0) > 0;
      const focus = task.focusId ? focusById.get(task.focusId) : undefined;
      return (
        <div
          className={`sch-tl-row kind-task${item.isPast ? " past" : ""}`}
        >
          <div className="sch-tl-time">
            <span>{item.startTime}</span>
            {item.endTime && <small>{item.endTime}</small>}
          </div>
          <div className="sch-tl-axis">
            <span className="sch-tl-dot" />
          </div>
          <div className="sch-tl-card-wrap">
            <div className="sch-task-card">
              <button
                type="button"
                className={"sch-task-check" + (done ? " done" : "")}
                disabled={blocked}
                aria-label={(done ? "恢复 " : "完成 ") + task.title}
                onClick={() =>
                  perform(enqueue(done ? "reopen" : "complete", task.id))
                }
              >
                <Icon name="check" size={11} />
              </button>
              <button
                type="button"
                className="sch-task-body"
                onClick={() => setEditingTask(task)}
              >
                <span className={"sch-task-title" + (done ? " done" : "")}>
                  {task.title}
                </span>
                <div className="sch-card-meta">
                  <span>定时任务</span>
                  {task.scheduleDuration && (
                    <span>{formatDurationMinutes(task.scheduleDuration)}</span>
                  )}
                  {focus && <span>◎ {focus.data.title}</span>}
                  {blocked && <span>等前置</span>}
                </div>
              </button>
            </div>
          </div>
        </div>
      );
    }

    const tr: ActualTraceBlock = item.trace;
    return (
      <div className="sch-tl-row kind-trace">
        <div className="sch-tl-time">
          <span>{tr.startTime}</span>
          <small>{tr.endTime}</small>
        </div>
        <div className="sch-tl-axis">
          <span className="sch-tl-dot" />
        </div>
        <div className="sch-tl-card-wrap">
          <div className="sch-trace-card">
            <span>
              实际轨迹 · <strong>{tr.title}</strong>
              {tr.domainName && tr.domainName !== tr.title
                ? `（${tr.domainName}）`
                : ""}
            </span>
            <small>
              {tr.running ? "进行中 · " : ""}
              {tr.durationMin} 分钟
            </small>
          </div>
        </div>
      </div>
    );
  }
}

/* ───────────── Create / Edit Event Modal ───────────── */

function EventEditorModal({
  mode,
  occurrence,
  seriesRoot,
  defaultDay,
  defaultStartTime,
  focuses,
  onClose,
  onSubmit,
}: {
  mode: "create" | "edit";
  occurrence?: CalendarOccurrence;
  seriesRoot?: Entity<"calendarEvent">;
  defaultDay: string;
  defaultStartTime: string;
  focuses: Entity<"focus">[];
  onClose: () => void;
  onSubmit: (payload: CalendarEventData, changes: CalendarEventEdit) => void;
}) {
  const { isEnabled } = useReleaseChannel();
  const focusEnabled = isEnabled("focus");
  const baseData = occurrence?.data;
  const repBase = seriesRoot?.data ?? baseData;
  const choosesScope = occurrence?.isRecurring === true;
  const initialFocusId = baseData?.focusId ?? "";

  const [title, setTitle] = useState(baseData?.title ?? "");
  const [allDay, setAllDay] = useState(baseData?.allDay ?? false);
  const [startDay, setStartDay] = useState(
    occurrence?.startDay ?? defaultDay,
  );
  const [endDay, setEndDay] = useState(
    occurrence && occurrence.endDay !== occurrence.startDay
      ? occurrence.endDay
      : "",
  );
  const [startTime, setStartTime] = useState(
    baseData?.startTime ?? defaultStartTime,
  );
  const [endTime, setEndTime] = useState(
    mode === "create" ? addMinutesToTime(defaultStartTime, 60) : baseData?.endTime ?? "",
  );
  const [tone, setTone] = useState<ScheduleTone>(toneOf(baseData?.tone));
  const [repeat, setRepeat] = useState<ScheduleRepeat>(
    repBase?.repeat ?? "none",
  );
  const [repeatInterval, setRepeatInterval] = useState(
    repBase?.repeatInterval ?? 1,
  );
  const [repeatWeekdays, setRepeatWeekdays] = useState<string[]>(
    repBase?.repeatWeekdays?.length
      ? repBase.repeatWeekdays
      : [String(isoWeekday(occurrence?.startDay ?? defaultDay))],
  );
  const [repeatUntil, setRepeatUntil] = useState(repBase?.repeatUntil ?? "");
  const [location, setLocation] = useState(baseData?.location ?? "");
  const [focusId, setFocusId] = useState(baseData?.focusId ?? "");
  const [note, setNote] = useState(baseData?.note ?? "");
  const [localError, setLocalError] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setLocalError("");
    const trimmed = title.trim();
    if (!trimmed) {
      setLocalError("请填写日程标题");
      return;
    }
    if (endDay && endDay < startDay) {
      setLocalError("结束日期不能早于开始日期");
      return;
    }
    if (!allDay) {
      if (!startTime) {
        setLocalError("请填写开始时间");
        return;
      }
      if (endTime && (!endDay || endDay === startDay) && endTime <= startTime) {
        setLocalError("同日日程的结束时间必须晚于开始时间");
        return;
      }
    }
    // The recurrence planner validates the series dates after a scope is chosen.
    if (!choosesScope) {
      if (repeat === "weekly" && repeatWeekdays.length === 0) {
        setLocalError("每周重复请至少选择一个星期");
        return;
      }
      if (repeat !== "none" && repeatUntil && repeatUntil < startDay) {
        setLocalError("重复截止日不能早于开始日期");
        return;
      }
    }

    const effectiveEndDay = endDay && endDay > startDay ? endDay : undefined;
    const payload: CalendarEventData = {
      title: trimmed,
      allDay,
      startDay,
      ...(effectiveEndDay ? { endDay: effectiveEndDay } : {}),
      ...(!allDay ? { startTime } : {}),
      ...(!allDay && endTime ? { endTime } : {}),
      ...(tone !== "default" ? { tone } : {}),
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(focusEnabled && focusId ? { focusId } : {}),
      ...(repeat !== "none"
        ? {
            repeat,
            ...(repeatInterval > 1 ? { repeatInterval } : {}),
            ...(repeat === "weekly"
              ? { repeatWeekdays: [...repeatWeekdays].sort() }
              : {}),
            ...(repeatUntil ? { repeatUntil } : {}),
          }
        : {}),
    };

    const changes: CalendarEventEdit = {
      title: trimmed,
      allDay,
      startDay,
      endDay: effectiveEndDay ?? null,
      startTime: allDay ? null : startTime,
      endTime: allDay ? null : endTime || null,
      tone: tone === "default" ? null : tone,
      location: location.trim() || null,
      note: note.trim() || null,
      ...(focusEnabled && focusId !== initialFocusId ? { focusId: focusId || null } : {}),
      repeat: repeat === "none" ? null : repeat,
      repeatInterval: repeat !== "none" && repeatInterval > 1 ? repeatInterval : null,
      repeatWeekdays:
        repeat === "weekly" ? [...repeatWeekdays].sort() : null,
      repeatUntil: repeat !== "none" && repeatUntil ? repeatUntil : null,
    };

    onSubmit(payload, changes);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{mode === "create" ? "新建日程" : "编辑日程"}</h2>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </header>

        <form className="record-form" onSubmit={submit}>
          <label style={{ gridColumn: "1 / -1" }}>
            <span>日程标题</span>
            <input
              required
              autoFocus
              maxLength={200}
              placeholder="如：团队周会、看牙医、周末短途出行…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <div className="field" style={{ gridColumn: "1 / -1" }}>
            <span>时间形态</span>
            <div className="segmented">
              <button
                type="button"
                className={!allDay ? "active" : ""}
                onClick={() => setAllDay(false)}
              >
                具体时段
              </button>
              <button
                type="button"
                className={allDay ? "active" : ""}
                onClick={() => setAllDay(true)}
              >
                全天日程
              </button>
            </div>
          </div>

          <label>
            <span>开始日期</span>
            <input
              type="date"
              required
              value={startDay}
              onChange={(e) => setStartDay(e.target.value)}
            />
          </label>

          <label>
            <span>结束日期（跨日选填）</span>
            <input
              type="date"
              min={startDay}
              value={endDay}
              onChange={(e) => setEndDay(e.target.value)}
            />
          </label>

          {!allDay && (
            <>
              <label>
                <span>开始时间</span>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setStartTime(nextStart);
                    if (nextStart && endTime && (!endDay || endDay === startDay) && endTime <= nextStart) {
                      setEndTime(addMinutesToTime(nextStart, 60));
                    }
                  }}
                />
              </label>
              <label>
                <span>结束时间（选填）</span>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              </label>
            </>
          )}

          <div className="field" style={{ gridColumn: "1 / -1" }}>
            <span>色标</span>
            <div className="sch-tone-row">
              {TONE_LIST.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={"sch-tone-btn" + (tone === t.key ? " active" : "")}
                  onClick={() => setTone(t.key)}
                >
                  <span
                    className="sch-tone-swatch"
                    style={{ background: t.swatch }}
                  />
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <label>
            <span>重复频率</span>
            <select
              value={repeat}
              onChange={(e) => setRepeat(e.target.value as ScheduleRepeat)}
            >
              {(Object.entries(REPEAT_LABELS) as [ScheduleRepeat, string][]).map(
                ([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>

          {repeat !== "none" ? (
            <label>
              <span>重复间隔</span>
              <input
                type="number"
                min={1}
                max={365}
                value={repeatInterval}
                onChange={(e) =>
                  setRepeatInterval(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
          ) : (
            <label>
              <span>地点（选填）</span>
              <input
                maxLength={300}
                placeholder="会议室、地址或线上链接…"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </label>
          )}

          {repeat === "weekly" && (
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <span>重复星期</span>
              <div className="sch-weekday-row">
                {WEEKDAY_OPTIONS.map(([val, label]) => {
                  const active = repeatWeekdays.includes(val);
                  return (
                    <button
                      key={val}
                      type="button"
                      className={
                        "sch-weekday-btn" + (active ? " active" : "")
                      }
                      onClick={() =>
                        setRepeatWeekdays(
                          active
                            ? repeatWeekdays.filter((w) => w !== val)
                            : [...repeatWeekdays, val].sort(),
                        )
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {repeat !== "none" && (
            <>
              <label>
                <span>重复截止日（选填）</span>
                <input
                  type="date"
                  min={choosesScope ? undefined : startDay}
                  value={repeatUntil}
                  onChange={(e) => setRepeatUntil(e.target.value)}
                />
              </label>
              <label>
                <span>地点（选填）</span>
                <input
                  maxLength={300}
                  placeholder="会议室、地址或线上链接…"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                />
              </label>
            </>
          )}

          {focusEnabled && (
            <label style={{ gridColumn: "1 / -1" }}>
              <span>关联当下焦点（选填）</span>
              <select
                value={focusId}
                onChange={(e) => setFocusId(e.target.value)}
              >
                <option value="">不关联焦点</option>
                {focuses
                  .filter(
                    (f) =>
                      !f.deleted &&
                      (f.data.status === "active" ||
                        f.data.status === "paused" ||
                        f.id === focusId),
                  )
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.data.kind === "short" ? "短期" : "长期"} · {f.data.title}
                    </option>
                  ))}
              </select>
            </label>
          )}

          <label style={{ gridColumn: "1 / -1" }}>
            <span>备注（选填）</span>
            <textarea
              rows={2}
              maxLength={10000}
              placeholder="补充议程、注意事项或行前准备…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {localError && (
            <p
              style={{
                gridColumn: "1 / -1",
                color: "var(--danger)",
                fontSize: "var(--fs-xs)",
              }}
            >
              {localError}
            </p>
          )}

          <div className="form-actions">
            <button type="submit" className="primary">
              保存日程
            </button>
            <button type="button" onClick={onClose}>
              取消
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ───────────── Quick Task Time-block Modal ───────────── */

function TaskTimeBlockModal({
  task,
  defaultDay,
  onClose,
  onSave,
}: {
  task: Task;
  defaultDay: string;
  onClose: () => void;
  onSave: (day: string, time: string, duration: number | null) => void;
}) {
  const [day, setDay] = useState(
    task.schedule.kind === "day" || task.schedule.kind === "deadline"
      ? task.schedule.date
      : defaultDay,
  );
  const [time, setTime] = useState(task.scheduleTime || "09:00");
  const [duration, setDuration] = useState<number | null>(
    task.scheduleDuration ?? 30,
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>安排任务时间块</h2>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </header>
        <form
          className="record-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(day, time, duration);
          }}
        >
          <div style={{ gridColumn: "1 / -1", fontSize: "var(--fs)", fontWeight: 600 }}>
            {task.title}
          </div>
          <label>
            <span>日期</span>
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
          <label>
            <span>开始时刻</span>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          <div className="field" style={{ gridColumn: "1 / -1" }}>
            <span>预计耗时</span>
            <div className="sch-tone-row">
              {DURATION_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={"sch-tone-btn" + (duration === m ? " active" : "")}
                  onClick={() => setDuration(m)}
                >
                  {formatDurationMinutes(m)}
                </button>
              ))}
              <button
                type="button"
                className={"sch-tone-btn" + (duration == null ? " active" : "")}
                onClick={() => setDuration(null)}
              >
                不设
              </button>
            </div>
          </div>
          <div className="form-actions" style={{ justifyContent: "space-between", width: "100%" }}>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="primary">
                保存排程
              </button>
              <button type="button" onClick={onClose}>
                取消
              </button>
            </div>
            {task.scheduleTime && (
              <button
                type="button"
                className="muted"
                onClick={() => onSave(day, "", duration)}
              >
                移出时间线
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
