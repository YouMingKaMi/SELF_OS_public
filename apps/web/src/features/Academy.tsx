import React, { useEffect, useMemo, useState } from "react";
import { timeSummary } from "../../../../modules/practice/index.ts";
import { loadEntities, put, useEntities, type AnyEntity as Row } from "../data/entities.ts";
import { Icon } from "../ui/Icon.tsx";
import { BarChart, Empty, Month, Panel, Stats, monthNow, num, perform, str, today } from "../ui/shared.tsx";
import { duration } from "./PracticeTimer.tsx";
import { useBackDismiss } from "./mobile/MobileKit.tsx";
import { hours, PomodoroRecordsList, PomodoroRhythm, Rhythm } from "./PracticeRhythm.tsx";
import { buildPomodoroHeatGrid, projectPomodoroScope, usePomodoroSummary } from "./pomodoro-ui.ts";
import "./academy.css";

type Summary = ReturnType<typeof timeSummary>;
type Center = { domain: Row; activities: Row[]; sessions: Row[]; notes: Row[]; progress: Row[] };
type Section = { key: string; label: string; icon: string; render: React.ComponentType<Center> };
type DirectoryFilter = "all" | "focused" | "active";

// Bind private modules to a domain's stable ID, never its editable display name.
// A module can use its own hooks and views without changing the directory or other centers.
const centerModules = new Map<string, readonly Section[]>();

function mark(name: string, size = 18) {
  const icons: Record<string, string> = {
    ai: "dept-academy", 人工智能: "dept-academy", 计算机: "dept-code", 健身: "dept-heart",
    英语: "dept-globe", 经济学: "metrics", 自媒体: "dept-pen", crypto: "treasury",
    自动化: "gear", 游戏开发: "dept-box", 思维与决策: "dept-compass", 音乐: "dept-music",
  };
  return <Icon name={icons[name.trim().toLowerCase()] ?? "dept-spark"} size={size} />;
}

function useClock(sessions: Row[], live = true) {
  const running = live && sessions.some(row => row.data.status === "running");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    const timer = window.setInterval(refresh, running ? 1000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [running]);
  return now;
}

