import React, { useMemo, useState } from "react";
import { BarChart, Stats, daysInMonth, monthNow, today } from "../ui/shared.tsx";
import {
  buildHeatMonthTicks, buildPomodoroHeatGrid, formatPadCount, formatPomodoroSpan, formatShanghaiTime,
  pomodoroDotLevels, pomodoroHeatLevel, type ScopedPomodoroStats,
} from "./pomodoro-ui.ts";
import "./practice.css";

export function hours(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? minutes + "m" : Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m";
}

/** The scope's rhythm at a glance: this month's numbers, a bar per day, and nine months as a heat grid. */
export function Rhythm({
  name,
  daily,
  month,
}: {
  name: string;
  daily: Record<string, number>;
  month: string;
}) {
  const now = today();
  const days = daysInMonth(month);
  const period = month === monthNow() ? "本月" : month;
  const monthTotal = days.reduce((n, d) => n + (daily[d] ?? 0), 0);
  const activeDays = days.filter((d) => (daily[d] ?? 0) > 0).length;
  const shift = (day: string, by: number) => {
    const d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + by);
    return d.toISOString().slice(0, 10);
  };
  let streak = 0;
  for (
    let d = (daily[now] ?? 0) > 0 ? now : shift(now, -1);
    (daily[d] ?? 0) > 0;
    d = shift(d, -1)
  )
    streak++;
  // 39 weeks (~9 months) ending this week, Sunday on top — keeps square cells tight and balanced.
  const heatWeeks = 39;
  const cells = useMemo(() => buildPomodoroHeatGrid(now, heatWeeks), [now]);
  const monthTicks = useMemo(() => buildHeatMonthTicks(cells, now), [cells, now]);
  const peak = Math.max(1, ...cells.map((d) => daily[d] ?? 0));
  const level = (seconds: number) =>
    seconds <= 0 ? 0 : Math.min(4, 1 + Math.floor((seconds / peak) * 3.999));
  return (
    <section className="rhythm">
      <header>
        <strong>{name} · 节奏</strong>
        <small>{period}与近 9 个月</small>
      </header>
      <Stats
        items={[
          [period, hours(monthTotal)],
          ["今日", hours(daily[now] ?? 0)],
          [period === "本月" ? "本月推进天数" : "推进天数", activeDays + " 天"],
          ["连续", streak + " 天"],
        ]}
      />
      <BarChart
        label={period + "每日时长"}
        unit=" 分钟"
        points={days.map((d) => ({
          x: d,
          y: daily[d] === undefined ? null : Math.round(daily[d] / 60),
          done: true,
        }))}
      />
      <div className="heat">
        <div className="heat-caption">
          <span>近 9 个月 · 周日起</span>
          <small>
            少
            {[0, 1, 2, 3, 4].map((l) => (
              <i key={l} data-level={l} />
            ))}
            多
          </small>
        </div>
        <div
          className="heat-grid"
          style={{ "--weeks": heatWeeks } as React.CSSProperties}
        >
          {cells.map((d) => (
            <i
              key={d}
              data-level={d > now ? undefined : level(daily[d] ?? 0)}
              className={d > now ? "future" : d === now ? "today" : ""}
              title={d + " · " + hours(daily[d] ?? 0)}
            />
          ))}
        </div>
        <div
          className="heat-months"
          style={{ "--weeks": heatWeeks } as React.CSSProperties}
          aria-hidden="true"
        >
          {monthTicks.map((t) => {
            const atEdge = t.week >= heatWeeks - 2;
            return (
              <span
                key={`${t.week}-${t.label}`}
                className={atEdge ? "edge" : undefined}
                style={{
                  gridColumn: atEdge ? `${t.week + 1} / -1` : `${t.week + 1}`,
                }}
              >
                {t.label}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function PomodoroRecordsList({
  records,
  domainNames,
  showStreaks,
  showHeading = true,
}: {
  records: ScopedPomodoroStats["records"];
  domainNames: Map<string, string>;
  showStreaks: boolean;
  showHeading?: boolean;
}) {
  const [limit, setLimit] = useState(8);
  const visibleRecords = records.slice(0, limit);
  const remaining = Math.max(0, records.length - visibleRecords.length);
  return (
    <div className={"pomodoro-history" + (showHeading ? "" : " standalone")}>
      {showHeading && (
        <div className="pomodoro-history-head">
          <span>番茄钟记录 · 每次 25 分钟</span>
          <small>{records.length} 条</small>
        </div>
      )}
      {records.length === 0 ? (
        <p className="pomodoro-history-empty">
          完成满 25 分钟的番茄钟后会记在这里
        </p>
      ) : (
        <>
          <div className="pomodoro-history-list">
            {visibleRecords.map((rec) => {
              const domainName = rec.domainId
                ? domainNames.get(rec.domainId)
                : undefined;
              const endClock = formatShanghaiTime(rec.endedAt);
              return (
                <div className="pomodoro-history-row" key={rec.id}>
                  <span className="mono pomodoro-history-date">
                    {rec.day.slice(5)}
                    {endClock ? ` ${endClock}` : ""}
                  </span>
                  <span className="pomodoro-history-title selectable-text">
                    {rec.title || domainName || "番茄钟"}
                    {showStreaks && domainName && rec.title && rec.title !== domainName && (
                      <small> · {domainName}</small>
                    )}
                  </span>
                  {showStreaks && rec.chainLength >= 2 && (
                    <span className="pomodoro-chain-pill">
                      连击 {rec.chainIndex}/{rec.chainLength}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {(remaining > 0 || limit > 8) && (
            <div className="pomodoro-history-actions">
              {remaining > 0 && (
                <button
                  type="button"
                  className="ghost pomodoro-history-toggle"
                  onClick={() => setLimit((n) => n + 20)}
                >
                  加载更多（剩余 {remaining} 条）
                </button>
              )}
              {limit > 8 && (
                <button
                  type="button"
                  className="ghost pomodoro-history-toggle"
                  onClick={() => setLimit(8)}
                >
                  收起
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Dedicated Pomodoro rhythm heatmap, peak stats, and pure-Pomodoro history. */
export function PomodoroRhythm({
  name,
  summary,
  month,
  domainNames,
  showStreaks,
  embedded = false,
  showHistory = true,
}: {
  name?: string;
  summary: ScopedPomodoroStats;
  month: string;
  domainNames: Map<string, string>;
  showStreaks: boolean;
  embedded?: boolean;
  showHistory?: boolean;
}) {
  const now = today();
  const days = daysInMonth(month);
  const todayCount = summary.dailyCounts[now] ?? 0;
  const monthCount = days.reduce((n, d) => n + (summary.dailyCounts[d] ?? 0), 0);
  const heatWeeks = 39;
  const cells = useMemo(() => buildPomodoroHeatGrid(now, heatWeeks), [now]);
  const monthTicks = useMemo(() => buildHeatMonthTicks(cells, now), [cells, now]);
  const peak = Math.max(1, ...cells.map((d) => summary.dailyCounts[d] ?? 0));
  return (
    <section className={"rhythm pomodoro-rhythm" + (embedded ? " embedded" : "")}>
      {!embedded && (
        <header>
          <strong>{name ? `${name} · 番茄钟节奏` : "番茄钟节奏"}</strong>
          <small>
            {showStreaks
              ? `全部领域 · 累计 ${summary.totalCompleted} 个`
              : `累计 ${summary.totalCompleted} 个`}
          </small>
        </header>
      )}
      <div className="pomo-metrics">
        {(showStreaks
          ? [
              {
                label: "今日",
                value: todayCount,
                sub: formatPomodoroSpan(todayCount),
                dots: pomodoroDotLevels(todayCount, 1, 2),
                chain: false,
              },
              {
                label: month === monthNow() ? "本月" : month,
                value: monthCount,
                sub: formatPomodoroSpan(monthCount),
                dots: pomodoroDotLevels(monthCount, 2, 1),
                chain: false,
              },
              {
                label: "单日最高",
                value: summary.bestDayCount,
                sub: summary.bestDay ? summary.bestDay.slice(5) : "—",
                dots: pomodoroDotLevels(summary.bestDayCount, 1, 2),
                chain: false,
              },
              {
                label: "最高连续",
                value: summary.maxStreak,
                sub: formatPomodoroSpan(summary.maxStreak),
                dots: pomodoroDotLevels(summary.maxStreak, 1, 2),
                chain: true,
              },
            ]
          : [
              {
                label: "今日",
                value: todayCount,
                sub: formatPomodoroSpan(todayCount),
                dots: pomodoroDotLevels(todayCount, 1, 2),
                chain: false,
              },
              {
                label: month === monthNow() ? "本月" : month,
                value: monthCount,
                sub: formatPomodoroSpan(monthCount),
                dots: pomodoroDotLevels(monthCount, 2, 1),
                chain: false,
              },
              {
                label: "单日最高",
                value: summary.bestDayCount,
                sub: summary.bestDay ? summary.bestDay.slice(5) : "—",
                dots: pomodoroDotLevels(summary.bestDayCount, 1, 2),
                chain: false,
              },
              {
                label: "累计",
                value: summary.totalCompleted,
                sub: formatPomodoroSpan(summary.totalCompleted),
                dots: pomodoroDotLevels(summary.totalCompleted, 5, 1),
                chain: false,
              },
            ]
        ).map((item) => (
          <div className="pomo-metric" key={item.label}>
            <span className="pomo-metric-head">
              <span className="pomo-metric-label">{item.label}</span>
              {item.sub !== "—" && (
                <em className="pomo-metric-sub mono">{item.sub}</em>
              )}
            </span>
            <span className="pomo-metric-val">
              <strong>{formatPadCount(item.value)}</strong>
              <span
                className={"pomo-dots" + (item.chain ? " chain" : "")}
                aria-hidden="true"
              >
                {item.dots.map((lv, idx) => (
                  <i key={idx} data-level={lv} />
                ))}
              </span>
            </span>
          </div>
        ))}
      </div>
      <BarChart
        label={month === monthNow() ? "本月每日番茄钟" : `${month} 每日番茄钟`}
        unit=" 个"
        points={days.map((d) => ({
          x: d,
          y: summary.dailyCounts[d] === undefined ? null : summary.dailyCounts[d],
          done: true,
        }))}
      />
      <div className="heat">
        <div className="heat-caption">
          <span>近 9 个月 · 周日起</span>
          <small>
            少
            {[0, 1, 2, 3, 4].map((l) => (
              <i key={l} data-level={l} />
            ))}
            多
          </small>
        </div>
        <div
          className="heat-grid"
          style={{ "--weeks": heatWeeks } as React.CSSProperties}
        >
          {cells.map((d) => {
            const count = summary.dailyCounts[d] ?? 0;
            const dayStreak = showStreaks ? (summary.dailyMaxStreak[d] ?? 0) : 0;
            const tip =
              `${d} · ${count} 个番茄钟` +
              (dayStreak >= 2 ? ` · 最高连续 ${dayStreak} 个` : "");
            return (
              <i
                key={d}
                data-level={d > now ? undefined : pomodoroHeatLevel(count, peak)}
                className={d > now ? "future" : d === now ? "today" : ""}
                title={tip}
              />
            );
          })}
        </div>
        <div
          className="heat-months"
          style={{ "--weeks": heatWeeks } as React.CSSProperties}
          aria-hidden="true"
        >
          {monthTicks.map((t) => {
            const atEdge = t.week >= heatWeeks - 2;
            return (
              <span
                key={`${t.week}-${t.label}`}
                className={atEdge ? "edge" : undefined}
                style={{
                  gridColumn: atEdge ? `${t.week + 1} / -1` : `${t.week + 1}`,
                }}
              >
                {t.label}
              </span>
            );
          })}
        </div>
      </div>
      {showHistory && (
        <PomodoroRecordsList
          records={summary.records}
          domainNames={domainNames}
          showStreaks={showStreaks}
        />
      )}
    </section>
  );
}
