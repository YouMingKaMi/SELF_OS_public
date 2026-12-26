import { useMemo, useState, type FormEvent } from "react";
import { projectSprint, projectSprints } from "../../../../modules/sprint/index.ts";
import { useEntities, put, putKey, saveEdit, type AnyEntity } from "../data/entities.ts";
import { useReleaseChannel } from "./workspace-config.ts";
import { Empty, Heading, Panel, perform, today } from "../ui/shared.tsx";
import "./sprint.css";

function text(row: AnyEntity | undefined, key: string, fallback = "") {
  return typeof row?.data[key] === "string" ? String(row.data[key]) : fallback;
}
function number(row: AnyEntity | undefined, key: string, fallback = 0) {
  return typeof row?.data[key] === "number" ? Number(row.data[key]) : fallback;
}
function addDays(day: string, amount: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
function pct(value: number) { return `${Math.round(value * 100)}%`; }

function NewSprint({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startDay, setStartDay] = useState(today());
  const [endDay, setEndDay] = useState(addDays(today(), 41));
  const [saving, setSaving] = useState(false);
  async function create(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim(), cleanGoal = goal.trim();
    if (!cleanName || !cleanGoal || saving) return;
    setSaving(true);
    try {
      const sprintId = await put("sprint", {
        name: cleanName, goal: cleanGoal, startDay, endDay,
        status: "active", domains: [],
      });
      const lineId = await put("sprintLine", {
        sprintId, kind: "main", title: "主线", total: 1, weight: 70, order: 0,
      });
      const stageId = await put("sprintStage", { lineId, title: "第一阶段", order: 0 });
      await put("sprintNode", { stageId, title: "第一个节点", planDay: 0, order: 0 });
      onCreated();
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="sprint-create" onSubmit={(event) => void create(event)}>
      <label>名称<input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：冬季 · 机器学习与英文输入" maxLength={160} /></label>
      <label>阶段目标<textarea value={goal} onChange={(event) => setGoal(event.target.value)} placeholder="6 周后要具体完成什么？" maxLength={4000} /></label>
      <label>发车日<input type="date" value={startDay} onChange={(event) => { const next = event.target.value; setStartDay(next); if (endDay < addDays(next, 20) || endDay > addDays(next, 41)) setEndDay(addDays(next, 41)); }} /></label>
      <label>截止日<input type="date" value={endDay} min={addDays(startDay, 20)} max={addDays(startDay, 41)} onChange={(event) => setEndDay(event.target.value)} /></label>
      <button className="primary" type="submit" disabled={saving || !name.trim() || !goal.trim() || endDay < addDays(startDay, 20) || endDay > addDays(startDay, 41)}>{saving ? "保存中…" : "创建 Sprint"}</button>
      <small>周期必须是 3–6 周。创建后可以继续补充主线节点和每日定量副线。</small>
    </form>
  );
}

function SprintQuickAdd({ sprint, main, sides, domains }: { sprint: any; main: any; sides: any[]; domains: AnyEntity[] }) {
  const [nodeTitle, setNodeTitle] = useState("");
  const [nodeDay, setNodeDay] = useState("1");
  const [sideTitle, setSideTitle] = useState("");
  const [sideUnit, setSideUnit] = useState("页");
  const [sideTotal, setSideTotal] = useState("42");
  const [sideDaily, setSideDaily] = useState("1");
  const [sideDomain, setSideDomain] = useState("");
  const [saving, setSaving] = useState(false);
  const stage = main?.stages[main.stages.length - 1];
  async function addNode(event: FormEvent) {
    event.preventDefault();
    if (!stage || !nodeTitle.trim() || saving) return;
    setSaving(true);
    try {
      await put("sprintNode", { stageId: stage.id, title: nodeTitle.trim(), planDay: Math.max(0, Number(nodeDay) - 1), order: main.stages.flatMap((item: any) => item.nodes).length });
      setNodeTitle("");
    } finally { setSaving(false); }
  }
  async function addSide(event: FormEvent) {
    event.preventDefault();
    const total = Number(sideTotal), daily = Number(sideDaily);
    if (!sideTitle.trim() || !Number.isFinite(total) || total <= 0 || !Number.isFinite(daily) || daily <= 0 || saving) return;
    setSaving(true);
    try {
      await put("sprintLine", { sprintId: sprint.id, kind: "quantity", title: sideTitle.trim(), short: sideTitle.trim(), domainId: sideDomain || undefined, unit: sideUnit.trim() || "次", total, daily, weight: 10, order: sides.length + 1 });
      setSideTitle("");
    } finally { setSaving(false); }
  }
  return <Panel title="调整线路" aside="把目标拆成可到站的小段">
    <div className="sprint-edit-grid">
      <form onSubmit={(event) => void addNode(event)}>
        <b>主线节点</b>
        <input value={nodeTitle} onChange={(event) => setNodeTitle(event.target.value)} placeholder="例如：读完第 1 章" maxLength={300} />
        <label>计划第 <input type="number" min="1" max={sprint.totalDays} value={nodeDay} onChange={(event) => setNodeDay(event.target.value)} /> 天</label>
        <button type="submit" disabled={saving || !stage || !nodeTitle.trim()}>加入主线</button>
      </form>
      <form onSubmit={(event) => void addSide(event)}>
        <b>每日定量副线</b>
        <input value={sideTitle} onChange={(event) => setSideTitle(event.target.value)} placeholder="例如：英文网课" maxLength={200} />
        <div className="sprint-edit-fields"><input value={sideUnit} onChange={(event) => setSideUnit(event.target.value)} placeholder="单位" maxLength={40} /><input type="number" min="1" value={sideDaily} onChange={(event) => setSideDaily(event.target.value)} placeholder="每日" /><input type="number" min="1" value={sideTotal} onChange={(event) => setSideTotal(event.target.value)} placeholder="总量" /></div>
        <select value={sideDomain} onChange={(event) => setSideDomain(event.target.value)}><option value="">不绑定领域</option>{domains.map((domain) => <option key={domain.id} value={domain.id}>{text(domain, "name", domain.id)}</option>)}</select>
        <button type="submit" disabled={saving || !sideTitle.trim()}>加入副线</button>
      </form>
    </div>
  </Panel>;
}

export function Sprint() {
  const { isBeta } = useReleaseChannel();
  const { entities } = useEntities("sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry", "domain");
  const [creating, setCreating] = useState(false);
  const day = today();
  const sprintViews = useMemo(() => projectSprints(entities, day), [entities, day]);
  const active = sprintViews.active[0];
  const projection = active ? projectSprint(entities, active.sprint.id, day) : null;
  const lines = (projection?.lines ?? []) as any[];
  const stats = (projection?.overall ?? {}) as any;
  const main = lines.find((line) => line.kind === "main");
  const sides = lines.filter((line) => line.kind === "quantity");

  if (!isBeta) return null;
  if (!projection) {
    return (
      <div className="sprint-page">
        <Heading eyebrow="SPRINT" title="阶段目标集"><span>测试版</span></Heading>
        <Panel title="还没有运行中的 Sprint">
          {creating ? <NewSprint onCreated={() => setCreating(false)} /> : <><Empty text="把 3–6 周的目标拆成一条主线和几条可以每天记录的副线。" /><button className="primary" onClick={() => setCreating(true)}>创建 Sprint</button></>}
        </Panel>
      </div>
    );
  }

  const sprint = projection.sprint as any;
  const toggleNode = (node: any) => {
    const raw = entities.find((entity) => entity.type === "sprintNode" && entity.id === node.id);
    if (!raw) return;
    const done = node.completed;
    void perform(saveEdit("sprintNode", raw.id, raw.data, { ...raw.data, completedDay: done ? null : sprint.todayIdx }));
  };
  const changeQuantity = (line: any, delta: number) => {
    const current = line.entries.find((entry: any) => entry.day === day);
    const value = Math.max(0, Number(current?.amount ?? 0) + delta);
    void perform(putKey("sprintEntry", `${line.id}:${day}`, { lineId: line.id, day, amount: value }));
  };
  const allNodes = main?.stages.flatMap((stage: any) => stage.nodes) ?? [];
  return (
    <div className="sprint-page">
      <Heading eyebrow={`SPRINT · ${sprint.id.slice(0, 8)} · 第 ${sprint.dayNo} / ${sprint.totalDays} 天`} title={sprint.name}><span>测试版</span></Heading>
      <p className="sprint-goal">{sprint.goal}</p>
      <div className="sprint-board">
        <div><small>整体进度</small><strong>{pct(stats.pct)}</strong><span>应达 {pct(stats.expectedPct)}</span></div>
        <div><small>距终点</small><strong>{sprint.daysLeft} 天</strong><span>{sprint.endDay}</span></div>
        <div><small>今日区间</small><strong>{stats.todayDoneCount} / {stats.todayCount}</strong><span>完成段数</span></div>
      </div>
      <Panel title="线路图" aside="横轴是走了多远">
        <div className="sprint-map">
          {main && <div className="sprint-main-line">
            <div className="sprint-line-head"><b>主</b><strong>{main.title}</strong><span>{main.stats.done} / {main.stats.total} 站 · {pct(main.stats.pct)}</span></div>
            <div className="sprint-rail">
              {allNodes.map((node: any) => <button key={node.id} className={node.completed ? "done" : node.id === main.stats.currentNodeId ? "current" : ""} onClick={() => toggleNode(node)}><i /> <span>#{node.planDay + 1} {node.title}</span></button>)}
            </div>
          </div>}
          {sides.map((line) => <div className="sprint-side-line" key={line.id}>
            <div className="sprint-line-head"><b>副</b><strong>{line.short ?? line.title}</strong><span>{line.stats.done} / {line.total} {line.unit} · {pct(line.stats.pct)}</span></div>
            <div className="sprint-progress"><i style={{ width: `${Math.min(100, line.stats.pct * 100)}%` }} /></div>
            <small>今日 {line.stats.todayDone} / {line.daily} {line.unit}</small>
            <div className="sprint-stepper"><button onClick={() => changeQuantity(line, -1)} aria-label="减少">−</button><strong>{line.stats.todayDone}</strong><button onClick={() => changeQuantity(line, line.unit === "分钟" ? 5 : line.unit === "词" ? 10 : 1)} aria-label="增加">+</button></div>
          </div>)}
        </div>
      </Panel>
      <Panel title="今日区间" aside={`${day} · ${stats.todayDoneCount} / ${stats.todayCount}`}>
        <div className="sprint-today-list">
          {projection.todayTasks.map((task: any) => <div className={"sprint-today-row " + (task.pct >= 1 ? "done" : "")} key={task.lineId}>
            <span className="sprint-dot" /><div><strong>{task.title}</strong><small>{task.done} / {task.target} {task.unit}</small></div><em>{pct(task.pct)}</em>
          </div>)}
        </div>
      </Panel>
      <SprintQuickAdd sprint={sprint} main={main} sides={sides} domains={entities.filter((entity) => entity.type === "domain")} />
      {sprintViews.history.length > 0 && <Panel title="已通车线路" aside={`${sprintViews.history.length} 期`}>
        <div className="sprint-history-list">
          {sprintViews.history.map((item: any) => <div className="sprint-history-row" key={item.id}>
            <div><strong>{item.name}</strong><small>{item.startDay} → {item.endDay}{item.result ? ` · ${item.result}` : ""}</small></div>
            <b>{item.pct}%</b>
          </div>)}
        </div>
      </Panel>}
    </div>
  );
}

