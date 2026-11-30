import React, { useMemo, useState } from "react";
import { expandCalendarEvents } from "../../../../modules/calendar/index.ts";
import { useEntities } from "../data/entities.ts";
import { enqueue, taskBlockers, type Task } from "../data/tasks.ts";
import type { Navigate } from "../navigation.ts";
import { Icon } from "../ui/Icon.tsx";
import { perform, str, today } from "../ui/shared.tsx";
import {
  buildTimedTimeline,
  importantDaysOn,
  nowShanghaiClock,
  timedTasksOn,
  toneOf,
} from "./schedule-model.ts";
import "./schedule.css";

export function HomeSchedule({
  tasks,
  navigate,
}: {
  tasks: Task[];
  navigate: Navigate;
}) {
  const { entities: calendarEvents } = useEntities("calendarEvent");
  const { entities: importantDays } = useEntities("importantDay");
  const [showPast, setShowPast] = useState(false);
  const day = today();
  const clock = nowShanghaiClock();
  const blockers = useMemo(() => taskBlockers(tasks), [tasks]);

  const occurrences = useMemo(
    () => expandCalendarEvents(calendarEvents, day, day),
    [calendarEvents, day],
  );
  const allDayEvents = useMemo(
    () => occurrences.filter((o) => o.allDay),
    [occurrences],
  );
  const timedEvents = useMemo(
    () => occurrences.filter((o) => !o.allDay),
    [occurrences],
  );
  const todayImportant = useMemo(
    () => importantDaysOn(importantDays, day),
    [importantDays, day],
  );
  const todayTimedTasks = useMemo(() => timedTasksOn(tasks, day), [tasks, day]);
  const timeline = useMemo(
    () =>
      buildTimedTimeline(
        day,
        timedEvents,
        todayTimedTasks,
        [],
        false,
        day,
        clock.minutes,
      ),
    [day, timedEvents, todayTimedTasks, clock.minutes],
  );

  const pastItems = timeline.filter((i) => i.isPast);
  const upcomingItems = timeline.filter((i) => !i.isPast);
  const shown = showPast ? timeline : upcomingItems.slice(0, 5);
  const hasAnything =
    todayImportant.length > 0 || allDayEvents.length > 0 || timeline.length > 0;

  return (
    <div className="home-sch-wrap">
      {(todayImportant.length > 0 || allDayEvents.length > 0) && (
        <div className="sch-allday-pills">
          {todayImportant.map((d) => (
            <button
              key={d.id}
              type="button"
              className="sch-allday-pill important"
              onClick={(e) => {
                e.stopPropagation();
                navigate("days");
              }}
            >
              <span>{str(d, "name", str(d, "title"))}</span>
              <small>重要日子</small>
            </button>
          ))}
          {allDayEvents.map((occ) => (
            <button
              key={`${occ.sourceId}:${occ.occurrenceDay}`}
              type="button"
              className={`sch-allday-pill sch-tone-${toneOf(occ.data.tone)}`}
              onClick={(e) => {
                e.stopPropagation();
                navigate("schedule");
              }}
            >
              <span>{occ.data.title}</span>
              <small>全天</small>
            </button>
          ))}
        </div>
      )}

      {!hasAnything ? (
        <p className="home-empty">
          今天还没有日程安排。会议、约定或定时任务会按时间轴排列在这里。
        </p>
      ) : (
        <>
          {pastItems.length > 0 && (
            <button
              type="button"
              className="ghost home-sch-past-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setShowPast(!showPast);
              }}
            >
              {showPast
                ? `收起已过去的 ${pastItems.length} 项`
                : `已过去 ${pastItems.length} 项 · 展开查看`}
            </button>
          )}
          {shown.length === 0 && pastItems.length > 0 && (
            <p className="home-empty">今天余下的时间暂无日程安排。</p>
          )}
          {shown.map((item) => {
            if (item.kind === "event") {
              const occ = item.occurrence;
              return (
                <div
                  key={item.key}
                  className={`home-sch-row sch-tone-${toneOf(occ.data.tone)}${item.isPast ? " past" : ""}`}
                >
                  <span className="home-sch-clock">{item.startTime}</span>
                  <div className="home-sch-main">
                    <span className="home-sch-title">{occ.data.title}</span>
                    <span className="home-sch-sub">
                      {item.endTime ? `至 ${item.endTime}` : ""}
                      {occ.data.location ? ` · ${occ.data.location}` : ""}
                    </span>
                  </div>
                </div>
              );
            }
            if (item.kind === "task") {
              const t = item.task;
              const done = t.status === "completed";
              const blocked = (blockers.get(t.id)?.length ?? 0) > 0;
              return (
                <div
                  key={item.key}
                  className={`home-sch-row is-task${item.isPast ? " past" : ""}`}
                >
                  <span className="home-sch-clock">{item.startTime}</span>
                  <div className="home-sch-main">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <button
                        type="button"
                        className={"sch-task-check" + (done ? " done" : "")}
                        disabled={blocked}
                        aria-label={(done ? "恢复 " : "完成 ") + t.title}
                        onClick={(e) => {
                          e.stopPropagation();
                          perform(enqueue(done ? "reopen" : "complete", t.id));
                        }}
                      >
                        <Icon name="check" size={11} />
                      </button>
                      <span
                        className={"home-sch-title" + (done ? " done" : "")}
                      >
                        {t.title}
                      </span>
                    </div>
                    <span className="home-sch-sub">
                      {t.scheduleDuration ? `${t.scheduleDuration}m` : "任务"}
                    </span>
                  </div>
                </div>
              );
            }
            return null;
          })}
          {!showPast && upcomingItems.length > 5 && (
            <button
              type="button"
              className="home-task-more"
              onClick={(e) => {
                e.stopPropagation();
                navigate("schedule");
              }}
            >
              查看其余 {upcomingItems.length - 5} 项安排
              <Icon name="arrow" size={13} />
            </button>
          )}
        </>
      )}
    </div>
  );
}
