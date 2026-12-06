import {
  isPomodoro,
  timeSummary,
  type PomodoroSummary,
} from "../../../../modules/practice/index.ts";
import React, { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import "./practice.css";
import { Icon } from "../ui/Icon.tsx";
import { readingLink } from "./reading-links.ts";
import {
  practiceTimerMode,
  subscribePracticeTimerMode,
} from "../data/practice-sessions.ts";
import {
  buildHeatMonthTicks,
  buildPomodoroHeatGrid,
  formatPadCount,
  formatPomodoroSpan,
  formatShanghaiTime,
  normalizePracticeOverviewMode,
  pomodoroDotLevels,
  pomodoroHeatLevel,
  projectPomodoroScope,
  usePomodoroSummary,
  type PracticeOverviewMode,
  type ScopedPomodoroStats,
} from "./pomodoro-ui.ts";
import {
  useEntities,
  put,
  type AnyEntity as Entity,
  type Data,
} from "../data/entities.ts";
import {
  Heading,
  Panel,
  Empty,
  RecordForm,
  BarChart,
  Stats,
  Month,
  monthNow,
  today,
  str,
  num,
  arr,
  perform,
  usePreference,
  daysInMonth,
} from "../ui/shared.tsx";
import {
  duration,
  sessionSeconds,
  controlSession,
  startPracticeSession,
  PracticeTimerModePicker,
  Timer,
  EventTime,
} from "./PracticeTimer.tsx";
import {
  bindPracticeShortcut, hasMacPracticeShortcut, observePracticeShortcutBinding, practiceShortcutTarget, samePracticeTarget,
} from "./mac-practice-shortcut.ts";
export function Practice({ eventRequest }: { eventRequest?: { id: string } }) {
  const timerMode = useSyncExternalStore(
    subscribePracticeTimerMode,
    practiceTimerMode,
  );
  const requestedEvent = eventRequest?.id;
  const { entities } = useEntities(
    "domain",
    "activity",
    "problem",
    "solution",
    "session",
    "progress",
    "practiceEvent",
    "readingItem",
  );
  const domains = entities
    .filter((e) => e.type === "domain")
    .sort((a, b) => num(a, "order") - num(b, "order"));
  const [domainId, setDomain] = usePreference("practice-domain", "");
  const domain = domains.find((e) => e.id === domainId) ?? domains[0];
  const activities = entities.filter(
    (e) =>
      e.type === "activity" &&
      e.data.domainId === domain?.id &&
      !e.data.archived,
  );
  const [activityId, setActivity] = useState("");
  const [eventId, setEvent] = useState(requestedEvent ?? "");
  const [starting, setStarting] = useState(false);
  const [bound, setBound] = useState(practiceShortcutTarget);
  useEffect(() => observePracticeShortcutBinding(() => setBound(practiceShortcutTarget())), []);
  const events = entities.filter(
    (e) =>
      e.type === "practiceEvent" &&
      e.data.domainId === domain?.id &&
      (!activityId || e.data.activityId === activityId),
  );
  const event = events.find((e) => e.id === eventId);
  const source = entities.find(
    (e) => e.type === "readingItem" && e.id === event?.data.readingItemId,
  );
  const sourceLink =
    source &&
    (readingLink(str(source, "note")) ?? readingLink(str(source, "title")));

  const [tab, setTab] = useState("activities");
  const [overview, setOverview] = useState(false);
  const [overviewMonth, setOverviewMonth] = useState(monthNow());
  const [problemId, setProblem] = useState("");
  const [solutionId, setSolution] = useState("");
  const [form, setForm] = useState<
    "domain" | "activity" | "problem" | "solution" | "manual" | "event" | null
  >(null);
  const [editing, setEditing] = useState<Entity>();
  const [month, setMonth] = useState(monthNow());
  const [generalNote, setGeneralNote] = usePreference(
    "practice-progress-draft",
    "",
  );
  const [eventNotes, setEventNotes] = usePreference<Record<string, string>>(
    "practice-event-drafts",
    {},
  );
  const note = event ? (eventNotes[event.id] ?? "") : generalNote;
  const setNote = (value: string) => {
    if (!event) {
      setGeneralNote(value);
      return;
    }
    const next = { ...eventNotes };
    if (value) next[event.id] = value;
    else delete next[event.id];
    setEventNotes(next);
  };
  useEffect(() => {
    const target = entities.find(
      (e) => e.type === "practiceEvent" && e.id === requestedEvent,
    );
    if (!target) return;
    setOverview(false);
    setDomain(str(target, "domainId"));
    setActivity(str(target, "activityId"));
    setEvent(target.id);
    setProblem("");
    setSolution("");
    setTab("events");
    // The request is consumed once the event arrives from the store.
  }, [
    eventRequest,
    entities.some((e) => e.type === "practiceEvent" && e.id === requestedEvent),
  ]);
  const problems = entities.filter(
    (e) =>
      e.type === "problem" &&
      e.data.domainId === domain?.id &&
      (!activityId || e.data.activityId === activityId),
  );
  // The problem shown on the right; only an explicitly chosen one becomes part of what you push.
  const problem = problems.find((e) => e.id === problemId) ?? problems[0];
  const scopeProblem = problems.find((e) => e.id === problemId);
  const solutions = entities.filter(
    (e) => e.type === "solution" && e.data.problemId === problem?.id,
  );
  const selectedSolution = solutions.find((e) => e.id === solutionId);
  const placement = event
    ? {
        eventId: event.id,
        ...(event.data.activityId
          ? { activityId: str(event, "activityId") }
          : {}),
      }
    : {
        ...(activityId ? { activityId } : {}),
        ...(problems.some((p) => p.id === problemId) ? { problemId } : {}),
        ...(problems.some((p) => p.id === problemId) &&
        solutions.some((s) => s.id === solutionId)
          ? { solutionId }
          : {}),
      };
  const target = domain ? { domainId: domain.id, ...placement } : null;
  const targetTitle = event
    ? str(event, "title")
    : selectedSolution && scopeProblem
      ? str(selectedSolution, "title")
      : scopeProblem
        ? str(scopeProblem, "title")
        : str(activities.find((e) => e.id === activityId), "name", str(domain, "name"));
  const isBound = Boolean(bound && target && samePracticeTarget(bound, target));
  const allSessions = useMemo(
    () => entities.filter((e) => e.type === "session"),
    [entities],
  );
  const sessions = allSessions.filter((e) => e.data.domainId === domain?.id);
  const running = allSessions.find((e) =>
    ["running", "paused"].includes(str(e, "status")),
  );
  const pomodoro = usePomodoroSummary(allSessions, running);
  const scopedPomodoro = useMemo(
    () =>
      pomodoro && domain
        ? projectPomodoroScope(pomodoro, {
            domainId: domain.id,
            activityId: activityId || undefined,
          })
        : null,
    [pomodoro, domain?.id, activityId],
  );
  const domainNames = useMemo(
    () => new Map(domains.map((d) => [d.id, str(d, "name")])),
    [domains],
  );
  const selectDomain = (id: string) => {
    setOverview(false);
    setDomain(id);
    setActivity("");
    setProblem("");
    setSolution("");
    setEvent("");
  };
  const logs = entities
    .filter(
      (e) =>
        e.type === "progress" &&
        e.data.domainId === domain?.id &&
        (!activityId || e.data.activityId === activityId) &&
        (!event || e.data.eventId === event.id) &&
        (!scopeProblem || e.data.problemId === scopeProblem.id),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  function path(e?: Entity): string {
    if (!e) return "领域记录";
    const names = [str(e, "title")];
    const seen = new Set([e.id]);
    let parent = solutions.find((s) => s.id === e.data.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(str(parent, "title"));
      parent = solutions.find((s) => s.id === parent!.data.parentId);
    }
    return names.join(" / ");
  }
  async function start() {
    if (!target) throw new Error("请先添加领域");
    if (running || starting) return;
    if (event && ["resolved", "discarded"].includes(str(event, "status")))
      return;
    setStarting(true);
    try {
      await startPracticeSession(target, targetTitle);
    } finally {
      setStarting(false);
    }
  }
  function open(type: typeof form, e?: Entity) {
    setEditing(e);
    setForm(type);
  }
  async function progress() {
    if (!domain || !note.trim()) return;
    await put("progress", {
      domainId: domain.id,
      ...placement,
      day: today(),
      body: note,
    });
    setNote("");
  }
  const summary = timeSummary(sessions, Date.now());
  const total = Object.entries(summary.daily)
    .filter(([day]) => day.startsWith(month))
    .reduce((sum, [, seconds]) => sum + seconds, 0);
  const statusName: Record<string, string> = {
    pending: "待推进",
    active: "推进中",
    resolved: "已解决",
    discarded: "已废弃",
  };
  const activityName = str(
    activities.find((e) => e.id === activityId),
    "name",
  );
  const monthSeconds = (list: Entity[]) =>
    Object.entries(timeSummary(list, Date.now()).daily)
      .filter(([day]) => day.startsWith(month))
      .reduce((sum, [, seconds]) => sum + seconds, 0);
  const todaySeconds = summary.daily[today()] ?? 0;
  /** Totals read better as 3h 05m than as a stopwatch. */
  const hours = (seconds: number) => {
    const m = Math.round(seconds / 60);
    return m < 60
      ? m + "m"
      : Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
  };
  // Solutions as a tree, depth-first, so branches read top to bottom.
  const tree: { e: Entity; depth: number }[] = [];
  (function walk(parent: string | undefined, depth: number) {
    for (const e of solutions.filter(
      (s) => (s.data.parentId || undefined) === parent,
    )) {
      if (tree.some((row) => row.e.id === e.id)) continue;
      tree.push({ e, depth });
      walk(e.id, depth + 1);
    }
  })(undefined, 0);
  for (const e of solutions)
    if (!tree.some((row) => row.e.id === e.id)) tree.push({ e, depth: 0 });
  return (
    <>
      <Heading
        eyebrow="YOUR PERSONAL PRACTICE"
        title="个人推进台"
        description="在领域和子领域里推进事件，或沿着问题的方案继续。"
      >
        <button onClick={() => open("domain")}>＋ 领域</button>
        {!overview && (
          <button
            disabled={!domain}
            onClick={() => open("manual")}
          >
            ＋ 补记时间
          </button>
        )}
      </Heading>
      <div className="practice-bar">
        <div className="domain-chips">
          {domains.length > 0 && (
            <button
              className={overview ? "selected" : ""}
              onClick={() => setOverview(true)}
            >
              总览
            </button>
          )}
          {domains.map((e) => (
            <button
              key={e.id}
              className={!overview && domain?.id === e.id ? "selected" : ""}
              onClick={() => selectDomain(e.id)}
            >
              {e.data.focused ? <i className="focus-dot" /> : null}
              {str(e, "name")}
            </button>
          ))}
        </div>
        {domain && !overview && (
          <div className="toolbar">
            <button
              className="ghost"
              onClick={() =>
                perform(
                  put(
                    "domain",
                    { ...domain.data, focused: !domain.data.focused },
                    domain,
                  ),
                )
              }
            >
              {domain.data.focused ? "★ 当前专注" : "☆ 加入专注"}
            </button>
            <button className="ghost" onClick={() => open("domain", domain)}>
              编辑领域
            </button>
          </div>
        )}
      </div>
      {overview && domains.length > 0 && pomodoro ? (
        <PracticeOverview
          domains={domains}
          allSessions={allSessions}
          pomodoro={pomodoro}
          running={running}
          month={overviewMonth}
          setMonth={setOverviewMonth}
          domainNames={domainNames}
          hours={hours}
          onSelectDomain={selectDomain}
        />
      ) : domain ? (
        <div
          className={
            "columns practice" +
            (tab === "events" ? " practice-event-layout" : "")
          }
        >
          <Panel
            className="practice-cockpit"
            title="此刻推进"
            aside={
              <small className="mono">
                今日 {hours(todaySeconds)} · 本月 {hours(total)}
              </small>
            }
          >
            <div className="scope">
              <span className="crumb strong">{str(domain, "name")}</span>
              <span className="sep">/</span>
              <select
                aria-label="推进子领域"
                value={activityId}
                onChange={(e) => {
                  setActivity(e.target.value);
                  setProblem("");
                  setSolution("");
                  setEvent("");
                }}
              >
                <option value="">整个领域</option>
                {activities.map((e) => (
                  <option value={e.id} key={e.id}>
                    {str(e, "name")}
                  </option>
                ))}
              </select>
              {event && (
                <button className="crumb" onClick={() => setEvent("")}>
                  {str(event, "title")} ×
                </button>
              )}
              {scopeProblem && (
                <>
                  <span className="sep">/</span>
                  <button
                    className="crumb"
                    title="移出问题"
                    onClick={() => {
                      setProblem("");
                      setSolution("");
                      setEvent("");
                    }}
                  >
                    {str(scopeProblem, "title")} ×
                  </button>
                </>
              )}
              {scopeProblem && selectedSolution && (
                <>
                  <span className="sep">/</span>
                  <button
                    className="crumb"
                    title="移出方案"
                    onClick={() => setSolution("")}
                  >
                    {path(selectedSolution)} ×
                  </button>
                </>
              )}
            </div>
            <div className={"timer-stage" + (running ? " live" : " idle")}>
              {running ? (
                <>
                  <div className="timer-face">
                    <div className="timer-face-head">
                      <small>
                        {running.data.status === "running"
                          ? isPomodoro(running) ? "番茄钟" : "正在推进"
                          : "已暂停"}{" "}
                        · {str(running, "title")}
                      </small>
                      {isPomodoro(running) &&
                        pomodoro?.live.state === "running" &&
                        pomodoro.live.sessionId === running.id && (
                          <span className="pomodoro-live-pill">
                            {pomodoro.live.pendingCompletion
                              ? "即将记入完成"
                              : pomodoro.live.chainPosition >= 2
                                ? `连续第 ${pomodoro.live.chainPosition} 个`
                                : "第 1 个"}
                          </span>
                        )}
                    </div>
                    <Timer session={running} />
                  </div>
                  <div className="timer-controls">
                    <button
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
                      className="primary"
                      onClick={() => perform(controlSession(running, "finish"))}
                    >
                      结束
                    </button>
                    <button
                      className="muted"
                      title={isPomodoro(running) ? "误触废弃，不计入时长与番茄钟" : undefined}
                      onClick={() => perform(controlSession(running, "cancel"))}
                    >
                      {isPomodoro(running) ? "废弃不计入" : "取消本次"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="timer-face idle">
                    <small>
                      {event
                        ? str(event, "title")
                        : scopeProblem
                          ? selectedSolution
                            ? "沿方案推进"
                            : "推进这个问题"
                          : activityName
                            ? "推进这个子领域"
                            : "直接推进这个领域"}
                    </small>
                    <span className="timer-digits">00:00</span>
                  </div>
                  <div className="timer-controls">
                    <PracticeTimerModePicker />
                    <button
                      className="primary"
                      disabled={
                        starting ||
                        (!!event &&
                          ["resolved", "discarded"].includes(
                            str(event, "status"),
                          ))
                      }
                      onClick={() => perform(start())}
                    >
                      <Icon name="play" size={11} />
                      开始推进
                    </button>
                    {hasMacPracticeShortcut() && target && (
                      <button className="muted" disabled={isBound || Boolean(event && ["resolved", "discarded"].includes(str(event, "status")))}
                        onClick={() => bindPracticeShortcut(target, str(domain, "name") || targetTitle)}>
                        {isBound ? "已绑定 ⌃⇧T" : "绑定 ⌃⇧T"}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
            {!running &&
              timerMode === "pomodoro" &&
              pomodoro?.live.state === "resting" && (
                <div className="pomodoro-rest-hint" role="status">
                  已连续完成 {pomodoro.live.completedInChain} 个番茄钟 · 30 分钟内续开记为第{" "}
                  {pomodoro.live.nextPosition} 个
                </div>
              )}
            <div className="capture-box">
              <textarea
                className="capture-text"
                aria-label="推进记录"
                placeholder="记下这一步的进展、发现或卡点…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="form-actions">
                <small>
                  记在：
                  {event
                    ? str(event, "title")
                    : scopeProblem
                      ? path(selectedSolution) === "领域记录"
                        ? str(scopeProblem, "title")
                        : path(selectedSolution)
                      : activityName || str(domain, "name")}
                </small>
                <button
                  className="primary"
                  disabled={!note.trim()}
                  onClick={() => perform(progress())}
                >
                  记下进展
                </button>
              </div>
            </div>
            <div className="progress-timeline">
              {logs.length === 0 && (
                <p className="timeline-empty">这里会按时间留下每一步进展</p>
              )}
              {logs.map((e) => (
                <div key={e.id}>
                  <aside>
                    <span>{str(e, "day").slice(5)}</span>
                  </aside>
                  <div>
                    <p className="selectable-text">{str(e, "body")}</p>
                    <small>
                      {e.data.eventId
                        ? str(
                            entities.find((p) => p.id === e.data.eventId),
                            "title",
                            "事件",
                          )
                        : e.data.problemId
                          ? str(
                              entities.find((p) => p.id === e.data.problemId),
                              "title",
                            ) +
                            (e.data.solutionId
                              ? " / " +
                                path(
                                  solutions.find(
                                    (s) => s.id === e.data.solutionId,
                                  ),
                                )
                              : "")
                          : str(
                              activities.find(
                                (a) => a.id === e.data.activityId,
                              ),
                              "name",
                              "领域记录",
                            )}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
          <Panel
            className={
              "practice-map" + (tab === "events" ? " practice-events" : "")
            }
            title={
              tab === "stats"
                ? "时间统计"
                : tab === "events"
                  ? "事件"
                  : tab === "problems"
                    ? "问题与方案"
                    : "子领域"
            }
            aside={
              <div className="practice-map-tools">
                <div className="segmented">
                  {[
                    ["activities", "子领域"],
                    ["events", "事件"],
                    ["problems", "问题推进"],
                    ["stats", "时间统计"],
                  ].map(([key, label]) => (
                    <button
                      className={tab === key ? "active" : ""}
                      onClick={() => setTab(key)}
                      key={key}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {tab === "events" && (
                  <button
                    className="event-icon"
                    type="button"
                    aria-label="新建事件"
                    title="新建事件"
                    onClick={() => open("event")}
                  >
                    <Icon name="plus" size={15} />
                  </button>
                )}
                {tab === "stats" && <Month value={month} onChange={setMonth} />}
              </div>
            }
          >
            {tab === "activities" && (
              <>
                <div className="dense-list activity-list">
                  <button
                    className={!activityId ? "selected" : ""}
                    onClick={() => {
                      setActivity("");
                      setProblem("");
                      setSolution("");
                      setEvent("");
                    }}
                  >
                    <span className="row-main">
                      <strong>整个领域</strong>
                      <small>不细分，直接推进</small>
                    </span>
                    <span className="mono">{hours(total)}</span>
                  </button>
                  {activities.map((e) => {
                    const seconds = monthSeconds(
                      sessions.filter((s) => s.data.activityId === e.id),
                    );
                    return (
                      <button
                        key={e.id}
                        className={activityId === e.id ? "selected" : ""}
                        onClick={() => {
                          setActivity(e.id);
                          setProblem("");
                          setSolution("");
                          setEvent("");
                        }}
                      >
                        <span className="row-main">
                          <strong>{str(e, "name")}</strong>
                          <small>
                            {
                              entities.filter(
                                (p) =>
                                  p.type === "problem" &&
                                  p.data.activityId === e.id,
                              ).length
                            }{" "}
                            个问题 · 本月
                          </small>
                        </span>
                        <span className="bar">
                          <i
                            style={{
                              width:
                                (total ? (seconds / total) * 100 : 0) + "%",
                            }}
                          />
                        </span>
                        <span className="mono">{hours(seconds)}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  className="ghost add-row"
                  onClick={() => open("activity")}
                >
                  ＋ 子领域
                </button>
                <Rhythm
                  name={activityName || str(domain, "name")}
                  daily={
                    timeSummary(
                      activityId
                        ? sessions.filter(
                            (s) => s.data.activityId === activityId,
                          )
                        : sessions,
                      Date.now(),
                    ).daily
                  }
                  month={monthNow()}
                  hours={hours}
                />
                {scopedPomodoro && (
                  <PomodoroRhythm
                    key={`${domain.id}:${activityId}`}
                    name={activityName || str(domain, "name")}
                    summary={scopedPomodoro}
                    month={monthNow()}
                    domainNames={domainNames}
                    showStreaks={false}
                  />
                )}
              </>
            )}
            {tab === "events" && (
              <div className="event-list">
                {!events.length && (
                  <Empty text="添加一个阶段目标，例如听完 CS 61B。" />
                )}
                {events.map((entry) => (
                  <div
                    key={entry.id}
                    className={
                      "event-row " + (entry.id === eventId ? "selected" : "")
                    }
                  >
                    <button
                      className="event-select"
                      aria-pressed={entry.id === eventId}
                      onClick={() => {
                        setProblem("");
                        setSolution("");
                        setEvent(entry.id);
                      }}
                    >
                      <span className="event-label">
                        <strong>{str(entry, "title")}</strong>
                        <small>
                          {entry.data.status === "resolved"
                            ? "已完成"
                            : statusName[str(entry, "status")]}
                        </small>
                      </span>
                      <EventTime
                        sessions={sessions.filter(
                          (s) => s.data.eventId === entry.id,
                        )}
                      />
                    </button>
                    <button
                      className="event-icon"
                      type="button"
                      aria-label="编辑事件"
                      title="编辑事件"
                      onClick={() => open("event", entry)}
                    >
                      <Icon name="edit" size={15} />
                    </button>
                    {entry.id === eventId && (entry.data.note || source) && (
                      <div className="event-detail">
                        {entry.data.note && <p className="selectable-text">{str(entry, "note")}</p>}
                        {source && (
                          <p>
                            研究收藏 · {str(source, "title")}{" "}
                            {sourceLink && (
                              <a
                                href={sourceLink}
                                target="_blank"
                                rel="noreferrer"
                              >
                                打开原文 ↗
                              </a>
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {tab === "problems" && (
              <div className="problem-map">
                <div className="problem-list">
                  <div className="label">
                    问题 · {problems.length}
                    <button className="ghost" onClick={() => open("problem")}>
                      ＋
                    </button>
                  </div>
                  <div className="article-list">
                    {problems.length === 0 && (
                      <Empty text="记下一个真正想解决的问题" />
                    )}
                    {problems.map((e) => (
                      <button
                        className={
                          (problem?.id === e.id ? "selected " : "") +
                          str(e, "status")
                        }
                        onClick={() => {
                          setProblem(e.id);
                          setSolution("");
                          setEvent("");
                        }}
                        key={e.id}
                      >
                        <strong>{str(e, "title")}</strong>
                        <small>
                          {statusName[str(e, "status")]}
                          {scopeProblem?.id === e.id ? " · 正在推进" : ""}
                        </small>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="solution-pane">
                  {problem ? (
                    <>
                      <div className="label">
                        方案链
                        <span>
                          <button
                            className="ghost"
                            onClick={() => open("problem", problem)}
                          >
                            编辑问题
                          </button>
                          <button
                            className="ghost"
                            onClick={() => {
                              setEvent("");
                              setProblem(problem.id);
                              open("solution");
                            }}
                          >
                            ＋ 方案
                          </button>
                        </span>
                      </div>
                      <div className="solution-tree">
                        {tree.length === 0 && (
                          <Empty text="还没有方案。可以直接推进问题本身。" />
                        )}
                        {tree.map(({ e, depth }) => (
                          <div
                            className={
                              (selectedSolution?.id === e.id
                                ? "selected "
                                : "") + str(e, "status")
                            }
                            style={{ "--depth": depth } as React.CSSProperties}
                            key={e.id}
                          >
                            <button
                              className="node"
                              onClick={() => {
                                setEvent("");
                                setProblem(problem.id);
                                setSolution(e.id);
                              }}
                            >
                              <i />
                              <strong>{str(e, "title")}</strong>
                              <span className="pill">
                                {statusName[str(e, "status")] ??
                                  str(e, "status")}
                              </span>
                            </button>
                            {e.data.reason && <p className="selectable-text">{str(e, "reason")}</p>}
                            <span className="row-tools">
                              <button
                                onClick={() => {
                                  setEvent("");
                                  setProblem(problem.id);
                                  setSolution(e.id);
                                }}
                              >
                                沿这条链推进
                              </button>
                              <button onClick={() => open("solution", e)}>
                                编辑
                              </button>
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <Empty text="选择左侧的问题" />
                  )}
                </div>
              </div>
            )}
            {tab === "stats" && (
              <>
                <Stats
                  items={[
                    ["本月总计", hours(total)],
                    [
                      "记录次数",
                      String(
                        sessions.filter(
                          (e) =>
                            String(e.data.day).startsWith(month) &&
                            e.data.status !== "cancelled",
                        ).length,
                      ),
                    ],
                    ["今日", hours(todaySeconds)],
                  ]}
                />
                <BarChart
                  label="每日推进时长"
                  unit=" 分钟"
                  points={daysInMonth(month).map((day) => ({
                    x: day,
                    y:
                      summary.daily[day] === undefined
                        ? null
                        : Math.round(summary.daily[day] / 60),
                    done: true,
                  }))}
                />
                <p className="muted-note">
                  总计按时间段去重；手动补记单独计入。
                  {summary.unlocatedSeconds > 0
                    ? "旧计时缺少具体时段，按记录日期计入。"
                    : ""}
                  {summary.overlapSeconds > 0
                    ? `检测到 ${Math.round(summary.overlapSeconds / 60)} 分钟重叠，合计已去重。`
                    : ""}
                </p>
                <div className="dense-list">
                  {sessions
                    .filter((e) => String(e.data.day).startsWith(month))
                    .sort((a, b) => str(b, "day").localeCompare(str(a, "day")))
                    .map((e) => (
                      <div
                        key={e.id}
                        className={
                          e.data.status === "cancelled" ? "cancelled" : ""
                        }
                      >
                        <span className="mono day">
                          {str(e, "day").slice(5)}
                        </span>
                        <span className="row-main">
                          <strong>{str(e, "title")}</strong>
                          <small>
                            {e.data.status === "cancelled"
                              ? "已取消"
                              : e.data.manual
                                ? "手动补记"
                                : "计时记录"}
                          </small>
                        </span>
                        <strong className="mono">
                          {duration(sessionSeconds(e))}
                        </strong>
                        {e.data.status !== "cancelled" && (
                          <span className="row-tools">
                            <button
                              onClick={() =>
                                perform(controlSession(e, "cancel"))
                              }
                            >
                              取消记录
                            </button>
                          </span>
                        )}
                      </div>
                    ))}
                </div>
              </>
            )}
          </Panel>
        </div>
      ) : (
        <Empty text="添加你的第一个领域，例如 AI、健身或自动化" />
      )}
      {form && (
        <div className="modal-backdrop">
          <div className="modal">
            <header>
              <h2>
                {form === "manual" ? "补记推进时间" : editing ? "编辑" : "添加"}
              </h2>
              <button onClick={() => setForm(null)}>×</button>
            </header>
            {form === "domain" && (
              <RecordForm
                key={"domain" + editing?.id}
                type="domain"
                entity={editing}
                defaults={{ name: "", focused: true, order: domains.length }}
                fields={[
                  { key: "name", label: "领域名称", required: true },
                  { key: "focused", label: "首页专注", type: "checkbox" },
                ]}
                onSaved={() => setForm(null)}
                onCancel={() => setForm(null)}
              />
            )}{" "}
            {form === "activity" && domain && (
              <RecordForm
                type="activity"
                defaults={{ domainId: domain.id, name: "", archived: false }}
                fields={[{ key: "name", label: "子领域名称", required: true }]}
                onSaved={(id) => {
                  setActivity(id);
                  setForm(null);
                }}
                onCancel={() => setForm(null)}
              />
            )}{" "}
            {form === "problem" && domain && (
              <RecordForm
                key={"problem" + editing?.id}
                type="problem"
                entity={editing}
                defaults={{
                  domainId: domain.id,
                  ...(activityId ? { activityId } : {}),
                  title: "",
                  status: "active",
                  focused: false,
                }}
                fields={[
                  { key: "title", label: "问题", required: true },
                  {
                    key: "status",
                    label: "状态",
                    type: "select",
                    options: [
                      ["pending", "待推进"],
                      ["active", "推进中"],
                      ["resolved", "已解决"],
                      ["discarded", "已废弃"],
                    ],
                  },
                ]}
                onSaved={(id) => {
                  setProblem(id);
                  setForm(null);
                }}
                onCancel={() => setForm(null)}
              />
            )}{" "}
            {form === "event" && domain && (
              <RecordForm
                key={"event" + (editing?.id ?? domain.id + activityId)}
                draftScope={domain.id + ":" + activityId}
                type="practiceEvent"
                entity={editing}
                defaults={{
                  domainId: domain.id,
                  ...(activityId ? { activityId } : {}),
                  title: "",
                  status: "active",
                }}
                fields={[
                  { key: "title", label: "事件名称", required: true },
                  { key: "note", label: "阶段目标或说明", type: "textarea" },
                  {
                    key: "status",
                    label: "状态",
                    type: "select",
                    options: [
                      ["pending", "待推进"],
                      ["active", "推进中"],
                      ["resolved", "已完成"],
                      ["discarded", "已废弃"],
                    ],
                  },
                ]}
                onSaved={(id) => {
                  setProblem("");
                  setSolution("");
                  setEvent(id);
                  setTab("events");
                  setForm(null);
                }}
                onCancel={() => setForm(null)}
              />
            )}
            {form === "solution" && problem && (
              <RecordForm
                key={"solution" + editing?.id}
                type="solution"
                entity={editing}
                defaults={{
                  problemId: problem.id,
                  title: "",
                  status: "active",
                  ...(solutionId ? { parentId: solutionId } : {}),
                  reason: "",
                }}
                fields={[
                  { key: "title", label: "解决方案", required: true },
                  {
                    key: "parentId",
                    label: "父方案",
                    type: "select",
                    options: [
                      ["", "直接属于主问题"],
                      ...solutions
                        .filter((e) => e.id !== editing?.id)
                        .map(
                          (e) => [e.id, str(e, "title")] as [string, string],
                        ),
                    ],
                  },
                  {
                    key: "status",
                    label: "状态",
                    type: "select",
                    options: [
                      ["pending", "待推进"],
                      ["active", "推进中"],
                      ["resolved", "已完成"],
                      ["discarded", "已废弃"],
                    ],
                  },
                  { key: "reason", label: "发现 / 废弃原因", type: "textarea" },
                ]}
                onSaved={(id) => {
                  setSolution(id);
                  setForm(null);
                }}
                onCancel={() => setForm(null)}
              />
            )}{" "}
            {form === "manual" && domain && (
              <ManualSession
                domain={domain}
                activityId={event ? str(event, "activityId") : activityId}
                event={event}
                problemId={scopeProblem?.id}
                solutionId={solutionId}
                onClose={() => setForm(null)}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
function ManualSession({
  domain,
  activityId,
  problemId,
  solutionId,
  event,
  onClose,
}: {
  domain: Entity;
  activityId: string;
  problemId?: string;
  solutionId: string;
  event?: Entity;
  onClose: () => void;
}) {
  const [day, setDay] = useState(today());
  const [minutes, setMinutes] = useState("30");
  const [title, setTitle] = useState(
    event ? str(event, "title").slice(0, 500) : str(domain, "name"),
  );
  return (
    <form
      className="record-form"
      onSubmit={(e) => {
        e.preventDefault();
        perform(
          put("session", {
            domainId: domain.id,
            ...(activityId ? { activityId } : {}),
            ...(event ? { eventId: event.id } : {}),
            ...(problemId ? { problemId } : {}),
            ...(solutionId ? { solutionId } : {}),
            title,
            day,
            elapsedSeconds: Number(minutes) * 60,
            status: "finished",
            manual: true,
            segments: [],
          }).then(onClose),
        );
      }}
    >
      <label>
        内容
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        日期
        <input
          type="date"
          required
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
      <label>
        分钟
        <input
          type="number"
          required
          min="0.01"
          max="1440"
          step="0.01"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      <button className="primary">保存时间</button>
    </form>
  );
}

/** The scope's rhythm at a glance: this month's numbers, a bar per day, and half a year as a heat grid. */
function Rhythm({
  name,
  daily,
  month,
  hours,
}: {
  name: string;
  daily: Record<string, number>;
  month: string;
  hours: (seconds: number) => string;
}) {
  const now = today();
  const days = daysInMonth(month);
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
        <small>本月与近 9 个月</small>
      </header>
      <Stats
        items={[
          ["本月", hours(monthTotal)],
          ["今日", hours(daily[now] ?? 0)],
          ["本月推进天数", activeDays + " 天"],
          ["连续", streak + " 天"],
        ]}
      />
      <BarChart
        label="本月每日时长"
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

function PomodoroRecordsList({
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
function PomodoroRhythm({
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

/** Beta-only All-Domains Time & Pomodoro Overview inside Practice. */
function PracticeOverview({
  domains,
  allSessions,
  pomodoro,
  running,
  month,
  setMonth,
  domainNames,
  hours,
  onSelectDomain,
}: {
  domains: Entity[];
  allSessions: Entity[];
  pomodoro: PomodoroSummary;
  running?: Entity;
  month: string;
  setMonth: (m: string) => void;
  domainNames: Map<string, string>;
  hours: (seconds: number) => string;
  onSelectDomain: (id: string) => void;
}) {
  const [storedMode, setStoredMode] = usePreference<string>(
    "practice-overview-mode",
    "all",
  );
  const mode: PracticeOverviewMode = normalizePracticeOverviewMode(storedMode);
  const showTime = mode !== "pomodoro";
  const showPomodoro = mode !== "time";
  const isSingle = mode !== "all";

  const now = today();
  const effectiveMonth = month || monthNow();
  const days = daysInMonth(effectiveMonth);

  const monthPomoByDomain = useMemo(() => {
    const counts = new Map<string, number>();
    let orphanCount = 0;
    const known = new Set(domains.map((d) => d.id));
    for (const rec of pomodoro.records) {
      if (!rec.day.startsWith(effectiveMonth)) continue;
      if (rec.domainId && known.has(rec.domainId)) {
        counts.set(rec.domainId, (counts.get(rec.domainId) ?? 0) + 1);
      } else {
        orphanCount++;
      }
    }
    return { counts, orphanCount };
  }, [pomodoro.records, domains, effectiveMonth]);

  const { allTime, domainRows, orphanSeconds, monthSeconds, crossDomainOverlap } = useMemo(() => {
    const snapshotNow = Date.now();
    const globalSummary = timeSummary(allSessions, snapshotNow);
    const totalMonth = days.reduce((sum, d) => sum + (globalSummary.daily[d] ?? 0), 0);
    const known = new Set(domains.map((d) => d.id));
    const rows = domains
      .map((d) => {
        const s = timeSummary(
          allSessions.filter((x) => x.data.domainId === d.id),
          snapshotNow,
        );
        const seconds = days.reduce((sum, day) => sum + (s.daily[day] ?? 0), 0);
        return {
          domain: d,
          seconds,
          pomodoros: monthPomoByDomain.counts.get(d.id) ?? 0,
        };
      })
      .sort((a, b) => b.seconds - a.seconds || b.pomodoros - a.pomodoros);
    const orphanList = allSessions.filter((x) => !known.has(str(x, "domainId")));
    const orphanSec = orphanList.length
      ? days.reduce(
          (sum, day) => sum + (timeSummary(orphanList, snapshotNow).daily[day] ?? 0),
          0,
        )
      : 0;
    const sumBuckets = rows.reduce((sum, r) => sum + r.seconds, 0) + orphanSec;
    return {
      allTime: globalSummary,
      domainRows: rows,
      orphanSeconds: orphanSec,
      monthSeconds: totalMonth,
      crossDomainOverlap: Math.max(0, sumBuckets - totalMonth),
    };
  }, [domains, allSessions, days, monthPomoByDomain]);

  const todaySeconds = allTime.daily[now] ?? 0;
  const heatWeeks = 39;
  const heatCells = useMemo(() => buildPomodoroHeatGrid(now, heatWeeks), [now]);
  const heatMonths = useMemo(() => buildHeatMonthTicks(heatCells, now), [heatCells, now]);
  const heatPeak = useMemo(
    () => Math.max(1, ...heatCells.map((d) => allTime.daily[d] ?? 0)),
    [heatCells, allTime.daily],
  );

  const domainBreakdownList = (
    <>
      <div className="overview-domain-list">
        {domainRows.map(({ domain, seconds, pomodoros }) => (
          <button
            key={domain.id}
            type="button"
            className="overview-domain-row"
            onClick={() => onSelectDomain(domain.id)}
          >
            <span className="overview-domain-name">
              {domain.data.focused ? <i className="focus-dot" /> : null}
              <strong>{str(domain, "name")}</strong>
              {pomodoros > 0 && <small>{pomodoros} 个番茄钟</small>}
            </span>
            <span className="mono overview-domain-time">
              {hours(seconds)}
            </span>
          </button>
        ))}
        {(orphanSeconds > 0 || monthPomoByDomain.orphanCount > 0) && (
          <div className="overview-domain-row static">
            <span className="overview-domain-name">
              <strong>已删除领域</strong>
              {monthPomoByDomain.orphanCount > 0 && (
                <small>{monthPomoByDomain.orphanCount} 个番茄钟</small>
              )}
            </span>
            <span className="mono overview-domain-time">
              {hours(orphanSeconds)}
            </span>
          </div>
        )}
      </div>
      {crossDomainOverlap >= 60 && (
        <p className="pomodoro-history-empty">
          各领域合计含跨领域重叠 {hours(crossDomainOverlap)}，全领域总量已自动去重。
        </p>
      )}
    </>
  );

  return (
    <div className="practice-overview-wrap">
      {running && (
        <div className="timer-stage live practice-overview-live">
          <div className="timer-face">
            <div className="timer-face-head">
              <small>
                {running.data.status === "running"
                  ? isPomodoro(running) ? "番茄钟" : "正在推进"
                  : "已暂停"}{" "}
                · {str(running, "title")}
              </small>
              {isPomodoro(running) &&
                pomodoro.live.state === "running" &&
                pomodoro.live.sessionId === running.id && (
                  <span className="pomodoro-live-pill">
                    {pomodoro.live.pendingCompletion
                      ? "即将记入完成"
                      : pomodoro.live.chainPosition >= 2
                        ? `连续第 ${pomodoro.live.chainPosition} 个`
                        : "第 1 个"}
                  </span>
                )}
            </div>
            <Timer session={running} />
          </div>
          <div className="timer-controls">
            <button
              onClick={() =>
                perform(
                  controlSession(
                    running,
                    running.data.status === "running" ? "pause" : "resume",
                  ),
                )
              }
            >
              {running.data.status === "running" ? "暂停" : "继续"}
            </button>
            <button
              className="primary"
              onClick={() => perform(controlSession(running, "finish"))}
            >
              结束
            </button>
            <button
              className="muted"
              title={isPomodoro(running) ? "误触废弃，不计入时长与番茄钟" : undefined}
              onClick={() => perform(controlSession(running, "cancel"))}
            >
              {isPomodoro(running) ? "废弃不计入" : "取消本次"}
            </button>
          </div>
        </div>
      )}
      <div className="practice-overview-toolbar">
        <div className="segmented" role="group" aria-label="总览视图">
          {(
            [
              ["all", "全部"],
              ["time", "时间统计"],
              ["pomodoro", "番茄钟"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={mode === key ? "active" : ""}
              aria-pressed={mode === key}
              onClick={() => setStoredMode(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <Month
          value={effectiveMonth}
          onChange={(m) => setMonth(m || monthNow())}
        />
      </div>
      <div className={"columns practice-overview" + (isSingle ? " single" : "")}>
        {showTime && (
          <Panel
            title="全领域时间积累"
            aside={<small className="mono">{domains.length} 个领域</small>}
          >
            <div className="practice-overview-stack">
              <Stats
                items={[
                  ["今日", hours(todaySeconds)],
                  [effectiveMonth === monthNow() ? "本月" : effectiveMonth, hours(monthSeconds)],
                  ["累计", hours(allTime.totalSeconds)],
                ]}
              />
              <BarChart
                label={effectiveMonth === monthNow() ? "本月每日投入" : `${effectiveMonth} 每日投入`}
                unit=" 分钟"
                points={days.map((d) => ({
                  x: d,
                  y: allTime.daily[d] === undefined ? null : Math.round(allTime.daily[d] / 60),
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
                  {heatCells.map((d) => {
                    const sec = allTime.daily[d] ?? 0;
                    return (
                      <i
                        key={d}
                        data-level={d > now ? undefined : pomodoroHeatLevel(sec, heatPeak)}
                        className={d > now ? "future" : d === now ? "today" : ""}
                        title={`${d} · ${hours(sec)}`}
                      />
                    );
                  })}
                </div>
                <div
                  className="heat-months"
                  style={{ "--weeks": heatWeeks } as React.CSSProperties}
                  aria-hidden="true"
                >
                  {heatMonths.map((t) => {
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
              {!isSingle && (
                <div className="overview-domains">
                  <div className="pomodoro-history-head">
                    <span>{effectiveMonth === monthNow() ? "本月各领域投入" : `${effectiveMonth} 各领域投入`}</span>
                    <small>{domains.length} 个领域</small>
                  </div>
                  {domainBreakdownList}
                </div>
              )}
            </div>
          </Panel>
        )}
        {mode === "time" && (
          <Panel
            title={effectiveMonth === monthNow() ? "本月各领域投入" : `${effectiveMonth} 各领域投入`}
            aside={<small className="mono">{domains.length} 个领域</small>}
          >
            <div className="overview-domains standalone">
              {domainBreakdownList}
            </div>
          </Panel>
        )}
        {showPomodoro && (
          <Panel
            title="全领域番茄钟"
            aside={<small className="mono">累计 {pomodoro.totalCompleted} 个</small>}
          >
            <PomodoroRhythm
              summary={pomodoro}
              month={effectiveMonth}
              domainNames={domainNames}
              showStreaks
              embedded
              showHistory={!isSingle}
            />
          </Panel>
        )}
        {mode === "pomodoro" && (
          <Panel
            title="番茄钟记录 · 每次 25 分钟"
            aside={<small className="mono">{pomodoro.records.length} 条</small>}
          >
            <PomodoroRecordsList
              records={pomodoro.records}
              domainNames={domainNames}
              showStreaks
              showHeading={false}
            />
          </Panel>
        )}
      </div>
    </div>
  );
}