function shiftDay(day: string, by: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

function recentDays(count = 28) {
  const day = today();
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(shiftDay(day, -i));
  return out;
}

function activeStreak(daily: Record<string, number>, nowDay: string) {
  let streak = 0;
  for (
    let d = (daily[nowDay] ?? 0) > 0 ? nowDay : shiftDay(nowDay, -1);
    (daily[d] ?? 0) > 0;
    d = shiftDay(d, -1)
  ) {
    streak++;
  }
  return streak;
}

function monthSeconds(daily: Record<string, number>, month: string) {
  let sum = 0;
  for (const [day, sec] of Object.entries(daily)) {
    if (day.startsWith(month)) sum += sec;
  }
  return sum;
}

function MiniHeat({ daily, cells, nowDay, monthSec }: {
  daily: Summary["daily"];
  cells: string[];
  nowDay: string;
  monthSec: number;
}) {
  const peak = Math.max(1, ...cells.map(d => daily[d] ?? 0));
  const level = (seconds: number) =>
    seconds <= 0 ? 0 : Math.min(4, 1 + Math.floor((seconds / peak) * 3.999));
  return (
    <span className="ac-mini-heat">
      <span className="ac-mini-heat-head">
        <span>近半年节奏</span>
        <b className="mono">{monthSec > 0 ? `本月 ${hours(monthSec)}` : "本月未推进"}</b>
      </span>
      <span className="ac-mini-heat-grid" style={{ "--weeks": Math.ceil(cells.length / 7) } as React.CSSProperties} aria-hidden="true">
        {cells.map(d => (
          <i
            key={d}
            data-level={d > nowDay ? undefined : level(daily[d] ?? 0)}
            className={d > nowDay ? "future" : d === nowDay ? "today" : ""}
            title={d > nowDay ? undefined : `${d} · ${hours(daily[d] ?? 0)}`}
          />
        ))}
      </span>
    </span>
  );
}

export function AcademyDirectory({ onOpen, onLibrary }: {
  onOpen: (id: string, name: string) => void; onLibrary?: () => void;
}) {
  const { entities } = useEntities("domain", "activity", "document");
  const { entities: sessions } = useEntities("session");
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  useBackDismiss(adding, () => setAdding(false));
  const [name, setName] = useState("");
  const [filter, setFilter] = useState<DirectoryFilter | null>(null);
  const now = useClock(sessions, false);
  const nowDay = today();
  const currentMonth = nowDay.slice(0, 7);
  const heatCells = useMemo(() => buildPomodoroHeatGrid(nowDay, 24), [nowDay]);

  const domains = useMemo(() => entities.filter(e => e.type === "domain")
    .sort((a, b) => num(a, "order") - num(b, "order")), [entities]);

  const cards = useMemo(() => {
    const sessionGroups = new Map<string, Row[]>();
    for (const row of sessions) {
      const id = str(row, "domainId");
      if (!sessionGroups.has(id)) sessionGroups.set(id, []);
      sessionGroups.get(id)!.push(row);
    }
    const activityGroups = new Map<string, Row[]>();
    const noteCounts = new Map<string, number>();
    for (const row of entities) {
      if (row.type === "activity" && !row.data.archived) {
        const id = str(row, "domainId");
        if (!activityGroups.has(id)) activityGroups.set(id, []);
        activityGroups.get(id)!.push(row);
      } else if (row.type === "document" && row.data.kind === "note") {
        const id = str(row, "domainId");
        if (id) noteCounts.set(id, (noteCounts.get(id) ?? 0) + 1);
      }
    }
    return domains.map(domain => {
      const domainSessions = sessionGroups.get(domain.id) ?? [];
      const summary = timeSummary(domainSessions, now);
      const monthSec = monthSeconds(summary.daily, currentMonth);
      const live = domainSessions.some(s => s.data.status === "running");
      return {
        domain,
        title: str(domain, "name"),
        goal: str(domain, "goal"),
        focused: Boolean(domain.data.focused),
        live,
        branches: activityGroups.get(domain.id) ?? [],
        noteCount: noteCounts.get(domain.id) ?? 0,
        summary,
        monthSec,
      };
    });
  }, [domains, entities, sessions, now, currentMonth]);

  const totals = useMemo(() => {
    const domainIds = new Set(domains.map(d => d.id));
    const directorySummary = timeSummary(
      sessions.filter(s => domainIds.has(str(s, "domainId"))),
      now,
    );
    let notesTotal = 0;
    let focusedCount = 0;
    let activeMonthCount = 0;
    for (const c of cards) {
      notesTotal += c.noteCount;
      if (c.focused) focusedCount++;
      if (c.monthSec > 0) activeMonthCount++;
    }
    return {
      monthTotal: monthSeconds(directorySummary.daily, currentMonth),
      allTotal: directorySummary.totalSeconds,
      notesTotal,
      focusedCount,
      activeMonthCount,
    };
  }, [cards, domains, sessions, now, currentMonth]);

  const effectiveFilter: DirectoryFilter =
    filter === "focused" && totals.focusedCount === 0
      ? "all"
      : (filter ?? (totals.focusedCount > 0 ? "focused" : "all"));

  const visibleCards = useMemo(() => {
    if (effectiveFilter === "focused") return cards.filter(c => c.focused);
    if (effectiveFilter === "active") return cards.filter(c => c.monthSec > 0);
    return cards;
  }, [cards, effectiveFilter]);

  async function createDomain(title: string) {
    if (creating || !title) return;
    setCreating(true);
    try {
      const current = await loadEntities("domain");
      const existing = current.find(d => str(d, "name").trim() === title);
      onOpen(existing?.id ?? await put("domain", { name: title, focused: false, order: current.length }), title);
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="academy-directory">
      {domains.length > 0 && (
        <Stats
          items={[
            ["研究中心", `${domains.length} 个`],
            ["本月总推进", hours(totals.monthTotal)],
            ["累计投入", hours(totals.allTotal)],
            ["沉淀笔记", `${totals.notesTotal} 篇`],
          ]}
        />
      )}

      <div className="ac-tools">
        <div className="ac-tools-left">
          <h2>研究中心 <small>{visibleCards.length}</small></h2>
          {(totals.focusedCount > 0 || domains.length >= 4 || effectiveFilter !== "all") && (
            <div className="segmented ac-filter" role="group" aria-label="筛选研究中心">
              {totals.focusedCount > 0 && (
                <button type="button" className={effectiveFilter === "focused" ? "active" : ""} onClick={() => setFilter("focused")}>
                  重点 {totals.focusedCount}
                </button>
              )}
              <button type="button" className={effectiveFilter === "active" ? "active" : ""} onClick={() => setFilter("active")}>
                本月活跃 {totals.activeMonthCount}
              </button>
              <button type="button" className={effectiveFilter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
                全部
              </button>
            </div>
          )}
        </div>
        <div className="ac-tools-right">
          {onLibrary && <button className="ghost" onClick={onLibrary}>全部笔记</button>}
          {domains.length > 0 && !adding && (
            <button onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} />新建中心
            </button>
          )}
        </div>
      </div>

      {(adding || !domains.length) && (
        <form className="ac-create" onSubmit={e => {
          e.preventDefault(); perform(createDomain(name.trim()));
        }}>
          <input aria-label="领域名称" placeholder="输入新的研究领域，例如 数学、哲学…" value={name} maxLength={100} autoFocus={adding}
            onKeyDown={e => { if (e.key === "Escape") setAdding(false); }} onChange={e => setName(e.target.value)} />
          <button className="primary" disabled={creating || !name.trim()}>创建中心</button>
          {domains.length ? <button type="button" onClick={() => setAdding(false)}>取消</button> :
            <button type="button" disabled={creating} onClick={() => perform(createDomain("计算机"))}>创建计算机领域</button>}
          <small>与个人推进台共用领域体系</small>
        </form>
      )}

      <div className="academy-grid">
        {visibleCards.map(({ domain, title, goal, focused, live, branches, noteCount, summary, monthSec }) => (
          <button key={domain.id} className="ac-card" onClick={() => onOpen(domain.id, title)}>
            <span className="ac-card-head">
              <span className="ac-mark">{mark(title, 18)}</span>
              <span className="ac-card-title">
                <span className="ac-card-name">
                  <strong>{title}</strong>
                  {live && <i className="ac-live-dot" title="正在推进" />}
                  {!live && focused && <i className="focus-dot" title="重点领域" />}
                </span>
                <span className="ac-card-sub">
                  {goal || (branches.length ? `${branches.length} 条科技树分支` : "独立研究工作区")}
                </span>
              </span>
              <Icon name="arrow" size={14} />
            </span>

            <span className="ac-branches" aria-label="研究分支">
              {branches.length > 0 ? (
                <>
                  {(branches.length > 3 ? branches.slice(0, 2) : branches).map(b => (
                    <span className="ac-branch-chip" key={b.id}>{str(b, "name")}</span>
                  ))}
                  {branches.length > 3 && <span className="ac-branch-chip more">+{branches.length - 2}</span>}
                </>
              ) : (
                <span className="ac-branch-empty">暂未细分研究分支</span>
              )}
            </span>

            <MiniHeat daily={summary.daily} cells={heatCells} nowDay={nowDay} monthSec={monthSec} />

            <span className="ac-card-foot">
              <span>累计 <b className="mono">{hours(summary.totalSeconds)}</b></span>
              <span>{noteCount} 篇笔记{branches.length > 0 ? ` · ${branches.length} 分支` : ""}</span>
            </span>
          </button>
        ))}
      </div>

      {domains.length > 0 && !visibleCards.length && (
        <Empty text="当前筛选条件下暂无研究中心" />
      )}
    </section>
  );
}

const common = [
  { key: "overview", label: "概览", icon: "today-grid" },
  { key: "notes", label: "资料笔记", icon: "notes" },
  { key: "time", label: "时间统计", icon: "metrics" },
];

export function AcademyWorkspace({ domainId, children, onBack, onPractice, reading = false }: {
  domainId: string;
  children: (initialNote?: string) => React.ReactNode;
  onBack?: () => void;
  onPractice: () => void;
  reading?: boolean;
}) {
  const [section, setSection] = useState("overview");
  const [note, setNote] = useState<string>();
  const [timeActivityId, setTimeActivityId] = useState("");
  const { entities } = useEntities("domain", "session", "activity", "document", "progress");
  const domain = entities.find(d => d.type === "domain" && d.id === domainId);
  const scoped = useMemo(() => {
    const of = (type: Row["type"]) => entities.filter(e => e.type === type && e.data.domainId === domainId);
    const latest = (a: Row, b: Row) => str(b, "day").localeCompare(str(a, "day")) || b.updatedAt.localeCompare(a.updatedAt);
    return {
      sessions: of("session"),
      activities: of("activity"),
      notes: of("document").filter(e => e.data.kind === "note").sort(latest),
      progress: of("progress").sort(latest),
    };
  }, [entities, domainId]);
  const now = useClock(scoped.sessions);
  const todaySeconds = useMemo(
    () => timeSummary(scoped.sessions, now).daily[today()] ?? 0,
    [scoped.sessions, now],
  );
  const isRunning = scoped.sessions.some(s => s.data.status === "running");

  if (!domain) return (
    <>
      {onBack && <button onClick={onBack}>返回中科院</button>}
      <Empty text="此领域已不可用" />
    </>
  );

  const modules = centerModules.get(domainId) ?? [];
  const Custom = modules.find(m => m.key === section)?.render;
  const open = (key: string, id?: string, branchId?: string) => {
    setNote(id);
    if (branchId !== undefined) setTimeActivityId(branchId);
    setSection(key);
  };
  const domainName = str(domain, "name");
  const goal = str(domain, "goal");

  return (
    <>
      <div className="academy-bar" hidden={reading}>
        <div className="ac-head">
          {onBack && (
            <div className="ac-head-identity">
              <button className="ghost ac-back" aria-label="返回中科院" onClick={onBack}>
                <Icon name="chevron-left" size={14} /> 中科院
              </button>
              <span className="ac-divider">/</span>
              <span className="ac-mark sm">{mark(domainName, 16)}</span>
              <h1>{domainName}</h1>
              {Boolean(domain.data.focused) && <span className="ac-focus-tag">重点</span>}
            </div>
          )}
          <div className="ac-head-actions">
            {onBack && (
              <span className={"ac-head-today" + (isRunning ? " live" : "")}>
                {isRunning && <i className="ac-live-dot" />}
                今日 <b className="mono">{hours(todaySeconds)}</b>
              </span>
            )}
            <button className="ghost ac-practice-btn" onClick={onPractice}>个人推进台 ↗</button>
          </div>
        </div>
        {onBack && goal && <p className="ac-goal selectable-text">{goal}</p>}
        <nav aria-label="领域栏目">
          {common.map(({ key, label, icon }) => (
            <button
              key={key}
              aria-pressed={section === key}
              onClick={() => { if (key !== section) open(key); }}
            >
              <Icon name={icon} size={15} />
              <span>{label}</span>
              {key === "notes" && scoped.notes.length > 0 && (
                <em className="ac-tab-count mono">{scoped.notes.length}</em>
              )}
            </button>
          ))}
          {modules.length > 0 && <span className="ac-nav-sep" aria-hidden="true" />}
          {modules.map(({ key, label, icon }) => (
            <button
              key={key}
              aria-pressed={section === key}
              onClick={() => { if (key !== section) open(key); }}
            >
              <Icon name={icon} size={15} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </div>
      {section === "overview" && <Overview {...scoped} domain={domain} open={open} />}
      {section === "notes" && children(note)}
      {section === "time" && (
        <AcademyTime
          {...scoped}
          domain={domain}
          activityId={timeActivityId}
          setActivityId={setTimeActivityId}
        />
      )}
      {Custom && <Custom domain={domain} {...scoped} />}
    </>
  );
}

export function AcademyToday({ domainId }: { domainId: string }) {
  const { entities } = useEntities("session");
  const sessions = entities.filter(e => e.data.domainId === domainId);
  const now = useClock(sessions);
  const { daily } = timeSummary(sessions, now);
  return <span className="academy-today">今日推进 <b className="mono">{duration(daily[today()] ?? 0)}</b></span>;
}

function Overview({ domain, sessions, progress, activities, notes, open }: Center & {
  open: (key: string, id?: string, branchId?: string) => void;
}) {
  const now = useClock(sessions);
  const { daily, totalSeconds } = useMemo(() => timeSummary(sessions, now), [sessions, now]);
  const nowDay = today();
  const days = useMemo(() => recentDays(28), [nowDay]);
  const month = nowDay.slice(0, 7);
  const monthSec = monthSeconds(daily, month);
  const streak = activeStreak(daily, nowDay);
  const activeDays28 = days.filter(d => (daily[d] ?? 0) > 0).length;
  const total28 = days.reduce((n, d) => n + (daily[d] ?? 0), 0);
  const avgActiveSec = activeDays28 > 0 ? Math.round(total28 / activeDays28) : 0;

  const branchStats = useMemo(() => {
    const active = activities.filter(a => !a.data.archived);
    const items = active.map(a => {
      const s = sessions.filter(row => row.data.activityId === a.id);
      const sum = timeSummary(s, now);
      return {
        row: a,
        name: str(a, "name"),
        total: sum.totalSeconds,
        month: monthSeconds(sum.daily, month),
      };
    }).sort((a, b) => b.total - a.total || b.month - a.month);
    const peak = Math.max(1, ...items.map(i => i.total));
    return { items, peak };
  }, [activities, sessions, now, month]);

  const activityNames = useMemo(
    () => new Map(activities.map(a => [a.id, str(a, "name")])),
    [activities],
  );

  return (
    <div className="ac-overview">
      <Stats
        items={[
          ["今日推进", hours(daily[nowDay] ?? 0)],
          ["本月推进", hours(monthSec)],
          ["累计投入", hours(totalSeconds)],
          ["连续推进", `${streak} 天`],
        ]}
      />
      <div className="ac-layout">
        <div className="ac-stack">
          <Panel
            title="近期节奏"
            aside={
              <button className="ghost" onClick={() => open("time")}>
                完整统计 <Icon name="arrow" size={13} />
              </button>
            }
          >
            {str(domain, "goal") && (
              <p className="ac-copy ac-mobile-goal selectable-text">{str(domain, "goal")}</p>
            )}
            <BarChart
              label="近 28 天每日推进"
              unit=" 分钟"
              points={days.map(d => ({
                x: d,
                y: daily[d] ? Math.round(daily[d] / 60) : null,
                done: true,
              }))}
            />
            <div className="ac-chart-foot">
              <span>近 4 周有推进 <b>{activeDays28}</b> / 28 天</span>
              <span>活跃日均 <b className="mono">{hours(avgActiveSec)}</b></span>
            </div>
          </Panel>

          {branchStats.items.length > 0 && (
            <Panel
              title="科技树分支"
              aside={<small>{branchStats.items.length} 个方向 · 点选看统计</small>}
            >
              <div className="ac-branch-list">
                {branchStats.items.map(item => (
                  <button
                    key={item.row.id}
                    className="ac-branch-row"
                    onClick={() => open("time", undefined, item.row.id)}
                  >
                    <span className="ac-branch-info">
                      <strong>{item.name}</strong>
                      <small>{item.month > 0 ? `本月 ${hours(item.month)}` : "本月未推进"}</small>
                    </span>
                    <span className="ac-share-track">
                      <i style={{ width: `${item.total > 0 ? Math.max(4, (item.total / branchStats.peak) * 100) : 0}%` }} />
                    </span>
                    <b className="mono">{hours(item.total)}</b>
                    <Icon name="chevron-right" size={12} />
                  </button>
                ))}
              </div>
            </Panel>
          )}
        </div>

        <div className="ac-stack">
          <Panel
            title="最近笔记"
            aside={
              <button className="ghost" onClick={() => open("notes")}>
                全部 {notes.length} 篇 <Icon name="arrow" size={13} />
              </button>
            }
          >
            {notes.slice(0, 6).map(row => (
              <button className="ac-row" key={row.id} onClick={() => open("notes", row.id)}>
                <Icon name="notes" size={14} />
                <span>{str(row, "title") || str(row, "day")}</span>
                <time>{str(row, "day").slice(5)}</time>
              </button>
            ))}
            {!notes.length && (
              <button className="ac-row ac-row-empty" onClick={() => open("notes")}>
                <Icon name="plus" size={14} />
                <span>开始记录此领域的笔记或复盘</span>
              </button>
            )}
          </Panel>

          <Panel title="最近进展" aside={<small>同步自推进台</small>}>
            {progress.slice(0, 6).map(p => {
              const branchName = p.data.activityId ? activityNames.get(str(p, "activityId")) : "";
              return (
                <div className="ac-progress" key={p.id}>
                  <time>{str(p, "day").slice(5)}</time>
                  <div className="ac-progress-body">
                    <p className="ac-copy selectable-text">{str(p, "body")}</p>
                    {branchName && <small className="ac-progress-tag">{branchName}</small>}
                  </div>
                </div>
              );
            })}
            {!progress.length && <Empty text="在推进台写下进展后，会同步到这里" />}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function AcademyTime({ domain, sessions, activities, activityId, setActivityId }: Center & {
  activityId: string;
  setActivityId: (id: string) => void;
}) {
  const [selectedMonth, setMonth] = useState("");
  const [pomodoro, setPomodoro] = useState(false);
  const selected = activityId ? activities.find(a => a.id === activityId) : undefined;
  const scoped = useMemo(() => selected ? sessions.filter(s => s.data.activityId === selected.id) : sessions,
    [sessions, selected]);
  const now = useClock(scoped);
  const { daily, totalSeconds } = useMemo(() => timeSummary(scoped, now), [scoped, now]);
  const month = selectedMonth || monthNow();
  const days = Object.keys(daily).filter(d => d.startsWith(month) && daily[d] > 0).sort().reverse();
  const peak = Math.max(1, ...days.map(d => daily[d]));
  const title = str(selected || domain, "name");

  const branchBreakdown = useMemo(() => {
    if (!activities.length) return [];
    const items = activities
      .filter(a => !a.data.archived || a.id === activityId)
      .map(a => {
        const s = sessions.filter(row => row.data.activityId === a.id);
        const sum = timeSummary(s, now);
        return {
          id: a.id,
          name: str(a, "name"),
          monthSec: monthSeconds(sum.daily, month),
          totalSec: sum.totalSeconds,
        };
      })
      .sort((a, b) => b.monthSec - a.monthSec || b.totalSec - a.totalSec);
    const maxMonth = Math.max(1, ...items.map(i => i.monthSec));
    return items.map(i => ({ ...i, ratio: i.monthSec > 0 ? Math.max(4, (i.monthSec / maxMonth) * 100) : 0 }));
  }, [activities, activityId, sessions, now, month]);

  return (
    <div className="academy-time">
      <div className="ac-tools">
        <div className="segmented">
          <button className={!pomodoro ? "active" : ""} onClick={() => setPomodoro(false)}>推进时长</button>
          <button className={pomodoro ? "active" : ""} onClick={() => setPomodoro(true)}>番茄钟</button>
        </div>
        <div className="ac-tools-right">
          {activities.length > 0 && (
            <label className="ac-scope-select">
              <span className="ac-scope-label">
                {selected ? str(selected, "name") : "整个领域"}
              </span>
              <Icon name="chevron-down" size={12} />
              <select aria-label="统计范围" value={activityId} onChange={e => setActivityId(e.target.value)}>
                <option value="">整个领域</option>
                {activities.map(a => (
                  <option key={a.id} value={a.id}>
                    {str(a, "name")}{a.data.archived ? " · 已归档" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Month value={month} onChange={setMonth} />
        </div>
      </div>

      <div className="ac-layout">
        {pomodoro ? (
          <PomodoroStats domain={domain} activityId={selected ? selected.id : undefined} month={month} title={title} />
        ) : (
          <>
            <Panel
              title={title + " · 时间积累"}
              aside={<small className="academy-totals mono">累计推进 {duration(totalSeconds)}</small>}
            >
              <Rhythm key={`${month}-${selected?.id ?? "all"}`} name={title} daily={daily} month={month} />
            </Panel>
            <div className="ac-stack">
              {branchBreakdown.length > 0 && (
                <Panel
                  title={month === monthNow() ? "本月分支分布" : `${month} 分支分布`}
                  aside={selected ? (
                    <button className="ghost" onClick={() => setActivityId("")}>查看全部</button>
                  ) : (
                    <small>点选筛选分支</small>
                  )}
                >
                  <div className="ac-branch-list compact">
                    {branchBreakdown.map(b => {
                      const active = activityId === b.id;
                      return (
                        <button
                          key={b.id}
                          className={"ac-branch-row" + (active ? " selected" : "")}
                          onClick={() => setActivityId(active ? "" : b.id)}
                        >
                          <span className="ac-branch-info">
                            <strong>{b.name}</strong>
                          </span>
                          <span className="ac-share-track">
                            <i style={{ width: `${b.ratio}%` }} />
                          </span>
                          <b className="mono">{hours(b.monthSec)}</b>
                        </button>
                      );
                    })}
                  </div>
                </Panel>
              )}
              <Panel title="每日明细" aside={<small>{days.length} 天有推进</small>}>
                {!days.length && <Empty text="这个月还没有推进记录" />}
                {days.map(d => (
                  <DayDetails key={d} day={d} sessions={scoped} now={now} title={title} seconds={daily[d]} peak={peak} />
                ))}
                {!!days.length && <small className="ac-day-hint">展开日期查看各段时长，按日合计已扣除重叠。</small>}
              </Panel>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function DayDetails({ day, sessions, now, title, seconds, peak }: {
  day: string; sessions: Row[]; now: number; title: string; seconds: number; peak: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="ac-day" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="academy-day mono">
        <time dateTime={day}>{day.slice(5)}</time>
        <span><i style={{ width: (seconds / peak) * 100 + "%" }} /></span>
        <b>{duration(seconds)}</b>
        <Icon name="chevron-right" size={12} />
      </summary>
      {open && sessions.map(s => {
        const elapsed = timeSummary([s], now).daily[day];
        return elapsed > 0 && (
          <div className="ac-row" key={s.id}>
            <span>{str(s, "title") || (s.data.manual ? "手动补记" : title)}</span>
            <b>{duration(elapsed)}</b>
          </div>
        );
      })}
    </details>
  );
}

function PomodoroStats({ domain, activityId, month, title }: {
  domain: Row; activityId?: string; month: string; title: string;
}) {
  const { entities } = useEntities("session");
  const all = usePomodoroSummary(entities, entities.find(s => s.data.status === "running"));
  const summary = projectPomodoroScope(all, { domainId: domain.id, activityId });
  const records = summary.records.filter(r => r.day.startsWith(month));
  const domainNames = new Map([[domain.id, str(domain, "name")]]);
  return (
    <>
      <Panel title={title + " · 番茄钟"}>
        <PomodoroRhythm
          summary={summary}
          month={month}
          embedded
          showStreaks={false}
          showHistory={false}
          domainNames={domainNames}
        />
      </Panel>
      <Panel title="番茄钟记录" aside={<small>{month} · {records.length} 个</small>}>
        {records.length ? (
          <PomodoroRecordsList
            key={month}
            records={records}
            domainNames={domainNames}
            showStreaks={false}
            showHeading={false}
          />
        ) : (
          <Empty text="这个月还没有完成的番茄钟" />
        )}
      </Panel>
    </>
  );
}
