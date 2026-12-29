import { sprintErrorMessage } from "./sprint-errors.ts";
import { isSprintClose, reviewAgain } from "../data/sprint-validation.ts";
import React, { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  adjustSprintAmount,
  completionIndex,
  projectSprint,
  projectSprints,
  validateSprintEdit,
  type SprintProjection,
} from "../../../../modules/sprint/index.ts";
import {
  enqueueTogether,
  loadEntities,
  put,
  remove,
  saveEdit,
  useEntities,
  usePending,
  useSyncStatus,
  type AnyEntity,
  type Entity,
} from "../data/entities.ts";
import {
  createSprint,
  finishSprint,
  setSprintAmount,
  sortSprintRows,
} from "../data/sprint.ts";
import { useReleaseChannel } from "./workspace-config.ts";
import { Empty, Heading, Panel, today } from "../ui/shared.tsx";
import "./sprint.css";

/* ─────────────────────────── Helpers & Error Map ─────────────────────────── */

type ProjectedLine = SprintProjection["lines"][number];
type ProjectedNode = ProjectedLine["stages"][number]["nodes"][number];
type HistorySummary = ReturnType<typeof projectSprints>["history"][number];

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function nextOrder(items: { order?: number }[]) {
  return Math.min(10000, items.reduce((next, item) => Math.max(next, (item.order ?? 0) + 1), 0));
}

function parseUtcDay(day: string): Date {
  return new Date(day + "T12:00:00Z");
}

function addDays(day: string, delta: number): string {
  const dt = parseUtcDay(day);
  if (!Number.isFinite(dt.getTime())) return "";
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

function md(day: string): string {
  return day.length >= 10 ? day.slice(5).replace("-", "/") : day;
}

function weekday(day: string): string {
  return "周" + (WEEKDAYS[parseUtcDay(day).getUTCDay()] ?? "");
}

function pctLabel(ratio: number): string {
  const percent = Math.round(ratio * 100);
  if (ratio > 0 && percent === 0) return "<1%";
  if (ratio < 1 && percent === 100) return ">99%";
  return String(percent) + "%";
}

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return "0";
  return Number.isInteger(v) && Math.abs(v) >= 1000 ? v.toLocaleString("zh-CN") : String(v);
}

function fmtDuration(seconds: number): string {
  const mins = Math.round(Math.max(0, seconds) / 60);
  if (mins <= 0) return "0m";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

function fmtPos(unit: string, v: number): string {
  if (unit === "页") return `p.${fmtNum(v)}`;
  if (unit === "分钟" && Number.isInteger(v)) return fmtDuration(v * 60);
  return `${fmtNum(v)} ${unit}`;
}

function smartStep(daily: number, unit: string): number {
  if (daily < 1) return daily <= 0.5 ? 0.1 : 0.5;
  if (unit === "分钟" && daily >= 15) return 5;
  if (daily >= 40) return 10;
  if (daily >= 10) return 5;
  return 1;
}

function lineBadgeText(line: { kind: string; short?: string; title: string }, index: number): string {
  if (line.kind === "main") return "主";
  const src = (line.short || line.title).trim();
  if (!src) return String(index + 1);
  const first = [...src][0];
  return first ? first.toUpperCase() : String(index + 1);
}

function paceInfo(delta: number, unit: string): { text: string; cls: string } {
  if (delta === 0) return { text: "按计划", cls: "" };
  const label = delta > 0 ? "领先" : "落后";
  return {
    text: `${label} ${fmtNum(Math.abs(delta))} ${unit}`,
    cls: delta > 0 ? "sp-ahead" : "sp-behind",
  };
}

function overallDeltaInfo(delta: number): { text: string; cls: string } {
  if (delta === 0) return { text: "按计划持平", cls: "" };
  const pts = Math.round(delta * 100);
  if (pts === 0) {
    return {
      text: delta > 0 ? "微幅领先" : "微幅落后",
      cls: delta > 0 ? "sp-ahead" : "sp-behind",
    };
  }
  return {
    text: pts > 0 ? `领先 +${pts} 百分点` : `落后 ${pts} 百分点`,
    cls: pts > 0 ? "sp-ahead" : "sp-behind",
  };
}

function nodeCompletedDate(
  startDay: string,
  node: { completedOn?: string; completedDay?: number | null },
): string | null {
  if (node.completedOn) return node.completedOn;
  if (node.completedDay != null) return addDays(startDay, node.completedDay);
  return null;
}

function sideMarks(line: ProjectedLine): Array<{ v: number; label: string; reached: boolean }> {
  if (line.milestones.length > 0) {
    return line.milestones
      .map((m) => ({ v: Number(m.value), label: m.label, reached: m.reached }))
      .filter((m) => Number.isFinite(m.v) && m.v > 0 && m.v < line.total);
  }
  if (line.total <= 0) return [];
  const out: Array<{ v: number; label: string; reached: boolean }> = [];
  for (const frac of [0.25, 0.5, 0.75]) {
    const v = Math.round(line.total * frac * 10) / 10;
    if (v > 0 && v < line.total) {
      out.push({
        v,
        label: line.unit === "分钟" && v >= 60 ? `${Math.round((v / 60) * 10) / 10}h` : fmtNum(v),
        reached: line.stats.done >= v,
      });
    }
  }
  return out;
}

function useLiveSprintClock(hasRunningSession: boolean): { day: string; nowMs: number } {
  const [day, setDay] = useState(today);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let midnightTimer: number;
    function refresh() {
      window.clearTimeout(midnightTimer);
      const nextDay = today();
      setDay(nextDay);
      setNowMs(Date.now());
      const nextMidnight = Date.parse(nextDay + "T00:00:00+08:00") + 86_400_000;
      midnightTimer = window.setTimeout(refresh, Math.max(1000, nextMidnight - Date.now()));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(midnightTimer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  useEffect(() => {
    if (!hasRunningSession) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [hasRunningSession]);

  return { day, nowMs };
}

function usePortalModal(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
}

/* ─────────────────────────── Main Feature Component ─────────────────────────── */

export function Sprint() {
  const { isBeta } = useReleaseChannel();
  const { entities } = useEntities(
    "sprint",
    "sprintLine",
    "sprintStage",
    "sprintNode",
    "sprintEntry",
    "domain",
    "session",
  );
  const syncStatus = useSyncStatus(true);
  const pendingOps = usePending();

  const domains = useMemo(
    () =>
      (entities.filter((e) => e.type === "domain" && !e.deleted) as Entity<"domain">[]).sort(
        (a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.id.localeCompare(b.id),
      ),
    [entities],
  );
  const domainMap = useMemo(
    () => new Map(domains.map((d) => [d.id, d.data.name])),
    [domains],
  );

  const hasRunningSession = useMemo(
    () =>
      entities.some(
        (e) => e.type === "session" && !e.deleted && e.data.status === "running",
      ),
    [entities],
  );
  const { day, nowMs } = useLiveSprintClock(hasRunningSession);

  const sprintViews = useMemo(
    () => projectSprints(entities, day, nowMs),
    [entities, day, nowMs],
  );

  const [selectedActiveId, setSelectedActiveId] = useState<string>("");
  const projection = useMemo(() => {
    if (!sprintViews.active.length) return undefined;
    return (
      sprintViews.active.find((v) => v.sprint.id === selectedActiveId) ??
      sprintViews.active[0]
    );
  }, [sprintViews.active, selectedActiveId]);

  const activeRawRow = useMemo(
    () =>
      projection
        ? entities.find((e) => e.type === "sprint" && e.id === projection.sprint.id)
        : undefined,
    [entities, projection],
  );

  const [pickedNodeId, setPickedNodeId] = useState<string | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(() => new Set());
  const [expandedMobileNodes, setExpandedMobileNodes] = useState<Set<string>>(() => new Set());
  const [curveFilter, setCurveFilter] = useState<string>("overall");
  const [actionError, setActionError] = useState<string>("");
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());

  // Modals / Drawers
  const [createOpen, setCreateOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"meta" | "main" | "sides" | null>(null);
  const [editorFocusStageId, setEditorFocusStageId] = useState<string | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [historyDetailId, setHistoryDetailId] = useState<string | null>(null);
  const [entryModalLineId, setEntryModalLineId] = useState<string | null>(null);

  // Per-line serialized promise queue so rapid +/- clicks never race or lose updates
  const lineQueueRef = useRef<Map<string, Promise<void>>>(new Map());

  if (!isBeta) return null;

  const isOfflineLike =
    syncStatus.state === "offline" ||
    syncStatus.state === "unreachable" ||
    syncStatus.state === "unauthorized";

  function setBusy(key: string, on: boolean) {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function toggleNode(node: ProjectedNode) {
    if (!projection || !projection.sprint.inPeriod) return;
    const key = "node:" + node.id;
    if (busyKeys.has(key)) return;
    setActionError("");
    setBusy(key, true);
    try {
      const latestNodes = await loadEntities("sprintNode");
      const raw = latestNodes.find((e) => e.id === node.id && !e.deleted);
      if (!raw) throw Error("未找到该节点记录，请刷新后重试。");
      const index=completionIndex(projection.sprint.startDay,raw.data as Entity<"sprintNode">["data"]);
      const currentlyDone=index!=null && index<=projection.sprint.todayIdx;
      if(currentlyDone!==node.completed || (currentlyDone && index!==node.completedDay)) throw Error("完成状态已更新，请核对后再操作。");
      await saveEdit("sprintNode", raw.id, raw.data, {
        ...raw.data,
        completedOn: currentlyDone ? null : day,
        completedDay: currentlyDone ? null : projection.sprint.todayIdx,
      });
    } catch (err) {
      setActionError(sprintErrorMessage(err));
    } finally {
      setBusy(key, false);
    }
  }

  function enqueueSideDelta(lineId: string, delta: number) {
    if (!projection || !projection.sprint.inPeriod) return;
    const prev = lineQueueRef.current.get(lineId) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(async () => {
        setActionError("");
        setBusy("line:" + lineId, true);
        try {
          const entries = await loadEntities("sprintEntry");
          const current = entries.find(
            (e) => !e.deleted && e.data.lineId === lineId && e.data.day === day,
          );
          const currentVal = typeof current?.data.amount === "number" ? current.data.amount : 0;
          const nextVal = adjustSprintAmount(currentVal,delta);
          await setSprintAmount(projection, lineId, nextVal, day, undefined, current ? {
            id:current.id,amount:currentVal,note:current.data.note as string|undefined,
          } : null);
        } catch (err) {
          setActionError(sprintErrorMessage(err));
        } finally {
          setBusy("line:" + lineId, false);
        }
      });
    lineQueueRef.current.set(lineId, run);
  }

  function enqueueSideFill(lineId: string, target: number) {
    if (!projection || !projection.sprint.inPeriod) return;
    const prev = lineQueueRef.current.get(lineId) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(async () => {
        setActionError("");
        setBusy("line:" + lineId, true);
        try {
          const entries = await loadEntities("sprintEntry");
          const current = entries.find(
            (e) => !e.deleted && e.data.lineId === lineId && e.data.day === day,
          );
          const currentVal = typeof current?.data.amount === "number" ? current.data.amount : 0;
          // Preserve excess: max(done, target)
          const nextVal = Math.max(currentVal, target);
          await setSprintAmount(projection, lineId, nextVal, day, undefined, current ? {
            id:current.id,amount:currentVal,note:current.data.note as string|undefined,
          } : null);
        } catch (err) {
          setActionError(sprintErrorMessage(err));
        } finally {
          setBusy("line:" + lineId, false);
        }
      });
    lineQueueRef.current.set(lineId, run);
  }

  function toggleExpandTask(key: string) {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleExpandMobileNode(id: string) {
    setExpandedMobileNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const sprintPendingOps = pendingOps.filter((op) => op.entityType.startsWith("sprint"));
  const sprintStuckOps = sprintPendingOps.filter(
    (op) => op.state === "conflict" || op.state === "error",
  );
  const sprintQueuedOps = sprintPendingOps.filter(
    (op) => op.state !== "conflict" && op.state !== "error",
  );
  const hasFailedSprintClose = sprintStuckOps.some(
    (op) =>
      isSprintClose(op) ||
      (Boolean(op.batchId) &&
        pendingOps.some((m) => m.batchId === op.batchId && isSprintClose(m))),
  );

  const syncPendingNotice =
    sprintStuckOps.length > 0 ? (
      <div className="sp-banner warn" role="alert">
        <div className="sp-banner-text">
          <b>
            {hasFailedSprintClose
              ? "有未生效的 Sprint 结束或换期操作"
              : `有 ${sprintStuckOps.length} 条 Sprint 修改待处理`}
          </b>
          <span>
            {hasFailedSprintClose
              ? `${reviewAgain} 请前往「设置 → 待处理同步」保留复盘文字并取消该操作后再重新核对提交。`
              : `${[...new Set(sprintStuckOps.map((op) => sprintErrorMessage(op.error ?? "另一端已修改这条记录")))].join("；")} 请前往「设置 → 待处理同步」核对。`}
          </span>
        </div>
      </div>
    ) : sprintQueuedOps.length > 0 ? (
      <div className="sp-banner">
        <div className="sp-banner-text">
          <b>本机有 {sprintQueuedOps.length} 条 Sprint 修改待同步</b>
          <span>
            {isOfflineLike
              ? "当前离线，已暂存本机，联网确认前不代表服务器已接受。"
              : "正在与服务器确认，确认前仅为本机暂存状态。"}
          </span>
        </div>
      </div>
    ) : isOfflineLike ? (
      <div className="sp-banner">
        <div className="sp-banner-text">
          <b>{syncStatus.message}</b>
          <span>本地修改会暂存到同步队列，联网同步确认前不代表服务器已接受。</span>
        </div>
      </div>
    ) : null;

  const issueMessages = [
    ...new Set(sprintViews.issues.map((item) => sprintErrorMessage(item.code))),
  ];
  const integrityNotice = sprintViews.issues.length > 0 && (
    <div className="sp-banner warn" role="alert">
      <div className="sp-banner-text">
        <b>有 {sprintViews.issues.length} 项计划或记录需要核对（原数据已保留，其他期可照常打开）</b>
        <span>{issueMessages.join(" ")}</span>
      </div>
    </div>
  );

  /* ── No Active Sprint: Always allow Create + Browse History ── */
  if (!projection) {
    return (
      <div className="sp-page">
        {integrityNotice}
        <Heading
          eyebrow="SPRINT · 线路图 · 测试版"
          title="阶段目标集"
          description="把 3–6 周目标拆成一条主线与若干每日定量副线"
        >
          <button type="button" className="primary" onClick={() => setCreateOpen(true)}>
            + 新建 Sprint
          </button>
        </Heading>

        {syncPendingNotice}

        <Panel title="当前没有运行中的 Sprint">
          <div className="sp-empty-hero">
            <p>
              设定一个 21–42 天的周期：一条按阶段与节点推进的主线，搭配几条每天定量的副线。打开页面即可看到今日区间与节奏差额。
            </p>
            <button type="button" className="primary" onClick={() => setCreateOpen(true)}>
              创建新一期 Sprint
            </button>
          </div>
        </Panel>

        <HistoryPanel
          activeProjection={undefined}
          history={sprintViews.history}
          onOpenHistory={(id) => setHistoryDetailId(id)}
        />

        {createOpen && (
          <CreateSprintModal
            defaultStartDay={day}
            domains={domains}
            onClose={() => setCreateOpen(false)}
            onCreated={(id) => {
              setSelectedActiveId(id);
              setCreateOpen(false);
            }}
          />
        )}

        {historyDetailId && (
          <HistoryDetailModal
            key={historyDetailId}
            sprintId={historyDetailId}
            entities={entities}
            day={day}
            nowMs={nowMs}
            domainMap={domainMap}
            canReopen={sprintViews.active.length === 0}
            onClose={() => setHistoryDetailId(null)}
            onReopened={(id) => {
              setSelectedActiveId(id);
              setHistoryDetailId(null);
            }}
          />
        )}
      </div>
    );
  }

  /* ── Active Sprint View ── */
  const { sprint, lines, overall, todayTasks, practice, days } = projection;
  const main = lines.find((l) => l.kind === "main");
  const sides = lines.filter((l) => l.kind === "quantity");
  const mainNodes = main ? main.stages.flatMap((s) => s.nodes) : [];
  const stageById = new Map((main?.stages ?? []).map((s) => [s.id, s]));
  const nodeIndexMap = new Map(mainNodes.map((n, i) => [n.id, i + 1]));

  const lastArrived = mainNodes
    .filter((n) => n.completed)
    .sort(
      (a, b) =>
        (b.completedDay ?? -1) - (a.completedDay ?? -1) ||
        (nodeIndexMap.get(b.id) ?? 0) - (nodeIndexMap.get(a.id) ?? 0),
    )[0];

  const currentNode =
    main?.stats.currentNodeId
      ? mainNodes.find((n) => n.id === main.stats.currentNodeId) ?? null
      : null;

  const pickedNode =
    mainNodes.find((n) => n.id === pickedNodeId) ??
    currentNode ??
    mainNodes[mainNodes.length - 1] ??
    null;

  const phaseEyebrow =
    sprint.phase === "upcoming"
      ? `未开始 · ${Math.max(1, diffDays(day, sprint.startDay))} 天后发车`
      : sprint.phase === "expired"
        ? `已过截止日 · 共 ${sprint.totalDays} 天`
        : `第 ${sprint.dayNo} / ${sprint.totalDays} 天 · 第 ${sprint.weekNo} 周`;

  const deltaBadge = overallDeltaInfo(overall.delta);
  const linkedDomainNames = practice.domainIds
    .map((id) => domainMap.get(id))
    .filter((v): v is string => Boolean(v));

  const remainingLabel =
    sprint.phase === "upcoming"
      ? { title: "距发车", num: String(Math.max(0, diffDays(day, sprint.startDay))), unit: "天", sub: `${md(sprint.startDay)} 发车` }
      : sprint.phase === "expired"
        ? { title: "已超期", num: String(Math.max(1, diffDays(sprint.endDay, day))), unit: "天", sub: `原截止 ${md(sprint.endDay)}` }
        : { title: "距终点", num: String(sprint.daysLeft), unit: "天", sub: `截止 ${md(sprint.endDay)}` };

  const selectedEntryLine = entryModalLineId
    ? sides.find((s) => s.id === entryModalLineId) ?? null
    : null;

  return (
    <div className="sp-page">
        {integrityNotice}
      <Heading
        eyebrow={`SPRINT · ${phaseEyebrow} · 测试版`}
        title={sprint.name}
        description={sprint.goal}
      >
        <button
          type="button"
          onClick={() => {
            setEditorFocusStageId(null);
            setEditorTab("main");
          }}
        >
          调整线路
        </button>
        {sprint.phase !== "upcoming" && (
          <button type="button" onClick={() => setFinishOpen(true)}>
            复盘 / 结束
          </button>
        )}
      </Heading>

      <div className="sp-mobile-hero">
        <small className="sp-eyebrow">SPRINT · {phaseEyebrow}</small>
        <h2>{sprint.name}</h2>
        <p>{sprint.goal}</p>
      </div>

      {sprint.why && <p className="sp-why">初衷：{sprint.why}</p>}

      {/* Legacy multiple active sprints selector (never auto-deletes) */}
      {sprintViews.active.length > 1 && (
        <div className="sp-banner warn">
          <div className="sp-banner-text">
            <b>检测到 {sprintViews.active.length} 个同时进行中的 Sprint</b>
            <span>旧数据可能保留了多期进行中计划。请选择其中一期查看并结束，系统不会自动删除任何记录。</span>
          </div>
          <div className="sp-banner-actions">
            {sprintViews.active.map((v) => (
              <button
                key={v.sprint.id}
                type="button"
                className={v.sprint.id === sprint.id ? "primary" : ""}
                onClick={() => setSelectedActiveId(v.sprint.id)}
              >
                {v.sprint.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Phase banners */}
      {sprint.phase === "upcoming" && (
        <div className="sp-banner">
          <div className="sp-banner-text">
            <b>尚未到发车日（{sprint.startDay}）</b>
            <span>目前处于准备阶段，可先完善主线阶段节点与副线定量，或调整发车日期。发车当日自动开启打卡。</span>
          </div>
          <div className="sp-banner-actions">
            <button type="button" onClick={() => setEditorTab("meta")}>调整日期</button>
            <button type="button" onClick={() => setEditorTab("main")}>完善线路</button>
          </div>
        </div>
      )}

      {sprint.phase === "expired" && (
        <div className="sp-banner warn">
          <div className="sp-banner-text">
            <b>已超过计划截止日（{sprint.endDay}）</b>
            <span>当前仍占用进行中名额。可补记周期内的往日记录、调整截止日（42 天上限内），或直接复盘结束并开启下一期。</span>
          </div>
          <div className="sp-banner-actions">
            <button type="button" onClick={() => setEditorTab("meta")}>调整周期</button>
            <button type="button" className="primary" onClick={() => setFinishOpen(true)}>
              结束本期 / 开启下期
            </button>
          </div>
        </div>
      )}

      {syncPendingNotice}

      {projection.lines.some(l=>l.stats.plannedShortfall>0) && (
        <div className="sp-banner"><div className="sp-banner-text">
          {projection.lines.filter(l=>l.stats.plannedShortfall>0).map(l=><div key={l.id}>
            {l.title} · 每天只完成保底量，到期还差 {fmtNum(l.stats.plannedShortfall)} {l.unit}，全程平均每天约需 {fmtNum(Number(l.stats.requiredAverage.toPrecision(5)))} {l.unit}。
          </div>)}
        </div></div>
      )}
      {actionError && (
        <div className="sp-banner error" role="alert">
          <div className="sp-banner-text">
            <b>操作未完成</b>
            <span>{actionError}</span>
          </div>
          <button type="button" onClick={() => setActionError("")}>知道了</button>
        </div>
      )}

      {/* ── 1. 到站屏（实际 vs 应达差距 + 剩余时间 + 下一站） ── */}
      <section className="sp-board" aria-label="Sprint 状态总览">
        <div className="sp-b-now">
          {lastArrived ? (
            <>
              <span className="sp-eyebrow">本站 · 已到</span>
              <b>
                #{nodeIndexMap.get(lastArrived.id)} {lastArrived.title}
              </b>
              <small>
                {(() => {
                  const doneDate = nodeCompletedDate(sprint.startDay, lastArrived);
                  return doneDate ? `${md(doneDate)} 到站` : "已到站";
                })()}
                {stageById.get(lastArrived.stageId)?.title
                  ? ` · ${stageById.get(lastArrived.stageId)!.title}`
                  : ""}
              </small>
            </>
          ) : (
            <>
              <span className="sp-eyebrow">发车站</span>
              <b>
                {md(sprint.startDay)} {weekday(sprint.startDay)}
              </b>
              <small>还没有到站记录</small>
            </>
          )}
        </div>

        <div className="sp-b-arrow" aria-hidden="true">→</div>

        <div className="sp-b-next">
          {currentNode ? (
            <>
              <span className="sp-eyebrow">
                下一站 ·{" "}
                {currentNode.planDay === sprint.todayIdx
                  ? "计划今天到站"
                  : currentNode.planDay < sprint.todayIdx
                    ? `逾期 ${sprint.todayIdx - currentNode.planDay} 天`
                    : `计划 ${md(currentNode.plan)}`}
              </span>
              <strong>{currentNode.title}</strong>
              <small>
                #{nodeIndexMap.get(currentNode.id)}
                {stageById.get(currentNode.stageId)?.title
                  ? ` · ${stageById.get(currentNode.stageId)!.title}`
                  : ""}
                {currentNode.meta ? ` · ${currentNode.meta}` : ""}
              </small>
            </>
          ) : main && mainNodes.length > 0 ? (
            <>
              <span className="sp-eyebrow">终点</span>
              <strong>主线全部到站</strong>
              <small>{mainNodes.length} 站已走完</small>
            </>
          ) : (
            <>
              <span className="sp-eyebrow">主线待拆解</span>
              <strong>还没有主线节点</strong>
              <small>去「调整线路」添加真实阶段任务</small>
            </>
          )}
        </div>

        <div className="sp-b-meta">
          <span>
            <small>整体进度</small>
            <strong>
              {pctLabel(overall.pct)}
              <em>应达 {pctLabel(overall.expectedPct)}</em>
            </strong>
            <small className={deltaBadge.cls}>{deltaBadge.text}</small>
          </span>
          <span>
            <small>{remainingLabel.title}</small>
            <strong>
              {remainingLabel.num}
              <em>{remainingLabel.unit}</em>
            </strong>
            <small>{remainingLabel.sub}</small>
          </span>
          <span>
            <small>今日区间</small>
            <strong>
              {overall.todayDoneCount}
              <em>/ {overall.todayCount} 项</em>
            </strong>
            <small>完成 {pctLabel(overall.todayPct)}</small>
          </span>
          <span>
            <small>主线</small>
            <strong>
              {main ? main.stats.done : 0}
              <em>/ {main ? main.stats.total : 0} 站</em>
            </strong>
            <small>
              {main && main.stats.total > 0
                ? paceInfo(main.stats.delta, "站").text
                : "暂无节点"}
            </small>
          </span>
        </div>
      </section>

      {/* ── 2. 首屏优先：今日区间（单手可操作清单） ── */}
      <Panel
        title="今日区间"
        aside={
          <small className="sp-mono">
            {md(day)} {weekday(day)} · {overall.todayDoneCount} / {overall.todayCount}
          </small>
        }
      >
        <div className="sp-today-head">
          <div className="sp-today-head-left">
            <small>
              {todayTasks.length > 0
                ? "点击标题可展开详情，勾选与打卡独立操作"
                : "今日待办清单"}
            </small>
            <strong>
              {overall.todayDoneCount}
              <em>/ {overall.todayCount} 段到站</em>
            </strong>
          </div>
          {sides.length > 0 && sprint.phase !== "upcoming" && (
            <button
              type="button"
              className="sp-mini-btn"
              onClick={() => setEntryModalLineId(sides[0].id)}
            >
              补记 / 改备注
            </button>
          )}
        </div>

        {todayTasks.length === 0 ? (
          <Empty
            text={
              sprint.phase === "upcoming"
                ? `尚未到发车日（${sprint.startDay}），发车后将在此展示每日可操作清单。`
                : sprint.phase === "expired"
                  ? "本期已过计划截止日，今日不再派发新区间。可点上方「补记 / 改备注」补录周期内记录，或结束本期。"
                  : "今天没有待推进的任务，可在「调整线路」中补充主线节点或每日定量副线。"
            }
          />
        ) : (
          <div className="sp-legs-grid">
            {todayTasks.map((task) => {
              const taskKey = task.nodeId ?? task.lineId;
              const expanded = expandedTaskIds.has(taskKey);
              const isDone = task.pct >= 1;

              if (task.kind === "node") {
                const node = mainNodes.find((n) => n.id === task.nodeId);
                const no = node ? nodeIndexMap.get(node.id) ?? 1 : 1;
                const stage = task.stageId ? stageById.get(task.stageId) : undefined;
                const isBusy = node ? busyKeys.has("node:" + node.id) : false;
                const planDelta =
                  task.planDay != null ? task.planDay - sprint.todayIdx : 0;
                const statusTag = task.overdue
                  ? `逾期 ${sprint.todayIdx - (task.planDay ?? sprint.todayIdx)} 天`
                  : isDone && planDelta > 0
                    ? `提前 ${planDelta} 天完成`
                    : planDelta === 0
                      ? "今日计划"
                      : "今日完成";

                return (
                  <div
                    key={taskKey}
                    className={`sp-leg${isDone ? " done" : ""}${task.overdue ? " overdue" : ""}`}
                  >
                    <div className="sp-leg-top">
                      <button
                        type="button"
                        className="sp-leg-info"
                        onClick={() => {
                          toggleExpandTask(taskKey);
                          if (node) setPickedNodeId(node.id);
                        }}
                        aria-expanded={expanded}
                      >
                        <i className="sp-badge solid">主</i>
                        <div className="sp-leg-text">
                          <span className={`sp-leg-title${expanded ? " expanded" : ""}`}>
                            {task.title}
                          </span>
                          <span className={`sp-leg-sub${expanded ? " expanded" : ""}`}>
                            #{no}
                            {stage ? ` · ${stage.title}` : ""}
                            {node?.meta ? ` · ${node.meta}` : ""}
                          </span>
                        </div>
                      </button>

                      <div className="sp-leg-actions">
                        <button
                          type="button"
                          className={`sp-check-btn${isDone ? " on" : " primary"}`}
                          disabled={!sprint.inPeriod || !node || isBusy}
                          onClick={() => node && void toggleNode(node)}
                        >
                          {isBusy ? "保存中…" : isDone ? "✓ 已到站" : "标记到站"}
                        </button>
                      </div>
                    </div>

                    <div className={`sp-hop${isDone ? " done" : ""}`}>
                      <span>{no > 1 ? `#${no - 1}` : "发车"}</span>
                      <div className="sp-hop-rail">
                        <i style={{ width: String(task.pct * 100) + "%" }} />
                      </div>
                      <span>#{no}</span>
                    </div>

                    <div className="sp-leg-foot">
                      <span className={task.overdue ? "sp-behind" : ""}>
                        {statusTag}
                        {node?.plan ? ` · 计划 ${md(node.plan)}` : ""}
                      </span>
                      {expanded && node && (
                        <span>
                          {(() => {
                            const doneDate = node.completed
                              ? nodeCompletedDate(sprint.startDay, node)
                              : null;
                            return doneDate
                              ? `${md(doneDate)} 实际完成`
                              : "点右侧按钮记录今日到站";
                          })()}
                        </span>
                      )}
                    </div>
                  </div>
                );
              }

              // Quantity side line task
              const line = sides.find((l) => l.id === task.lineId);
              if (!line) return null;
              const sideIdx = sides.indexOf(line);
              const badge = lineBadgeText(line, sideIdx);
              const step = smartStep(line.daily ?? 1, line.unit);
              const from = adjustSprintAmount(line.stats.done, -line.stats.todayDone);
              const to = Math.min(line.total, adjustSprintAmount(from, task.target));
              const excess = task.excess;
              const isBusy = busyKeys.has("line:" + line.id);
              const todayEntry = line.entries.find((e) => e.day === day);

              return (
                <div key={taskKey} className={`sp-leg${isDone ? " done" : ""}`}>
                  <div className="sp-leg-top">
                    <button
                      type="button"
                      className="sp-leg-info"
                      onClick={() => toggleExpandTask(taskKey)}
                      aria-expanded={expanded}
                    >
                      <i className="sp-badge">{badge}</i>
                      <div className="sp-leg-text">
                        <span className={`sp-leg-title${expanded ? " expanded" : ""}`}>
                          {line.short ?? line.title}
                        </span>
                        <span className={`sp-leg-sub${expanded ? " expanded" : ""}`}>
                          副线
                          {line.domain ? ` · ${line.domain}` : ""}
                          {line.title !== (line.short ?? line.title) ? ` · ${line.title}` : ""}
                          {todayEntry?.note ? ` · 备注：${todayEntry.note}` : ""}
                        </span>
                      </div>
                    </button>

                    <div className="sp-leg-actions">
                      <div className="sp-stepper">
                        <button
                          type="button"
                          aria-label={`减少 ${line.short ?? line.title}`}
                          disabled={!sprint.inPeriod || task.done <= 0}
                          onClick={() => enqueueSideDelta(line.id, -step)}
                        >
                          −
                        </button>
                        <output>
                          {fmtNum(task.done)}
                          <small>
                            /{fmtNum(task.target)} {task.unit}
                          </small>
                        </output>
                        <button
                          type="button"
                          aria-label={`增加 ${line.short ?? line.title}`}
                          disabled={!sprint.inPeriod}
                          onClick={() => enqueueSideDelta(line.id, step)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className={`sp-hop${isDone ? " done" : ""}`}>
                    <span>{fmtPos(line.unit, from)}</span>
                    <div className="sp-hop-rail">
                      <i style={{ width: String(task.pct * 100) + "%" }} />
                    </div>
                    <span>{fmtPos(line.unit, to)}</span>
                  </div>

                  <div className="sp-leg-foot">
                    <span>
                      {isBusy
                        ? "保存中…"
                        : isDone
                          ? `今日已到站${excess > 0 ? ` · 超额 +${fmtNum(excess)} ${line.unit}` : ""}`
                          : `累计 ${fmtPos(line.unit, line.stats.done)} · 还差 ${fmtNum(
                              task.remaining,
                            )} ${line.unit}`}
                      {line.stats.streak > 0 ? ` · 连达 ${line.stats.streak} 天` : ""}
                    </span>
                    <div className="sp-leg-quick">
                      {!isDone && (
                        <button
                          type="button"
                          className="sp-mini-btn"
                          disabled={!sprint.inPeriod}
                          onClick={() => enqueueSideFill(line.id, task.target)}
                        >
                          一键补满
                        </button>
                      )}
                      <button
                        type="button"
                        className="sp-mini-btn"
                        onClick={() => setEntryModalLineId(line.id)}
                      >
                        精确录入 / 备注
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="sp-practice-note">
          <span>
            推进台计时旁证（不计入完成率）：
            {practice.domainIds.length > 0 ? (
              <>
                已关联 {linkedDomainNames.length ? linkedDomainNames.join("、") : `${practice.domainIds.length} 个领域`} ·
                同期领域投入（跨期不可相加） <strong className="sp-mono">{fmtDuration(practice.seconds)}</strong> ·
                今日 <strong className="sp-mono">{fmtDuration(practice.todaySeconds)}</strong>
              </>
            ) : (
              "尚未关联领域，可在「调整线路」中绑定领域查看投入时间。"
            )}
          </span>
        </div>
      </Panel>

      {/* ── 3. 02 地铁线路图（完整计划与阶段节点） ── */}
      <MetroRoutePanel
        projection={projection}
        pickedNode={pickedNode}
        expandedMobileNodes={expandedMobileNodes}
        busyKeys={busyKeys}
        onPickNode={(id) => setPickedNodeId(id)}
        onToggleExpandMobileNode={toggleExpandMobileNode}
        onToggleNode={(n) => void toggleNode(n)}
        onOpenSideEntries={(lineId) => setEntryModalLineId(lineId)}
        onOpenEditor={(tab, stageId) => {
          setEditorFocusStageId(stageId ?? null);
          setEditorTab(tab);
        }}
        onCreateMainLine={async () => {
          setActionError("");
          try {
            const lineId = crypto.randomUUID();
            await enqueueTogether([
              {
                type: "sprintLine",
                id: lineId,
                action: "put",
                baseVersion: 0,
                data: {
                  sprintId: sprint.id,
                  kind: "main",
                  title: "主线",
                  total: 1,
                  weight: 70,
                  order: 0,
                },
              },
              {
                type: "sprintStage",
                id: crypto.randomUUID(),
                action: "put",
                baseVersion: 0,
                data: {
                  lineId,
                  title: "第一阶段",
                  order: 0,
                },
              },
            ]);
          } catch (err) {
            setActionError(sprintErrorMessage(err));
          }
        }}
      />

      {/* ── 4. 节奏曲线（实绩到 todayIdx，之后计划线） + 已通车线路 ── */}
      <div className="sp-duo">
        <ProgressCurvePanel
          projection={projection}
          filter={curveFilter}
          onChangeFilter={setCurveFilter}
        />
        <HistoryPanel
          activeProjection={projection}
          history={sprintViews.history}
          onOpenHistory={(id) => setHistoryDetailId(id)}
        />
      </div>

      {/* ── Modals & Drawers ── */}
      {editorTab && activeRawRow && (
        <PlanEditorDrawer
          key={sprint.id}
          initialTab={editorTab}
          focusStageId={editorFocusStageId}
          projection={projection}
          activeRawRow={activeRawRow}
          entities={entities}
          domains={domains}
          onClose={() => {
            setEditorTab(null);
            setEditorFocusStageId(null);
          }}
          onDeletedSprint={() => {
            setEditorTab(null);
            setSelectedActiveId("");
          }}
        />
      )}

      {finishOpen && activeRawRow && (
        <FinishAndRolloverModal
          key={sprint.id}
          projection={projection}
          activeRawRow={activeRawRow}
          day={day}
          domains={domains}
          onClose={() => setFinishOpen(false)}
          onDone={(nextId) => {
            setFinishOpen(false);
            if (nextId) setSelectedActiveId(nextId);
          }}
        />
      )}

      {selectedEntryLine && (
        <SideEntryModal
          key={selectedEntryLine.id}
          projection={projection}
          line={selectedEntryLine}
          allSides={sides}
          todayDay={day}
          onSwitchLine={(id) => setEntryModalLineId(id)}
          onClose={() => setEntryModalLineId(null)}
        />
      )}

      {historyDetailId && (
        <HistoryDetailModal
          key={historyDetailId}
          sprintId={historyDetailId}
          entities={entities}
          day={day}
          nowMs={nowMs}
          domainMap={domainMap}
          canReopen={sprintViews.active.length === 0}
          onClose={() => setHistoryDetailId(null)}
          onReopened={(id) => {
            setSelectedActiveId(id);
            setHistoryDetailId(null);
          }}
        />
      )}

      {createOpen && (
        <CreateSprintModal
          defaultStartDay={day}
          domains={domains}
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setSelectedActiveId(id);
            setCreateOpen(false);
          }}
        />
      )}
    </div>
  );
}

/* ─────────────────────────── Metro Route Panel ─────────────────────────── */

function MetroRoutePanel({
  projection,
  pickedNode,
  expandedMobileNodes,
  busyKeys,
  onPickNode,
  onToggleExpandMobileNode,
  onToggleNode,
  onOpenSideEntries,
  onOpenEditor,
  onCreateMainLine,
  readOnly = false,
}: {
  projection: SprintProjection;
  pickedNode: ProjectedNode | null;
  expandedMobileNodes: Set<string>;
  busyKeys: Set<string>;
  onPickNode: (id: string) => void;
  onToggleExpandMobileNode: (id: string) => void;
  onToggleNode: (node: ProjectedNode) => void;
  onOpenSideEntries?: (lineId: string) => void;
  onOpenEditor?: (tab: "meta" | "main" | "sides", stageId?: string) => void;
  onCreateMainLine?: () => Promise<void>;
  readOnly?: boolean;
}) {
  const { sprint, lines } = projection;
  const main = lines.find((l) => l.kind === "main");
  const sides = lines.filter((l) => l.kind === "quantity");
  const mainNodes = main ? main.stages.flatMap((s) => s.nodes) : [];
  const N = mainNodes.length;
  const nodeNo = new Map(mainNodes.map((n, i) => [n.id, i + 1]));
  const stageById = new Map((main?.stages ?? []).map((s) => [s.id, s]));
  const emptyStages = (main?.stages ?? []).filter((s) => s.nodes.length === 0);

  const posX = (val: number, total: number) =>
    total > 0 ? `${((Math.min(total, Math.max(0, val)) / total) * 100).toFixed(3)}%` : "0%";

  const hasMainTrack = Boolean(main && N > 0);
  const capHeight = hasMainTrack
    ? sides.length > 0
      ? 196 - 50 + (sides.length - 1) * 62 + 28 + 20
      : 24
    : sides.length > 0
      ? (sides.length - 1) * 62 + 24
      : 0;
  const capTop = hasMainTrack ? 4 + 50 - 10 : 4 + 28 - 10;

  // Keep horizontal map readable even with 24+ stations
  const mapMinWidth = Math.max(680, 220 + N * 32);

  const planBadge = (n: ProjectedNode) => {
    const d = n.planDay - sprint.todayIdx;
    return d === 0 ? "今天" : d < 0 ? `晚 ${-d} 天` : md(n.plan);
  };

  return (
    <Panel
      className="sp-route"
      title="线路图"
      aside={
        <div className="sp-legend">
          <span><i className="sp-lg-stn" />已到站</span>
          <span><i className="sp-lg-stn cur" />下一站</span>
          <span><i className="sp-lg-tick" />今天结束应达</span>
          <span><i className="sp-lg-band" />今日区间</span>
        </div>
      }
    >
      {!main && !readOnly && (
        <div className="sp-banner">
          <div className="sp-banner-text">
            <b>本期还没有主线</b>
            <span>旧计划缺少主线时可以一键补建，补建后再按阶段添加真实节点。</span>
          </div>
          {onCreateMainLine && (
            <button type="button" className="primary" onClick={() => void onCreateMainLine()}>
              补建主线
            </button>
          )}
        </div>
      )}

      {main && N === 0 && (
        <div className="sp-banner">
          <div className="sp-banner-text">
            <b>主线「{main.title}」还没有真实节点</b>
            <span>不会自动生成占位任务，请按阶段添加你的实际目标节点（当前有 {main.stages.length} 个阶段）。</span>
          </div>
          {!readOnly && onOpenEditor && (
            <button type="button" className="primary" onClick={() => onOpenEditor("main", main.stages[0]?.id)}>
              去添加节点
            </button>
          )}
        </div>
      )}

      <div className="sp-map-scroll">
        <div
          className="sp-map"
          style={
            hasMainTrack
              ? ({ ["--map-min-w" as string]: `${mapMinWidth}px` } as React.CSSProperties)
              : undefined
          }
        >
          {/* Mobile vertical metro station list */}
          {main && (
            <div className="sp-m-main">
              <div className="sp-m-term">
                <i />
                <span>
                  {md(sprint.startDay)} 发车 · {weekday(sprint.startDay)}
                </span>
              </div>
              {main.stages.map((sg) => {
                const firstDone = sg.nodes[0]?.completed;
                return (
                  <React.Fragment key={sg.id}>
                    <div className={`sp-m-stage-h${firstDone ? " done" : ""}`}>
                      <b>{sg.title}</b>
                      {sg.note && <small>{sg.note}</small>}
                      <span className="sp-mono">
                        {sg.done}/{sg.total}
                      </span>
                    </div>
                    {sg.nodes.length === 0 ? (
                      <div className="sp-m-empty-stage">
                        暂无真实任务
                        {!readOnly && onOpenEditor && (
                          <>
                            {" · "}
                            <button
                              type="button"
                              className="sp-mini-btn"
                              onClick={() => onOpenEditor("main", sg.id)}
                            >
                              + 添加节点
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <ol>
                        {sg.nodes.map((n) => {
                          const isCur = n.id === main.stats.currentNodeId;
                          const isPicked = pickedNode?.id === n.id;
                          const expanded = expandedMobileNodes.has(n.id);
                          const isBusy = busyKeys.has("node:" + n.id);
                          const doneDate = n.completed
                            ? nodeCompletedDate(sprint.startDay, n)
                            : null;
                          const when = doneDate
                            ? `${md(doneDate)} 到站`
                            : isCur
                              ? planBadge(n)
                              : `计划 ${md(n.plan)}`;
                          return (
                            <li
                              key={n.id}
                              className={`${n.completed ? "done" : isCur ? "cur" : ""}${isPicked ? " picked" : ""}`}
                            >
                              <i className="sp-m-dot" />
                              <button
                                type="button"
                                className="sp-m-node-info"
                                onClick={() => {
                                  onPickNode(n.id);
                                  onToggleExpandMobileNode(n.id);
                                }}
                                aria-expanded={expanded}
                              >
                                <span className={`sp-m-node-title${expanded ? " expanded" : ""}`}>
                                  #{nodeNo.get(n.id)} {n.title}
                                </span>
                                <span className="sp-m-node-meta">
                                  {when}
                                  {expanded && n.meta ? ` · ${n.meta}` : ""}
                                </span>
                              </button>
                              {!readOnly && sprint.inPeriod && (
                                <button
                                  type="button"
                                  className={`sp-m-node-check${n.completed ? "" : " primary"}`}
                                  disabled={isBusy}
                                  onClick={() => onToggleNode(n)}
                                  aria-label={n.completed ? `撤销 ${n.title}` : `完成 ${n.title}`}
                                >
                                  {isBusy ? "…" : n.completed ? "✓" : "到站"}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </React.Fragment>
                );
              })}
              <div className="sp-m-term end">
                <i />
                <span>
                  {sprint.status !== "active"
                    ? sprint.closedDay
                      ? `${md(sprint.closedDay)} 实际结束`
                      : "实际结束日未知"
                    : `${md(sprint.endDay)} 终点 · 剩 ${sprint.daysLeft} 天`}
                </span>
              </div>
            </div>
          )}

          {/* Desktop horizontal main metro line */}
          {main && N > 0 && (
            <div className="sp-row main">
              <div className="sp-row-label">
                <span className="sp-line-id">
                  <i className="sp-badge solid">主</i>
                  <b title={main.title}>{main.title}</b>
                </span>
                <small>
                  主线{main.domain ? ` · ${main.domain}` : ""} · {main.stats.done}/{main.stats.total} 站
                </small>
                <small className={paceInfo(main.stats.delta, "站").cls}>
                  {paceInfo(main.stats.delta, "站").text}
                </small>
              </div>
              <div className="sp-track">
                {(() => {
                  let acc = 0;
                  return main.stages
                    .filter((sg) => sg.nodes.length > 0)
                    .map((sg) => {
                      const leftPct = posX(acc, N);
                      const widthPct = posX(sg.nodes.length, N);
                      const isOn = sg.nodes.some((n) => n.id === main.stats.currentNodeId);
                      acc += sg.nodes.length;
                      return (
                        <div
                          key={sg.id}
                          className={`sp-seg${isOn ? " on" : ""}`}
                          style={{
                            left: `calc(${leftPct} + 4px)`,
                            width: `calc(${widthPct} - 8px)`,
                          }}
                          title={`${sg.title}${sg.note ? ` · ${sg.note}` : ""} (${sg.done}/${sg.total})`}
                        >
                          <b>{sg.title}</b>
                          {sg.done}/{sg.total}
                        </div>
                      );
                    });
                })()}

                <i className="sp-rail" />
                <i className="sp-rail-done" style={{ width: posX(main.stats.done, N) }} />
                <i
                  className="sp-ghost"
                  style={{ left: posX(main.stats.expected, N) }}
                  title={`今天结束应到 ${main.stats.expected} 站`}
                />

                {mainNodes.map((n, idx) => {
                  const no = idx + 1;
                  const left = posX(no, N);
                  const isCur = n.id === main.stats.currentNodeId;
                  const isPicked = pickedNode?.id === n.id;
                  const cls = `${n.completed ? "done" : isCur ? "cur" : ""}${isPicked ? " picked" : ""}`;
                  return (
                    <React.Fragment key={n.id}>
                      {n.completed && nodeCompletedDate(sprint.startDay, n) ? (
                        <span className="sp-stn-date" style={{ left }}>
                          {md(nodeCompletedDate(sprint.startDay, n)!)}
                        </span>
                      ) : isCur ? (
                        <span className="sp-stn-date now" style={{ left }}>
                          {planBadge(n)}
                        </span>
                      ) : null}

                      {no < N && (
                        <button
                          type="button"
                          className={`sp-stn ${cls}`}
                          style={{ left }}
                          onClick={() => onPickNode(n.id)}
                          aria-label={`#${no} ${n.title}`}
                        />
                      )}

                      <button
                        type="button"
                        className={`sp-stn-name ${cls}${no === N ? " last" : ""}`}
                        style={{ left }}
                        onClick={() => onPickNode(n.id)}
                        title={`#${no} ${n.title}`}
                      >
                        {n.title}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
              <div className="sp-endcol" />
            </div>
          )}

          {/* Side quantity metro branches */}
          {sides.map((line, idx) => {
            const s = line.stats;
            const from = adjustSprintAmount(s.done, -s.todayDone);
            const to = Math.min(line.total, adjustSprintAmount(from, s.todayTarget));
            const marks = sideMarks(line);
            const trainPct = Math.min(96, Math.max(4, s.pct * 100)).toFixed(2);
            const pace = paceInfo(s.delta, line.unit);
            return (
              <div className="sp-row side" key={line.id}>
                <div
                  className="sp-row-label"
                  onClick={() => !readOnly && onOpenSideEntries?.(line.id)}
                  title={!readOnly ? "点击查看或补记往日记录" : undefined}
                >
                  <span className="sp-line-id">
                    <i className="sp-badge">{lineBadgeText(line, idx)}</i>
                    <b title={line.title}>{line.short ?? line.title}</b>
                  </span>
                  <small className="sp-mono">
                    {fmtNum(s.done)} / {fmtNum(line.total)} {line.unit}
                  </small>
                  <small className={pace.cls}>{pace.text}</small>
                </div>
                <div className="sp-track">
                  {sprint.inPeriod && s.todayTarget > 0 && to > from && (
                    <i
                      className="sp-leg-band"
                      style={{
                        left: posX(from, line.total),
                        width: posX(adjustSprintAmount(to, -from), line.total),
                      }}
                      title={`今日区间：${fmtNum(from)} → ${fmtNum(to)} ${line.unit}`}
                    />
                  )}
                  <i className="sp-rail" />
                  <i className="sp-rail-done" style={{ width: posX(Math.min(s.done, line.total), line.total) }} />
                  <i
                    className="sp-ghost"
                    style={{ left: posX(Math.min(s.expected, line.total), line.total) }}
                    title={`应达 ${fmtNum(s.expected)} ${line.unit}`}
                  />
                  {marks.map((m, mi) => (
                    <React.Fragment key={`${m.v}-${mi}`}>
                      <i
                        className={`sp-stn sm${m.reached ? " done" : ""}`}
                        style={{ left: posX(m.v, line.total) }}
                      />
                      <span
                        className={`sp-stn-l${m.reached ? " done" : ""}${mi % 2 ? " minor" : ""}`}
                        style={{ left: posX(m.v, line.total) }}
                      >
                        {m.label}
                      </span>
                    </React.Fragment>
                  ))}
                  <span
                    className={`sp-train${s.pct >= 0.85 ? " at-end" : s.pct <= 0.15 ? " at-start" : ""}`}
                    style={{ left: `${trainPct}%` }}
                  >
                    {fmtPos(line.unit, s.done)}
                  </span>
                </div>
                <div className="sp-endcol" />
              </div>
            );
          })}

          {/* Terminal capsules spanning active rows */}
          {(hasMainTrack || sides.length > 0) && (
            <>
              <i
                className="sp-cap"
                style={{ top: capTop, ["--capH" as string]: `${capHeight}px` }}
              />
              <i
                className="sp-cap end"
                style={{ top: capTop, ["--capH" as string]: `${capHeight}px` }}
              />
            </>
          )}
        </div>

        {(hasMainTrack || sides.length > 0) && (
          <div
            className="sp-map-foot"
            style={
              hasMainTrack
                ? ({ ["--map-min-w" as string]: `${mapMinWidth}px` } as React.CSSProperties)
                : undefined
            }
          >
            <span />
            <div className="sp-ft">
              <span>
                {md(sprint.startDay)} 发车 · {weekday(sprint.startDay)}
              </span>
              <span>横轴是走了多远，不是日期</span>
              <span>
                {sprint.status !== "active"
                  ? sprint.closedDay
                    ? `${md(sprint.closedDay)} 实际结束`
                    : "实际结束日未知"
                  : `${md(sprint.endDay)} 终点 · ${weekday(sprint.endDay)}`}
              </span>
            </div>
            <span />
          </div>
        )}
      </div>

      {/* Empty stages callout (never hidden or auto-filled with fake placeholders) */}
      {emptyStages.length > 0 && N > 0 && !readOnly && (
        <div className="sp-empty-stages">
          {emptyStages.map((sg) => (
            <div className="sp-empty-stage-chip" key={sg.id}>
              <span>空阶段「{sg.title}」暂无节点</span>
              {onOpenEditor && (
                <button
                  type="button"
                  className="sp-mini-btn"
                  onClick={() => onOpenEditor("main", sg.id)}
                >
                  + 添加真实任务
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Selected station sign */}
      {pickedNode && main && (
        <div className="sp-sign">
          <span className="sp-sign-no">#{nodeNo.get(pickedNode.id)}</span>
          <div className="sp-sign-t selectable-text">
            <b>{pickedNode.title}</b>
            <small>
              {stageById.get(pickedNode.stageId)?.title ?? "主线"}
              {pickedNode.meta ? ` · ${pickedNode.meta}` : ""}
            </small>
          </div>
          <span className="sp-sign-s">
            {pickedNode.completed && pickedNode.completedDay != null
              ? (() => {
                  const d = pickedNode.completedDay - pickedNode.planDay;
                  const doneDate = nodeCompletedDate(sprint.startDay, pickedNode);
                  return `${doneDate ? md(doneDate) : ""} 到站 · ${
                    d === 0 ? "准点" : d < 0 ? `提前 ${-d} 天` : `晚 ${d} 天`
                  }`;
                })()
              : `计划 ${md(pickedNode.plan)}${
                  pickedNode.planDay === sprint.todayIdx
                    ? " · 今天"
                    : pickedNode.planDay < sprint.todayIdx
                      ? " · 已过计划日"
                      : ""
                }`}
          </span>
          {!readOnly && sprint.inPeriod && (
            <button
              type="button"
              className={pickedNode.completed ? "" : "primary"}
              disabled={busyKeys.has("node:" + pickedNode.id)}
              onClick={() => onToggleNode(pickedNode)}
            >
              {busyKeys.has("node:" + pickedNode.id)
                ? "保存中…"
                : pickedNode.completed
                  ? "撤回到站"
                  : "标记到站"}
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ─────────────────────────── Progress Curve Panel ─────────────────────────── */

function ProgressCurvePanel({
  projection,
  filter,
  onChangeFilter,
}: {
  projection: SprintProjection;
  filter: string;
  onChangeFilter: (key: string) => void;
}) {
  const { sprint, days, lines } = projection;
  const activeLine = lines.find((l) => l.id === filter);
  const points = activeLine
    ? activeLine.series.map((s, idx) => ({
        day: s.day,
        index: idx,
        pct: s.pct,
        expectedPct: s.expectedPct,
        seconds: days[idx]?.seconds ?? 0,
      }))
    : days.map((d) => ({
        day: d.day,
        index: d.index,
        pct: d.pct,
        expectedPct: d.expectedPct,
        seconds: d.seconds,
      }));

  const W = 520;
  const H = 160;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const total = Math.max(1, points.length - 1);

  const xAt = (idx: number) => padL + (idx / total) * innerW;
  const yAt = (ratio: number) => padT + (1 - Math.min(1, Math.max(0, ratio))) * innerH;

  const expectedPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.expectedPct).toFixed(1)}`)
    .join(" ");

  // Actual curve ONLY drawn up to todayIdx!
  const actualSlice = sprint.todayIdx >= 0 ? points.slice(0, sprint.todayIdx + 1) : [];
  const actualPath = actualSlice
    .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.pct).toFixed(1)}`)
    .join(" ");

  const lastActual = actualSlice[actualSlice.length - 1];
  const maxSeconds = Math.max(1800, ...points.map((p) => p.seconds));

  return (
    <Panel
      title="节奏曲线"
      aside={<small className="sp-mono">实线至今日 · 虚线为应达</small>}
    >
      <div className="sp-curve-head">
        <div className="sp-seg-tabs" role="tablist" aria-label="选择线路曲线">
          <button
            type="button"
            className={filter === "overall" ? "active" : ""}
            onClick={() => onChangeFilter("overall")}
          >
            整体
          </button>
          {lines.map((l) => (
            <button
              key={l.id}
              type="button"
              className={filter === l.id ? "active" : ""}
              onClick={() => onChangeFilter(l.id)}
            >
              {l.kind === "main" ? `主 · ${l.title}` : (l.short ?? l.title)}
            </button>
          ))}
        </div>
      </div>

      <svg className="sp-curve-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="实际与应达节奏曲线">
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line
              x1={padL}
              x2={W - padR}
              y1={yAt(g)}
              y2={yAt(g)}
              stroke="var(--line-2)"
              strokeWidth="1"
            />
            <text
              x={padL - 6}
              y={yAt(g) + 3}
              textAnchor="end"
              fill="var(--text-4)"
              fontSize="10"
              fontFamily="var(--mono)"
            >
              {Math.round(g * 100)}%
            </text>
          </g>
        ))}

        {/* Practice duration background bars (side evidence) */}
        {points.map((p, i) => {
          if (i > sprint.todayIdx || p.seconds <= 0) return null;
          const bh = Math.max(2, (p.seconds / maxSeconds) * 28);
          return (
            <rect
              key={p.day}
              x={xAt(i) - 2}
              y={padT + innerH - bh}
              width="4"
              height={bh}
              rx="1.5"
              fill="var(--line-3)"
              opacity="0.7"
            >
              <title>{`${p.day} 推进台 ${fmtDuration(p.seconds)}`}</title>
            </rect>
          );
        })}

        {/* Today vertical marker */}
        {sprint.todayIdx >= 0 && sprint.todayIdx < points.length && (
          <line
            x1={xAt(sprint.todayIdx)}
            x2={xAt(sprint.todayIdx)}
            y1={padT}
            y2={padT + innerH}
            stroke="var(--line-3)"
            strokeDasharray="2 3"
          />
        )}

        {/* Expected dashed curve across full period */}
        {expectedPath && (
          <path
            d={expectedPath}
            fill="none"
            stroke="var(--text-3)"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}

        {/* Actual solid curve through todayIdx only */}
        {actualPath && (
          <path
            d={actualPath}
            fill="none"
            stroke="var(--text)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {lastActual && (
          <circle
            cx={xAt(lastActual.index)}
            cy={yAt(lastActual.pct)}
            r="4"
            fill="var(--text)"
            stroke="var(--surface)"
            strokeWidth="2"
          />
        )}

        <text
          x={padL}
          y={H - 6}
          fill="var(--text-4)"
          fontSize="10"
          fontFamily="var(--mono)"
        >
          {md(sprint.startDay)}
        </text>
        {sprint.todayIdx >= 0 && sprint.todayIdx < points.length && (
          <text
            x={xAt(sprint.todayIdx)}
            y={H - 6}
            textAnchor="middle"
            fill="var(--text-2)"
            fontSize="10"
            fontFamily="var(--mono)"
          >
            今日
          </text>
        )}
        <text
          x={W - padR}
          y={H - 6}
          textAnchor="end"
          fill="var(--text-4)"
          fontSize="10"
          fontFamily="var(--mono)"
        >
          {md(sprint.endDay)}
        </text>
      </svg>

      <div className="sp-curve-foot">
        <span>
          实际 {pctLabel(lastActual?.pct ?? 0)} · 应达{" "}
          {pctLabel(
            sprint.todayIdx >= 0 ? points[sprint.todayIdx]?.expectedPct ?? 0 : 0,
          )}
        </span>
        <span>底栏灰柱为推进台投入时长（旁证）</span>
      </div>
    </Panel>
  );
}

/* ─────────────────────────── History Metro Timeline Panel ─────────────────────────── */

function HistoryPanel({
  activeProjection,
  history,
  onOpenHistory,
}: {
  activeProjection: SprintProjection | undefined;
  history: HistorySummary[];
  onOpenHistory: (id: string) => void;
}) {
  const avgPct = history.length
    ? pctLabel(history.reduce((sum, h) => sum + h.ratio, 0) / history.length)
    : null;

  const activeMain = activeProjection?.lines.find((l) => l.kind === "main");
  const activeSidesCount =
    activeProjection?.lines.filter((l) => l.kind === "quantity").length ?? 0;
  const activeNodes = activeMain ? activeMain.stages.flatMap((s) => s.nodes) : [];

  function renderMini(doneCount: number, totalCount: number, curIdx: number) {
    const cap = Math.min(12, Math.max(2, totalCount));
    const scaledDone = totalCount > 0 ? Math.round((doneCount / totalCount) * cap) : 0;
    const pct = totalCount > 0 ? Math.min(100, (doneCount / totalCount) * 100) : 0;
    return (
      <div className="sp-mini" style={{ ["--p" as string]: `${pct.toFixed(1)}%` }}>
        {Array.from({ length: cap }, (_, i) => (
          <i
            key={i}
            className={
              i < scaledDone ? "on" : i === curIdx ? "cur" : ""
            }
          />
        ))}
      </div>
    );
  }

  return (
    <Panel
      title="已通车线路"
      aside={
        <small className="sp-mono">
          {history.length > 0 ? `${history.length} 期 · 平均到站 ${avgPct}` : "暂无往期"}
        </small>
      }
    >
      {!activeProjection && history.length === 0 ? (
        <Empty text="结束后的 Sprint 会沉淀在这里，串联成你的个人线路历史。" />
      ) : (
        <ol className="sp-hl">
          {activeProjection && (
            <li className="now">
              <span className="sp-hl-id">本期</span>
              <div className="sp-hl-body">
                <div className="sp-hl-top">
                  <b>{activeProjection.sprint.name}</b>
                  <small>
                    {activeProjection.sprint.phase === "upcoming"
                      ? "未开始"
                      : activeProjection.sprint.phase === "expired"
                        ? "已到期"
                        : `第 ${activeProjection.sprint.dayNo}/${activeProjection.sprint.totalDays} 天`}
                  </small>
                  <span className="sp-hl-pct">{pctLabel(activeProjection.overall.pct)}</span>
                </div>
                {renderMini(
                  activeMain?.stats.done ?? 0,
                  activeNodes.length,
                  activeMain?.stats.currentNodeId
                    ? Math.min(
                        11,
                        Math.floor(
                          (activeNodes.findIndex((n) => n.id === activeMain.stats.currentNodeId) /
                            Math.max(1, activeNodes.length)) *
                            Math.min(12, Math.max(2, activeNodes.length)),
                        ),
                      )
                    : -1,
                )}
                <span className="sp-hl-note">
                  {activeMain
                    ? `${activeMain.title} ${activeMain.stats.done}/${activeMain.stats.total} 站`
                    : "无主线"}
                  {activeSidesCount > 0 ? ` · ${activeSidesCount} 条副线并行` : ""}
                </span>
              </div>
            </li>
          )}

          {history.map((h, i) => {
            const nextStart =
              i === 0
                ? activeProjection?.sprint.startDay ?? null
                : history[i - 1].startDay;
            const prevEnd = h.closedDay;
            const gap = nextStart && prevEnd ? diffDays(prevEnd, nextStart) - 1 : null;
            const no = history.length - i;

            return (
              <React.Fragment key={h.id}>
                {gap !== null && (
                  <li className="xfer">
                    <span>
                      {gap > 0
                        ? `换乘 · 休整 ${gap} 天`
                        : gap === 0
                          ? "换乘 · 无缝衔接"
                          : "换乘 · 周期重叠"}
                    </span>
                  </li>
                )}
                <li>
                  <span className="sp-hl-id">S{String(no).padStart(2, "0")}</span>
                  <div className="sp-hl-body">
                    <button
                      type="button"
                      className="sp-hl-btn"
                      onClick={() => onOpenHistory(h.id)}
                    >
                      <div className="sp-hl-top">
                        <b>{h.name}</b>
                        <small>
                          {md(h.startDay)}–{h.closedDay ? md(h.closedDay) : "实际结束日未知"}
                          {h.status === "archived" ? " · 已归档" : ""}
                        </small>
                        <span className="sp-hl-pct">{pctLabel(h.ratio)}</span>
                      </div>
                      {renderMini(h.main?.done ?? 0, h.main?.total ?? 0, -1)}
                      <span className="sp-hl-note">
                        {h.main
                          ? `${h.main.title} ${h.main.done}/${h.main.total} 站`
                          : "无主线"}
                        {h.sides.length > 0 ? ` · ${h.sides.length} 条副线` : ""}
                        {h.practice.seconds > 0
                          ? ` · 同期投入 ${fmtDuration(h.practice.seconds)}`
                          : ""}
                        {h.result ? ` · ${h.result}` : ""}
                      </span>
                    </button>
                  </div>
                </li>
              </React.Fragment>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/* ─────────────────────────── Create Sprint Modal ─────────────────────────── */

function CreateSprintModal({
  defaultStartDay,
  domains,
  onClose,
  onCreated,
}: {
  defaultStartDay: string;
  domains: Entity<"domain">[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  usePortalModal(true, onClose);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [why, setWhy] = useState("");
  const [startDay, setStartDay] = useState(defaultStartDay);
  const [endDay, setEndDay] = useState(addDays(defaultStartDay, 41));
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const totalDays = startDay && endDay ? diffDays(startDay, endDay) + 1 : 0;
  const durationValid = totalDays >= 21 && totalDays <= 42;

  function toggleDomain(id: string) {
    setSelectedDomains((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError("");
    const cleanName = name.trim();
    const cleanGoal = goal.trim();
    if (!cleanName || !cleanGoal) {
      setError("请填写名称与阶段目标。");
      return;
    }
    if (!durationValid) {
      setError(`当前选择了 ${totalDays} 天，周期必须包含 21 到 42 天（3–6 周）。`);
      return;
    }
    setSaving(true);
    try {
      const id = await createSprint({
        name: cleanName,
        goal: cleanGoal,
        why: why.trim() || undefined,
        startDay,
        endDay,
        domains: selectedDomains,
      });
      onCreated(id);
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="sp-backdrop centered" onClick={onClose}>
      <div className="sp-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="创建 Sprint">
        <div className="sp-drawer-head">
          <h2>创建新一期 Sprint</h2>
          <button type="button" onClick={onClose}>关闭</button>
        </div>
        <form className="sp-drawer-body sp-form" onSubmit={(e) => void submit(e)}>
          {error && <div className="sp-banner error">{error}</div>}
          <label className="sp-field">
            <span>名称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：冬季 · 机器学习与英文输入"
              maxLength={160}
              autoFocus
            />
          </label>
          <label className="sp-field">
            <span>阶段目标</span>
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="3–6 周结束后要具体完成什么？"
              maxLength={4000}
            />
          </label>
          <label className="sp-field">
            <span>为什么做这期（可选）</span>
            <input
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              placeholder="写一句提醒自己的初衷"
              maxLength={4000}
            />
          </label>
          <div className="sp-row-2">
            <label className="sp-field">
              <span>发车日</span>
              <input
                type="date"
                value={startDay}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!next) return;
                  setStartDay(next);
                  const d = diffDays(next, endDay) + 1;
                  if (d < 21 || d > 42) setEndDay(addDays(next, 41));
                }}
              />
            </label>
            <label className="sp-field">
              <span>
                截止日
                <em className={`sp-mono ${durationValid ? "" : "sp-danger"}`}>
                  共 {totalDays} 天
                </em>
              </span>
              <input
                type="date"
                value={endDay}
                onChange={(e) => setEndDay(e.target.value)}
              />
            </label>
          </div>
          <div className="sp-chip-group">
            {[21, 28, 35, 42].map((daysLen) => (
              <button
                key={daysLen}
                type="button"
                className={`sp-chip${totalDays === daysLen ? " on" : ""}`}
                onClick={() => setEndDay(addDays(startDay, daysLen - 1))}
              >
                {daysLen} 天（{daysLen / 7} 周）
              </button>
            ))}
          </div>
          {domains.length > 0 && (
            <div className="sp-field">
              <span>关联领域（仅用于推进台计时旁证，可多选）</span>
              <div className="sp-chip-group">
                {domains.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`sp-chip${selectedDomains.includes(d.id) ? " on" : ""}`}
                    onClick={() => toggleDomain(d.id)}
                  >
                    {d.data.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <small>
            将一次创建整期、主线与空的第一阶段，不会添加任何假任务。创建后可在「调整线路」中添加主线节点与副线。
          </small>
          <div className="sp-drawer-foot" style={{ padding: "8px 0 0", borderTop: 0 }}>
            <button type="button" onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? "创建中…" : "创建 Sprint"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/* ─────────────────────────── Plan Editor Drawer ─────────────────────────── */

function PlanEditorDrawer({
  initialTab,
  focusStageId,
  projection,
  activeRawRow,
  entities,
  domains,
  onClose,
  onDeletedSprint,
}: {
  initialTab: "meta" | "main" | "sides";
  focusStageId: string | null;
  projection: SprintProjection;
  activeRawRow: AnyEntity;
  entities: AnyEntity[];
  domains: Entity<"domain">[];
  onClose: () => void;
  onDeletedSprint: () => void;
}) {
  usePortalModal(true, onClose);
  const [tab, setTab] = useState<"meta" | "main" | "sides">(initialTab);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const { sprint, lines } = projection;
  const main = lines.find((l) => l.kind === "main");
  const sides = lines.filter((l) => l.kind === "quantity");
  const hasCompletedNodes =
    main?.stages.some((st) => st.nodes.some((n) => n.completedDay != null)) ?? false;

  // Meta form
  const [name, setName] = useState(sprint.name);
  const [goal, setGoal] = useState(sprint.goal);
  const [why, setWhy] = useState(sprint.why ?? "");
  const [startDay, setStartDay] = useState(sprint.startDay);
  const [endDay, setEndDay] = useState(sprint.endDay);
  const [sprintDomains, setSprintDomains] = useState<string[]>(sprint.domains ?? []);
  const [savingMeta, setSavingMeta] = useState(false);

  // Main line form
  const [mainTitle, setMainTitle] = useState(main?.title ?? "主线");
  const [mainWeight, setMainWeight] = useState(String(main?.weight ?? 70));
  const [mainDomainId, setMainDomainId] = useState(main?.domainId ?? "");
  const [savingMain, setSavingMain] = useState(false);

  // Add Stage form
  const [newStageTitle, setNewStageTitle] = useState("");
  const [newStageNote, setNewStageNote] = useState("");

  // Edit Stage inline state
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editStageTitle, setEditStageTitle] = useState("");
  const [editStageNote, setEditStageNote] = useState("");

  // Per-stage Add Node drafts
  const [nodeDrafts, setNodeDrafts] = useState<
    Record<string, { title: string; planDay: string; meta: string }>
  >({});

  // Inline Node Editor state
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editNodeTitle, setEditNodeTitle] = useState("");
  const [editNodeDay, setEditNodeDay] = useState("1");
  const [editNodeMeta, setEditNodeMeta] = useState("");
  const [editNodeStageId, setEditNodeStageId] = useState("");

  // Drag & Drop state for nodes
  const [dragNode, setDragNode] = useState<{ id: string; stageId: string } | null>(null);

  // Side line add/edit form
  const [editingSideId, setEditingSideId] = useState<string | null>(null);
  const [sideTitle, setSideTitle] = useState("");
  const [sideUnit, setSideUnit] = useState("页");
  const [sideDaily, setSideDaily] = useState("1");
  const [sideTotal, setSideTotal] = useState("42");
  const [sideWeight, setSideWeight] = useState("10");
  const [sideDomainId, setSideDomainId] = useState("");
  const [sideMilestones, setSideMilestones] = useState<Array<{ value: string; label: string }>>([]);
  const [savingSide, setSavingSide] = useState(false);

  const metaTotalDays = startDay && endDay ? diffDays(startDay, endDay) + 1 : 0;

  function clearFeedback() {
    setError("");
    setNotice("");
  }

  function rawById(type: AnyEntity["type"], id: string): AnyEntity | undefined {
    return entities.find((e) => e.type === type && e.id === id && !e.deleted);
  }

  async function saveMeta(e: FormEvent) {
    e.preventDefault();
    clearFeedback();
    if (savingMeta) return;
    if (!name.trim() || !goal.trim()) {
      setError("请填写名称与阶段目标。");
      return;
    }
    if (metaTotalDays < 21 || metaTotalDays > 42) {
      setError(`周期必须包含 21 到 42 天（当前 ${metaTotalDays} 天）。`);
      return;
    }
    setSavingMeta(true);
    try {
      const next = {
        ...activeRawRow.data,
        name: name.trim(),
        goal: goal.trim(),
        why: why.trim() || undefined,
        startDay,
        endDay,
        domains: sprintDomains,
      };
      validateSprintEdit(activeRawRow as Entity<"sprint">, next as Entity<"sprint">["data"], entities);
      await saveEdit("sprint", activeRawRow.id, activeRawRow.data, next);
      setNotice("整期信息已保存。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSavingMeta(false);
    }
  }

  async function deleteSprint() {
    clearFeedback();
    if (lines.some((l) => l.kind !== "main" || l.stages.some((st) => st.nodes.length))) {
      setError("请先移走或删除节点和副线，或通过「复盘 / 结束」保留历史。");
      return;
    }
    const children = main
      ? [...main.stages.map((stage) => rawById("sprintStage", stage.id)), rawById("sprintLine", main.id)]
      : [];
    if (children.length >= 40) {
      setError("空阶段过多，请先移除部分空阶段。");
      return;
    }
    if (!window.confirm("确定将本期及空主线、空阶段一起移入回收站？")) return;
    try {
      if (!children.length) await remove(activeRawRow);
      else await enqueueTogether([...children, activeRawRow].map((row) => {
        if (!row) throw Error("记录已变化，请刷新后重试。");
        return { type: row.type, id: row.id, action: "delete", baseVersion: row.version };
      }));
      onDeletedSprint();
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function saveMainLine(e: FormEvent) {
    e.preventDefault();
    clearFeedback();
    if (!main || savingMain) return;
    const raw = rawById("sprintLine", main.id);
    if (!raw) return;
    const weight = Number(mainWeight);
    if (weight > 1e12) return setError("权重不能超过 1 万亿。");
    if (!mainTitle.trim() || !Number.isFinite(weight) || weight < 0) {
      setError("请填写主线名称与有效权重（>= 0）。");
      return;
    }
    setSavingMain(true);
    try {
      await saveEdit("sprintLine", raw.id, raw.data, {
        ...raw.data,
        title: mainTitle.trim(),
        weight,
        domainId: mainDomainId || undefined,
      });
      setNotice("主线设置已保存。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSavingMain(false);
    }
  }

  async function addStage(e: FormEvent) {
    e.preventDefault();
    clearFeedback();
    if (!main || !newStageTitle.trim()) return;
    try {
      await put("sprintStage", {
        lineId: main.id,
        title: newStageTitle.trim(),
        note: newStageNote.trim() || undefined,
        order: nextOrder(main.stages),
      });
      setNewStageTitle("");
      setNewStageNote("");
      setNotice("已添加新阶段。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function saveStageEdit(stageId: string) {
    clearFeedback();
    const raw = rawById("sprintStage", stageId);
    if (!raw || !editStageTitle.trim()) return;
    try {
      await saveEdit("sprintStage", raw.id, raw.data, {
        ...raw.data,
        title: editStageTitle.trim(),
        note: editStageNote.trim() || undefined,
      });
      setEditingStageId(null);
      setNotice("阶段已更新。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function deleteStage(stageId: string, nodeCount: number) {
    clearFeedback();
    if (nodeCount > 0) {
      setError(`该阶段下仍有 ${nodeCount} 个节点，请先移走或删除节点后再删除阶段。`);
      return;
    }
    const raw = rawById("sprintStage", stageId);
    if (!raw) return;
    try {
      await remove(raw);
      setNotice("已删除空阶段。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function moveStage(stageId: string, delta: -1 | 1) {
    clearFeedback();
    if (!main) return;
    const rawStages = main.stages
      .map((s) => rawById("sprintStage", s.id))
      .filter((r): r is AnyEntity => Boolean(r));
    const idx = rawStages.findIndex((r) => r.id === stageId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= rawStages.length) return;
    const ordered = [...rawStages];
    [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
    try {
      await sortSprintRows(ordered);
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function addNodeToStage(stageId: string, e: FormEvent) {
    e.preventDefault();
    clearFeedback();
    const draft = nodeDrafts[stageId] ?? { title: "", planDay: "1", meta: "" };
    const cleanTitle = draft.title.trim();
    const dayNum = Number(draft.planDay);
    if (!cleanTitle) {
      setError("请填写节点标题。");
      return;
    }
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > sprint.totalDays) {
      setError(`计划日必须在第 1 天到第 ${sprint.totalDays} 天之间。`);
      return;
    }
    const stage = main?.stages.find((s) => s.id === stageId);
    try {
      await put("sprintNode", {
        stageId,
        title: cleanTitle,
        meta: draft.meta.trim() || undefined,
        planDay: dayNum - 1,
        order: nextOrder(stage?.nodes ?? []),
      });
      setNodeDrafts((prev) => ({
        ...prev,
        [stageId]: { title: "", planDay: String(Math.min(sprint.totalDays, dayNum + 1)), meta: "" },
      }));
      setNotice("已添加节点。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function saveNodeEdit(nodeId: string, oldStageId: string) {
    clearFeedback();
    const raw = rawById("sprintNode", nodeId);
    if (!raw) return;
    const dayNum = Number(editNodeDay);
    if (!editNodeTitle.trim()) {
      setError("请填写节点标题。");
      return;
    }
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > sprint.totalDays) {
      setError(`计划日必须在第 1 天到第 ${sprint.totalDays} 天之间。`);
      return;
    }
    try {
      const targetStage = editNodeStageId || oldStageId;
      const destination = main?.stages.find((st) => st.id === targetStage);
      if (!destination) throw Error("该阶段已移除，请重新选择。");
      await saveEdit("sprintNode", raw.id, raw.data, {
        ...raw.data,
        stageId: targetStage,
        ...(targetStage !== oldStageId ? { order: nextOrder(destination.nodes) } : {}),
        title: editNodeTitle.trim(),
        meta: editNodeMeta.trim() || undefined,
        planDay: dayNum - 1,
      });
      setEditingNodeId(null);
      setNotice("节点已更新。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function moveNode(stageId: string, nodeId: string, delta: -1 | 1) {
    clearFeedback();
    const stage = main?.stages.find((s) => s.id === stageId);
    if (!stage) return;
    const rawNodes = stage.nodes
      .map((n) => rawById("sprintNode", n.id))
      .filter((r): r is AnyEntity => Boolean(r));
    const idx = rawNodes.findIndex((r) => r.id === nodeId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= rawNodes.length) return;
    const ordered = [...rawNodes];
    [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
    try {
      await sortSprintRows(ordered);
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function handleDropOnNode(targetStageId: string, targetNodeId?: string) {
    if (!dragNode || !main || targetNodeId === dragNode.id) return;
    clearFeedback();
    const draggedRaw = rawById("sprintNode", dragNode.id);
    if (!draggedRaw) {
      setDragNode(null);
      return;
    }
    const targetStage = main.stages.find((s) => s.id === targetStageId);
    if (!targetStage) {
      setDragNode(null);
      return;
    }
    const targetRawNodes = targetStage.nodes
      .map((n) => rawById("sprintNode", n.id))
      .filter((r): r is AnyEntity => r != null && r.id !== draggedRaw.id);

    let insertAt = targetRawNodes.length;
    if (targetNodeId) {
      const found = targetRawNodes.findIndex((r) => r.id === targetNodeId);
      if (found >= 0) insertAt = found;
    }
    targetRawNodes.splice(insertAt, 0, draggedRaw);
    setDragNode(null);
    try {
      await sortSprintRows(
        targetRawNodes,
        dragNode.stageId !== targetStageId ? targetStageId : undefined,
      );
      setNotice("节点顺序已更新。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function deleteNode(nodeId: string) {
    clearFeedback();
    const raw = rawById("sprintNode", nodeId);
    if (!raw) return;
    try {
      await remove(raw);
      setNotice("节点已移入回收站。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  function startEditSide(line: ProjectedLine) {
    clearFeedback();
    setEditingSideId(line.id);
    setSideTitle(line.title);
    setSideUnit(line.unit);
    setSideDaily(String(line.daily ?? 1));
    setSideTotal(String(line.total));
    setSideWeight(String(line.weight));
    setSideDomainId(line.domainId ?? "");
    setSideMilestones(
      line.milestones.map((m) => ({ value: String(m.value), label: m.label })),
    );
  }

  function resetSideForm() {
    setEditingSideId(null);
    setSideTitle("");
    setSideUnit("页");
    setSideDaily("1");
    setSideTotal("42");
    setSideWeight("10");
    setSideDomainId("");
    setSideMilestones([]);
  }

  async function submitSideForm(e: FormEvent) {
    e.preventDefault();
    clearFeedback();
    if (savingSide) return;
    const cleanTitle = sideTitle.trim();
    const total = Number(sideTotal);
    const daily = Number(sideDaily);
    const weight = Number(sideWeight);
    if (Math.max(weight, total, daily) > 1e12) return setError("数值不能超过 1 万亿。");
    if (!cleanTitle) {
      setError("请填写副线名称。");
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setError("总量必须为大于 0 的数字（支持小数）。");
      return;
    }
    if (!Number.isFinite(daily) || daily <= 0) {
      setError("每日定量必须为大于 0 的数字（支持小数）。");
      return;
    }
    if (!Number.isFinite(weight) || weight < 0) {
      setError("权重必须为大于等于 0 的数字。");
      return;
    }

    const nonEmptyMs = sideMilestones.filter((m) => m.value.trim() || m.label.trim());
    if (nonEmptyMs.length > 1000 || nonEmptyMs.some((m) => m.label.trim().length > 2000))
      return setError("最多 1000 个里程碑，每个标签限 2000 字。");
    const msValues: string[] = [];
    const msLabels: string[] = [];
    let prev = 0;
    for (const m of nonEmptyMs) {
      const v = Number(m.value.trim());
      const lbl = m.label.trim();
      if (!Number.isFinite(v) || v <= prev || v > total || !lbl) {
        setError("里程碑数值需为正数、严格递增且不超过总量，且每项都需填写标签。");
        return;
      }
      prev = v;
      msValues.push(String(v));
      msLabels.push(lbl);
    }

    setSavingSide(true);
    try {
      const cleanShort = cleanTitle.slice(0, 120);
      if (editingSideId) {
        const raw = rawById("sprintLine", editingSideId);
        if (!raw) throw Error("未找到原副线记录。");
        await saveEdit("sprintLine", raw.id, raw.data, {
          ...raw.data,
          title: cleanTitle,
          short: cleanShort,
          unit: sideUnit.trim() || "次",
          total,
          daily,
          weight,
          domainId: sideDomainId || undefined,
          milestoneValues: msValues.length ? msValues : undefined,
          milestoneLabels: msLabels.length ? msLabels : undefined,
        });
        setNotice("副线已更新。");
        resetSideForm();
      } else {
        await put("sprintLine", {
          sprintId: sprint.id,
          kind: "quantity",
          title: cleanTitle,
          short: cleanShort,
          unit: sideUnit.trim() || "次",
          total,
          daily,
          weight,
          order: nextOrder(sides),
          domainId: sideDomainId || undefined,
          milestoneValues: msValues.length ? msValues : undefined,
          milestoneLabels: msLabels.length ? msLabels : undefined,
        });
        setNotice("已新增副线。");
        resetSideForm();
      }
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSavingSide(false);
    }
  }

  async function moveSide(lineId: string, delta: -1 | 1) {
    clearFeedback();
    const rawSides = sides
      .map((s) => rawById("sprintLine", s.id))
      .filter((r): r is AnyEntity => Boolean(r));
    const idx = rawSides.findIndex((r) => r.id === lineId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= rawSides.length) return;
    const ordered = [...rawSides];
    [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
    try {
      await sortSprintRows(ordered);
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function deleteSide(line: ProjectedLine) {
    clearFeedback();
    const liveEntries = entities.filter(
      (e) => e.type === "sprintEntry" && !e.deleted && e.data.lineId === line.id,
    );
    if (liveEntries.length > 0) {
      setError(
        `该副线已有 ${liveEntries.length} 条打卡记录，请先在下方删除这些打卡记录后再删除副线。`,
      );
      return;
    }
    const raw = rawById("sprintLine", line.id);
    if (!raw) return;
    try {
      await remove(raw);
      if (editingSideId === line.id) resetSideForm();
      setNotice("已删除副线。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  async function deleteEntry(entryId: string) {
    clearFeedback();
    const raw = rawById("sprintEntry", entryId);
    if (!raw) return;
    try {
      await remove(raw);
      setNotice("已删除该日打卡记录。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    }
  }

  return createPortal(
    <div className="sp-backdrop" onClick={onClose}>
      <div
        className="sp-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="调整 Sprint 线路"
      >
        <div className="sp-drawer-head">
          <h2>调整线路 · {sprint.name}</h2>
          <button type="button" onClick={onClose}>完成</button>
        </div>

        <div className="sp-drawer-tabs">
          <div className="sp-seg-tabs">
            <button
              type="button"
              className={tab === "main" ? "active" : ""}
              onClick={() => {
                clearFeedback();
                setTab("main");
              }}
            >
              主线与阶段节点
            </button>
            <button
              type="button"
              className={tab === "sides" ? "active" : ""}
              onClick={() => {
                clearFeedback();
                setTab("sides");
              }}
            >
              每日定量副线 ({sides.length})
            </button>
            <button
              type="button"
              className={tab === "meta" ? "active" : ""}
              onClick={() => {
                clearFeedback();
                setTab("meta");
              }}
            >
              整期设置
            </button>
          </div>
        </div>

        <div className="sp-drawer-body">
          {error && <div className="sp-banner error" role="alert">{error}</div>}
          {notice && <div className="sp-banner">{notice}</div>}

          {/* TAB 1: META */}
          {tab === "meta" && (
            <form className="sp-form" onSubmit={(e) => void saveMeta(e)}>
              <label className="sp-field">
                <span>名称</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
              </label>
              <label className="sp-field">
                <span>阶段目标</span>
                <textarea value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={4000} />
              </label>
              <label className="sp-field">
                <span>初衷（可选）</span>
                <input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={4000} />
              </label>
              <div className="sp-row-2">
                <label className="sp-field">
                  <span>
                    发车日
                    {hasCompletedNodes && <em>已有完成节点，已锁定</em>}
                  </span>
                  <input
                    type="date"
                    value={startDay}
                    disabled={hasCompletedNodes}
                    onChange={(e) => setStartDay(e.target.value)}
                  />
                </label>
                <label className="sp-field">
                  <span>
                    截止日
                    <em className={`sp-mono ${metaTotalDays >= 21 && metaTotalDays <= 42 ? "" : "sp-danger"}`}>
                      共 {metaTotalDays} 天
                    </em>
                  </span>
                  <input
                    type="date"
                    value={endDay}
                    onChange={(e) => setEndDay(e.target.value)}
                  />
                </label>
              </div>
              {domains.length > 0 && (
                <div className="sp-field">
                  <span>关联领域（推进台计时旁证）</span>
                  <div className="sp-chip-group">
                    {domains.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`sp-chip${sprintDomains.includes(d.id) ? " on" : ""}`}
                        onClick={() =>
                          setSprintDomains((prev) =>
                            prev.includes(d.id)
                              ? prev.filter((x) => x !== d.id)
                              : [...prev, d.id],
                          )
                        }
                      >
                        {d.data.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <button type="submit" className="primary" disabled={savingMeta}>
                  {savingMeta ? "保存中…" : "保存整期设置"}
                </button>
              </div>

              <div className="sp-edit-card" style={{ marginTop: 12 }}>
                <div className="sp-edit-card-head">
                  <b>取消或删除本期</b>
                  <button
                    type="button"
                    className="sp-danger-btn"
                    onClick={() => void deleteSprint()}
                  >
                    删除空 Sprint
                  </button>
                </div>
                <small>
                  没有节点和副线时，空主线与空阶段会随本期一同移入回收站。长期历史建议优先通过「复盘 / 结束」归档保留。
                </small>
              </div>
            </form>
          )}

          {/* TAB 2: MAIN LINE + STAGES + NODES */}
          {tab === "main" && (
            <>
              {main ? (
                <form className="sp-edit-card" onSubmit={(e) => void saveMainLine(e)}>
                  <div className="sp-edit-card-head">
                    <b>主线设置</b>
                    <small className="sp-mono">
                      共 {main.stages.length} 个阶段 · {main.stats.total} 个节点
                    </small>
                  </div>
                  <div className="sp-row-3">
                    <label className="sp-field">
                      <span>主线名称</span>
                      <input
                        value={mainTitle}
                        onChange={(e) => setMainTitle(e.target.value)}
                        maxLength={200}
                      />
                    </label>
                    <label className="sp-field">
                      <span>权重</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={mainWeight}
                        onChange={(e) => setMainWeight(e.target.value)}
                      />
                    </label>
                    <label className="sp-field">
                      <span>关联领域</span>
                      <select
                        value={mainDomainId}
                        onChange={(e) => setMainDomainId(e.target.value)}
                      >
                        <option value="">不绑定</option>
                        {domains.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.data.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div>
                    <button type="submit" disabled={savingMain}>
                      {savingMain ? "保存中…" : "保存主线设置"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="sp-banner">
                  <span>本期缺少主线，请回到主界面点击「补建主线」。</span>
                </div>
              )}

              {main && (
                <>
                  {main.stages.map((stage, stageIdx) => {
                    const draft = nodeDrafts[stage.id] ?? {
                      title: "",
                      planDay: String(Math.min(sprint.totalDays, Math.max(1, sprint.dayNo))),
                      meta: "",
                    };
                    const isFocusedStage = focusStageId === stage.id;
                    return (
                      <div
                        className="sp-edit-card"
                        key={stage.id}
                        style={
                          isFocusedStage
                            ? { borderColor: "var(--text-3)" }
                            : undefined
                        }
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          if ((e.target as HTMLElement).closest(".sp-node-item")) return;
                          void handleDropOnNode(stage.id);
                        }}
                      >
                        {editingStageId === stage.id ? (
                          <div className="sp-form">
                            <div className="sp-row-2">
                              <label className="sp-field">
                                <span>阶段名称</span>
                                <input
                                  value={editStageTitle}
                                  onChange={(e) => setEditStageTitle(e.target.value)}
                                  maxLength={200}
                                />
                              </label>
                              <label className="sp-field">
                                <span>阶段说明（可选）</span>
                                <input
                                  value={editStageNote}
                                  onChange={(e) => setEditStageNote(e.target.value)}
                                  maxLength={400}
                                />
                              </label>
                            </div>
                            <div className="sp-leg-quick">
                              <button
                                type="button"
                                className="primary sp-mini-btn"
                                onClick={() => void saveStageEdit(stage.id)}
                              >
                                保存阶段
                              </button>
                              <button
                                type="button"
                                className="sp-mini-btn"
                                onClick={() => setEditingStageId(null)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="sp-edit-card-head">
                            <div>
                              <b>
                                {stage.title}{" "}
                                <small className="sp-mono">
                                  ({stage.done}/{stage.total})
                                </small>
                              </b>
                              {stage.note && (
                                <small style={{ display: "block" }}>{stage.note}</small>
                              )}
                            </div>
                            <div className="sp-node-item-ops">
                              <button
                                type="button"
                                className="sp-mini-btn"
                                disabled={stageIdx === 0}
                                onClick={() => void moveStage(stage.id, -1)}
                                aria-label={`上移阶段 ${stage.title}`}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="sp-mini-btn"
                                disabled={stageIdx === main.stages.length - 1}
                                onClick={() => void moveStage(stage.id, 1)}
                                aria-label={`下移阶段 ${stage.title}`}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="sp-mini-btn"
                                onClick={() => {
                                  setEditingStageId(stage.id);
                                  setEditStageTitle(stage.title);
                                  setEditStageNote(stage.note ?? "");
                                }}
                              >
                                改名
                              </button>
                              <button
                                type="button"
                                className="sp-mini-btn sp-danger-btn"
                                onClick={() => void deleteStage(stage.id, stage.nodes.length)}
                              >
                                删除阶段
                              </button>
                            </div>
                          </div>
                        )}

                        {stage.nodes.length === 0 ? (
                          <small>该阶段暂无节点，请在下方添加真实任务（支持从其他阶段拖拽节点过来）。</small>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {stage.nodes.map((node, ni) => (
                              <div
                                key={node.id}
                                className={`sp-node-item${dragNode?.id === node.id ? " dragging" : ""}`}
                                draggable={editingNodeId !== node.id}
                                onDragStart={() =>
                                  setDragNode({ id: node.id, stageId: stage.id })
                                }
                                onDragEnd={() => setDragNode(null)}
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                  e.stopPropagation();
                                  void handleDropOnNode(stage.id, node.id);
                                }}
                              >
                                {editingNodeId === node.id ? (
                                  <div className="sp-form" style={{ width: "100%" }}>
                                    <div className="sp-row-2">
                                      <label className="sp-field">
                                        <span>节点标题</span>
                                        <input
                                          value={editNodeTitle}
                                          onChange={(e) => setEditNodeTitle(e.target.value)}
                                          maxLength={300}
                                        />
                                      </label>
                                      <label className="sp-field">
                                        <span>所属阶段</span>
                                        <select
                                          value={editNodeStageId}
                                          onChange={(e) => setEditNodeStageId(e.target.value)}
                                        >
                                          {main.stages.map((st) => (
                                            <option key={st.id} value={st.id}>
                                              {st.title}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    </div>
                                    <div className="sp-row-2">
                                      <label className="sp-field">
                                        <span>计划第几天（1–{sprint.totalDays}）</span>
                                        <input
                                          type="number"
                                          min="1"
                                          max={sprint.totalDays}
                                          value={editNodeDay}
                                          onChange={(e) => setEditNodeDay(e.target.value)}
                                        />
                                      </label>
                                      <label className="sp-field">
                                        <span>补充说明（可选）</span>
                                        <input
                                          value={editNodeMeta}
                                          onChange={(e) => setEditNodeMeta(e.target.value)}
                                          maxLength={1000}
                                        />
                                      </label>
                                    </div>
                                    <div className="sp-leg-quick">
                                      <button
                                        type="button"
                                        className="primary sp-mini-btn"
                                        onClick={() => void saveNodeEdit(node.id, stage.id)}
                                      >
                                        保存节点
                                      </button>
                                      <button
                                        type="button"
                                        className="sp-mini-btn"
                                        onClick={() => setEditingNodeId(null)}
                                      >
                                        取消
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    <div className="sp-node-item-main">
                                      <strong>
                                        {node.completed ? "✓ " : ""}
                                        {node.title}
                                      </strong>
                                      <small className="sp-mono">
                                        计划第 {node.planDay + 1} 天（{md(node.plan)}）
                                        {node.meta ? ` · ${node.meta}` : ""}
                                      </small>
                                    </div>
                                    <div className="sp-node-item-ops">
                                      <button
                                        type="button"
                                        className="sp-mini-btn"
                                        disabled={ni === 0}
                                        onClick={() => void moveNode(stage.id, node.id, -1)}
                                        aria-label={`上移节点 ${node.title}`}
                                      >
                                        ↑
                                      </button>
                                      <button
                                        type="button"
                                        className="sp-mini-btn"
                                        disabled={ni === stage.nodes.length - 1}
                                        onClick={() => void moveNode(stage.id, node.id, 1)}
                                        aria-label={`下移节点 ${node.title}`}
                                      >
                                        ↓
                                      </button>
                                      <button
                                        type="button"
                                        className="sp-mini-btn"
                                        onClick={() => {
                                          setEditingNodeId(node.id);
                                          setEditNodeTitle(node.title);
                                          setEditNodeDay(String(node.planDay + 1));
                                          setEditNodeMeta(node.meta ?? "");
                                          setEditNodeStageId(stage.id);
                                        }}
                                      >
                                        编辑
                                      </button>
                                      <button
                                        type="button"
                                        className="sp-mini-btn sp-danger-btn"
                                        onClick={() => void deleteNode(node.id)}
                                      >
                                        删
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        <form
                          className="sp-inline-add"
                          onSubmit={(e) => void addNodeToStage(stage.id, e)}
                        >
                          <input
                            value={draft.title}
                            onChange={(e) =>
                              setNodeDrafts((prev) => ({
                                ...prev,
                                [stage.id]: { ...draft, title: e.target.value },
                              }))
                            }
                            placeholder="新节点标题，例如：完成第 1 章实验"
                            maxLength={300}
                          />
                          <input
                            type="number"
                            min="1"
                            max={sprint.totalDays}
                            value={draft.planDay}
                            onChange={(e) =>
                              setNodeDrafts((prev) => ({
                                ...prev,
                                [stage.id]: { ...draft, planDay: e.target.value },
                              }))
                            }
                            title="计划第几天"
                            aria-label="计划第几天"
                          />
                          <input
                            value={draft.meta}
                            onChange={(e) =>
                              setNodeDrafts((prev) => ({
                                ...prev,
                                [stage.id]: { ...draft, meta: e.target.value },
                              }))
                            }
                            placeholder="备注（可选）"
                            maxLength={1000}
                          />
                          <button type="submit" className="sp-mini-btn primary">
                            + 加节点
                          </button>
                        </form>
                      </div>
                    );
                  })}

                  <form className="sp-edit-card" onSubmit={(e) => void addStage(e)}>
                    <b>新增阶段</b>
                    <div className="sp-row-2">
                      <label className="sp-field">
                        <span>阶段名称</span>
                        <input
                          value={newStageTitle}
                          onChange={(e) => setNewStageTitle(e.target.value)}
                          placeholder="例如：第二阶段 · 手写复现"
                          maxLength={200}
                        />
                      </label>
                      <label className="sp-field">
                        <span>说明（可选）</span>
                        <input
                          value={newStageNote}
                          onChange={(e) => setNewStageNote(e.target.value)}
                          placeholder="例如：第 3–4 周"
                          maxLength={400}
                        />
                      </label>
                    </div>
                    <div>
                      <button type="submit" disabled={!newStageTitle.trim()}>
                        + 添加阶段
                      </button>
                    </div>
                  </form>
                </>
              )}
            </>
          )}

          {/* TAB 3: QUANTITY SIDE LINES */}
          {tab === "sides" && (
            <>
              <form className="sp-edit-card" onSubmit={(e) => void submitSideForm(e)}>
                <div className="sp-edit-card-head">
                  <b>{editingSideId ? "编辑副线" : "新增每日定量副线"}</b>
                  {editingSideId && (
                    <button type="button" className="sp-mini-btn" onClick={resetSideForm}>
                      取消编辑
                    </button>
                  )}
                </div>
                <div className="sp-row-2">
                  <label className="sp-field">
                    <span>副线名称（同步作为短名）</span>
                    <input
                      value={sideTitle}
                      onChange={(e) => setSideTitle(e.target.value)}
                      placeholder="例如：英文原版书阅读"
                      maxLength={200}
                    />
                  </label>
                  <label className="sp-field">
                    <span>关联领域（可选）</span>
                    <select
                      value={sideDomainId}
                      onChange={(e) => setSideDomainId(e.target.value)}
                    >
                      <option value="">不绑定</option>
                      {domains.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.data.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="sp-row-3">
                  {(() => {
                    const unitLocked =
                      Boolean(editingSideId) &&
                      entities.some(
                        (e) =>
                          e.type === "sprintEntry" &&
                          !e.deleted &&
                          e.data.lineId === editingSideId,
                      );
                    return (
                      <label className="sp-field">
                        <span>
                          单位
                          {unitLocked && <em>已有打卡，已锁定</em>}
                        </span>
                        <input
                          value={sideUnit}
                          disabled={unitLocked}
                          onChange={(e) => setSideUnit(e.target.value)}
                          placeholder="页 / 分钟 / 词"
                          maxLength={40}
                        />
                      </label>
                    );
                  })()}
                  <label className="sp-field">
                    <span>每日定量（支持小数）</span>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={sideDaily}
                      onChange={(e) => setSideDaily(e.target.value)}
                    />
                  </label>
                  <label className="sp-field">
                    <span>总目标量（支持小数）</span>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={sideTotal}
                      onChange={(e) => setSideTotal(e.target.value)}
                    />
                  </label>
                </div>
                <div className="sp-row-2">
                  <label className="sp-field">
                    <span>权重</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={sideWeight}
                      onChange={(e) => setSideWeight(e.target.value)}
                    />
                  </label>
                </div>

                {/* Milestones */}
                <div className="sp-field">
                  <span>
                    里程碑站点（可选，按累计量递增）
                    <button
                      type="button"
                      className="sp-mini-btn"
                      onClick={() =>
                        setSideMilestones((prev) => [...prev, { value: "", label: "" }])
                      }
                    >
                      + 加里程碑
                    </button>
                  </span>
                  {sideMilestones.map((m, idx) => (
                    <div className="sp-milestone-row" key={idx}>
                      <input
                        type="number"
                        step="any"
                        placeholder="累计值"
                        value={m.value}
                        onChange={(e) =>
                          setSideMilestones((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, value: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <input
                        placeholder="站点标签，如 Ch.1"
                        value={m.label}
                        onChange={(e) =>
                          setSideMilestones((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, label: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="sp-mini-btn sp-danger-btn"
                        onClick={() =>
                          setSideMilestones((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        删
                      </button>
                    </div>
                  ))}
                </div>

                <div>
                  <button type="submit" className="primary" disabled={savingSide}>
                    {savingSide ? "保存中…" : editingSideId ? "保存副线修改" : "+ 添加副线"}
                  </button>
                </div>
              </form>

              {sides.map((line, idx) => {
                const liveEntries = entities
                  .filter(
                    (e) =>
                      e.type === "sprintEntry" && !e.deleted && e.data.lineId === line.id,
                  )
                  .sort((a, b) => String(b.data.day).localeCompare(String(a.data.day)));

                return (
                  <div className="sp-edit-card" key={line.id}>
                    <div className="sp-edit-card-head">
                      <div>
                        <b>{line.title}</b>
                        <small style={{ display: "block" }} className="sp-mono">
                          每日 {fmtNum(line.daily ?? 0)} {line.unit} · 总量 {fmtNum(line.total)}{" "}
                          {line.unit} · 权重 {line.weight} · 已达 {fmtNum(line.stats.done)}
                        </small>
                      </div>
                      <div className="sp-node-item-ops">
                        <button
                          type="button"
                          className="sp-mini-btn"
                          disabled={idx === 0}
                          onClick={() => void moveSide(line.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="sp-mini-btn"
                          disabled={idx === sides.length - 1}
                          onClick={() => void moveSide(line.id, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="sp-mini-btn"
                          onClick={() => startEditSide(line)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="sp-mini-btn sp-danger-btn"
                          onClick={() => void deleteSide(line)}
                        >
                          删除
                        </button>
                      </div>
                    </div>

                    {liveEntries.length > 0 && (
                      <details>
                        <summary style={{ cursor: "pointer", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                          已记录 {liveEntries.length} 天打卡（展开可逐条删除）
                        </summary>
                        <div className="sp-entry-list" style={{ marginTop: 8 }}>
                          {liveEntries.map((entry) => (
                            <div className="sp-entry-row" key={entry.id}>
                              <span className="sp-mono">
                                {String(entry.data.day)} · {fmtNum(Number(entry.data.amount ?? 0))}{" "}
                                {line.unit}
                                {entry.data.note ? ` · ${String(entry.data.note)}` : ""}
                              </span>
                              <button
                                type="button"
                                className="sp-mini-btn sp-danger-btn"
                                onClick={() => void deleteEntry(entry.id)}
                              >
                                删除
                              </button>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ─────────────────────────── Side Entry / Backfill / Decimal / Note Modal ─────────────────────────── */

function SideEntryModal({
  projection,
  line,
  allSides,
  todayDay,
  onSwitchLine,
  onClose,
}: {
  projection: SprintProjection;
  line: ProjectedLine;
  allSides: ProjectedLine[];
  todayDay: string;
  onSwitchLine: (id: string) => void;
  onClose: () => void;
}) {
  usePortalModal(true, onClose);
  const { sprint } = projection;
  const maxDay = todayDay < sprint.endDay ? todayDay : sprint.endDay;
  const [selectedDay, setSelectedDay] = useState(
    maxDay >= sprint.startDay ? maxDay : sprint.startDay,
  );

  const existing = line.entries.find((e) => e.day === selectedDay);
  const [amountStr, setAmountStr] = useState(
    existing ? String(existing.amount) : "",
  );
  const [note, setNote] = useState(existing?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [original, setOriginal] = useState(existing ?? null);
  const [originalUnit, setOriginalUnit] = useState(line.unit);
  // A timer tick or an unrelated sync rebuilds entries. Reload only on deliberate navigation.
  function chooseDay(nextDay: string) {
    if (nextDay === selectedDay || saving) return;
    const found = line.entries.find((e) => e.day === nextDay);
    setSelectedDay(nextDay);
    setOriginal(found ?? null);
    setOriginalUnit(line.unit);
    setAmountStr(found ? String(found.amount) : "");
    setNote(found?.note ?? "");
    setError("");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError("");
    if (line.unit !== originalUnit) {
      setError("这条副线的单位已变化，草稿已保留。请核对后重新打开。");
      return;
    }
    const val = Number(amountStr);
    if (amountStr.trim() === "" || !Number.isFinite(val) || val < 0) {
      setError("请输入大于等于 0 的数值（支持小数）。");
      return;
    }
    if (selectedDay < sprint.startDay || selectedDay > sprint.endDay) {
      setError(`日期必须在 ${sprint.startDay} 至 ${sprint.endDay} 之间。`);
      return;
    }
    if (selectedDay > todayDay) {
      setError("不能提前填写未来日期的完成记录。");
      return;
    }
    setSaving(true);
    try {
      await setSprintAmount(projection, line.id, val, selectedDay, note.trim(), original);
      onClose();
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="sp-backdrop centered" onClick={onClose}>
      <div
        className="sp-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="副线打卡与补记"
      >
        <div className="sp-drawer-head">
          <h2>精确录入 / 补记 · {line.short ?? line.title}</h2>
          <button type="button" onClick={onClose}>关闭</button>
        </div>

        <form className="sp-drawer-body sp-form" onSubmit={(e) => void save(e)}>
          {error && <div className="sp-banner error" role="alert">{error}</div>}

          {allSides.length > 1 && (
            <div className="sp-seg-tabs">
              {allSides.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={s.id === line.id ? "active" : ""}
                  onClick={() => onSwitchLine(s.id)}
                >
                  {s.short ?? s.title}
                </button>
              ))}
            </div>
          )}

          <div className="sp-row-2">
            <label className="sp-field">
              <span>日期（支持补记本期往日）</span>
              <input
                type="date"
                value={selectedDay}
                min={sprint.startDay}
                max={maxDay}
                onChange={(e) => e.target.value && chooseDay(e.target.value)}
              />
            </label>
            <label className="sp-field">
              <span>当日总量（{line.unit}，支持小数）</span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder={`每日定量 ${fmtNum(line.daily ?? 0)}`}
                autoFocus
              />
            </label>
          </div>

          <label className="sp-field">
            <span>备注（可选）</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：读完第 3 章，做了 2 页批注"
              maxLength={2000}
            />
          </label>

          {line.entries.length > 0 && (
            <div className="sp-field">
              <span>本期已有记录（点按快速切换日期）</span>
              <div className="sp-entry-list">
                {[...line.entries].reverse().map((en) => (
                  <button
                    key={en.id}
                    type="button"
                    className="sp-entry-row"
                    style={{
                      width: "100%",
                      height: "auto",
                      borderColor: en.day === selectedDay ? "var(--text-3)" : undefined,
                    }}
                    onClick={() => chooseDay(en.day)}
                  >
                    <span className="sp-mono">
                      {en.day} · {fmtNum(en.amount)} {line.unit}
                    </span>
                    <small style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                      {en.note || "无备注"}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="sp-drawer-foot" style={{ padding: "8px 0 0", borderTop: 0 }}>
            <button type="button" onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? "保存中…" : "保存记录"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/* ─────────────────────────── Finish & Rollover Modal ─────────────────────────── */

function FinishAndRolloverModal({
  projection,
  activeRawRow,
  day,
  domains,
  onClose,
  onDone,
}: {
  projection: SprintProjection;
  activeRawRow: AnyEntity;
  day: string;
  domains: Entity<"domain">[];
  onClose: () => void;
  onDone: (nextId?: string) => void;
}) {
  usePortalModal(true, onClose);
  const { sprint, overall, lines } = projection;
  const closeDay = day > sprint.endDay ? sprint.endDay : day;

  const [mode, setMode] = useState<"finish" | "rollover">("finish");
  const [result, setResult] = useState(sprint.result ?? "");
  const [reviewed, setReviewed] = useState({
    version: activeRawRow.version, basis: projection.reviewBasis, closeDay,
  });

  // Next sprint fields for atomic rollover
  const [nextName, setNextName] = useState("");
  const [nextGoal, setNextGoal] = useState("");
  const [nextWhy, setNextWhy] = useState("");
  const [nextStart, setNextStart] = useState(day);
  const [nextEnd, setNextEnd] = useState(addDays(day, 41));
  const [nextDomains, setNextDomains] = useState<string[]>(sprint.domains ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const nextTotalDays = nextStart && nextEnd ? diffDays(nextStart, nextEnd) + 1 : 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError("");
    if (reviewed.version !== activeRawRow.version || reviewed.basis !== projection.reviewBasis ||
        reviewed.closeDay !== closeDay) {
      setReviewed({ version: activeRawRow.version, basis: projection.reviewBasis, closeDay });
      setError("本期记录或日期已更新，复盘草稿已保留。请核对下方最新进度后再确认。");
      return;
    }
    setSaving(true);
    try {
      if (mode === "finish") {
        await finishSprint({
          row: activeRawRow,
          reviewBasis: reviewed.basis,
          day,
          result: result.trim(),
        });
        onDone();
      } else {
        if (!nextName.trim() || !nextGoal.trim()) {
          setError("请填写下一期的名称与阶段目标。");
          setSaving(false);
          return;
        }
        if (nextTotalDays < 21 || nextTotalDays > 42) {
          setError(`下一期周期必须包含 21 到 42 天（当前 ${nextTotalDays} 天）。`);
          setSaving(false);
          return;
        }
        const newId = await createSprint(
          {
            name: nextName.trim(),
            goal: nextGoal.trim(),
            why: nextWhy.trim() || undefined,
            startDay: nextStart,
            endDay: nextEnd,
            domains: nextDomains,
          },
          {
            row: activeRawRow,
            reviewBasis: reviewed.basis,
            day,
            result: result.trim(),
          },
        );
        onDone(newId);
      }
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="sp-backdrop centered" onClick={onClose}>
      <div
        className="sp-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="复盘与结束本期"
      >
        <div className="sp-drawer-head">
          <h2>复盘与收口 · {sprint.name}</h2>
          <button type="button" onClick={onClose}>关闭</button>
        </div>

        <form className="sp-drawer-body sp-form" onSubmit={(e) => void submit(e)}>
          {error && <div className="sp-banner error" role="alert">{error}</div>}

          <div className="sp-edit-card">
            <div className="sp-edit-card-head">
              <b>本期收口快照</b>
              <span className="sp-mono">
                最终进度 {pctLabel(overall.pct)} · 实际结束日 {closeDay}
              </span>
            </div>
            <small>
              {lines
                .map((l) => `${l.kind === "main" ? l.title : (l.short ?? l.title)} ${fmtNum(l.stats.done)}/${fmtNum(l.total)} ${l.unit}`)
                .join(" · ")}
            </small>
          </div>

          <div className="sp-seg-tabs">
            <button
              type="button"
              className={mode === "finish" ? "active" : ""}
              onClick={() => setMode("finish")}
            >
              仅结束本期
            </button>
            <button
              type="button"
              className={mode === "rollover" ? "active" : ""}
              onClick={() => setMode("rollover")}
            >
              结束并开启下一期（原子换期）
            </button>
          </div>

          <label className="sp-field">
            <span>本期复盘总结（可选，结束后仍可补写）</span>
            <textarea
              value={result}
              onChange={(e) => setResult(e.target.value)}
              placeholder="哪些节奏定得刚好？哪条线超载了？下期要调整什么？"
              maxLength={4000}
            />
          </label>

          {mode === "rollover" && (
            <div className="sp-edit-card">
              <b>下一期计划（与本期结束同批提交，失败整体撤回）</b>
              <label className="sp-field">
                <span>下一期名称</span>
                <input
                  value={nextName}
                  onChange={(e) => setNextName(e.target.value)}
                  placeholder="例如：春季 · 深度学习与写作"
                  maxLength={160}
                />
              </label>
              <label className="sp-field">
                <span>下一期阶段目标</span>
                <textarea
                  value={nextGoal}
                  onChange={(e) => setNextGoal(e.target.value)}
                  placeholder="3–6 周后要交付什么？"
                  maxLength={4000}
                />
              </label>
              <label className="sp-field">
                <span>初衷（可选）</span>
                <input
                  value={nextWhy}
                  onChange={(e) => setNextWhy(e.target.value)}
                  maxLength={4000}
                />
              </label>
              <div className="sp-row-2">
                <label className="sp-field">
                  <span>发车日</span>
                  <input
                    type="date"
                    value={nextStart}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) return;
                      setNextStart(v);
                      const d = diffDays(v, nextEnd) + 1;
                      if (d < 21 || d > 42) setNextEnd(addDays(v, 41));
                    }}
                  />
                </label>
                <label className="sp-field">
                  <span>
                    截止日
                    <em className={`sp-mono ${nextTotalDays >= 21 && nextTotalDays <= 42 ? "" : "sp-danger"}`}>
                      共 {nextTotalDays} 天
                    </em>
                  </span>
                  <input
                    type="date"
                    value={nextEnd}
                    onChange={(e) => setNextEnd(e.target.value)}
                  />
                </label>
              </div>
              {domains.length > 0 && (
                <div className="sp-field">
                  <span>关联领域</span>
                  <div className="sp-chip-group">
                    {domains.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`sp-chip${nextDomains.includes(d.id) ? " on" : ""}`}
                        onClick={() =>
                          setNextDomains((prev) =>
                            prev.includes(d.id)
                              ? prev.filter((x) => x !== d.id)
                              : [...prev, d.id],
                          )
                        }
                      >
                        {d.data.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="sp-drawer-foot" style={{ padding: "8px 0 0", borderTop: 0 }}>
            <button type="button" onClick={onClose}>取消</button>
            <button type="submit" className="primary" disabled={saving}>
              {saving
                ? "提交中…"
                : mode === "finish"
                  ? "确认结束本期"
                  : "结束本期并开启下一期"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/* ─────────────────────────── Historical Detail Modal ─────────────────────────── */

function HistoryDetailModal({
  sprintId,
  entities,
  day,
  nowMs,
  domainMap,
  canReopen,
  onClose,
  onReopened,
}: {
  sprintId: string;
  entities: AnyEntity[];
  day: string;
  nowMs: number;
  domainMap: Map<string, string>;
  canReopen: boolean;
  onClose: () => void;
  onReopened: (id: string) => void;
}) {
  usePortalModal(true, onClose);
  const view = useMemo(
    () => {
      try {
        return projectSprint(entities, sprintId, day, nowMs);
      } catch (err) {
        // A pull may deliver a period and its children on separate pages.
        if (err instanceof Error && /^[A-Z_]+(:\w+)?$/.test(err.message)) return null;
        throw err;
      }
    },
    [entities, sprintId, day, nowMs],
  );
  const raw = useMemo(
    () => entities.find((e) => e.type === "sprint" && e.id === sprintId && !e.deleted),
    [entities, sprintId],
  );

  const [pickedNodeId, setPickedNodeId] = useState<string | null>(null);
  const [expandedMobile, setExpandedMobile] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<{ original: string; text: string } | null>(null);
  const resultDraft = draft?.text ?? view?.sprint.result ?? "";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (!view || !raw || view.sprint.status === "active") return createPortal(
    <div className="sp-backdrop centered">
      <div className="sp-drawer" role="dialog" aria-label="往期详情">
        <div className="sp-drawer-head">
          <span role="alert">本期状态已变化，请同步后重新核对。</span>
          <button type="button" onClick={onClose}>关闭</button>
        </div>
        {draft && <textarea aria-label="未保存的复盘" value={draft.text} readOnly />}
      </div>
    </div>, document.body,
  );

  const { sprint, overall, lines, practice } = view;
  const main = lines.find((l) => l.kind === "main");
  const mainNodes = main ? main.stages.flatMap((s) => s.nodes) : [];
  const pickedNode =
    mainNodes.find((n) => n.id === pickedNodeId) ?? mainNodes[mainNodes.length - 1] ?? null;

  async function saveResult() {
    if (!raw || saving) return;
    setError("");
    setNotice("");
    if (draft && draft.original !== (sprint.result ?? "") && resultDraft.trim() !== (sprint.result ?? "")) {
      setError("另一台设备已修改这篇复盘，草稿已保留。请对照最新内容再保存。");
      return;
    }
    setSaving(true);
    try {
      await saveEdit("sprint", raw.id, raw.data, {
        ...raw.data,
        result: resultDraft.trim() || undefined,
      });
      setDraft(null);
      setNotice("复盘总结已保存。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleArchive() {
    if (!raw || saving) return;
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const nextStatus = sprint.status === "archived" ? "completed" : "archived";
      await saveEdit("sprint", raw.id, raw.data, {
        ...raw.data,
        status: nextStatus,
      });
      setNotice(nextStatus === "archived" ? "已归档。" : "已移出归档。");
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function reopenSprint() {
    if (!raw || saving || !canReopen) return;
    setError("");
    setNotice("");
    setSaving(true);
    try {
      await saveEdit("sprint", raw.id, raw.data, {
        ...raw.data,
        status: "active",
        closedDay: undefined,
        closeBasis: undefined,
      });
      onReopened(raw.id);
    } catch (err) {
      setError(sprintErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const domainNames = practice.domainIds
    .map((id) => domainMap.get(id))
    .filter((v): v is string => Boolean(v));

  return createPortal(
    <div className="sp-backdrop" onClick={onClose}>
      <div
        className="sp-drawer"
        style={{ width: "min(960px, 100vw)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`往期详情 · ${sprint.name}`}
      >
        <div className="sp-drawer-head">
          <h2>
            往期详情 · {sprint.name}
          </h2>
          <button type="button" onClick={onClose}>关闭</button>
        </div>

        <div className="sp-drawer-body">
          {error && <div className="sp-banner error" role="alert">{error}</div>}
          {notice && <div className="sp-banner">{notice}</div>}

          <div className="sp-edit-card selectable-text">
            <div className="sp-edit-card-head">
              <b>{sprint.goal}</b>
              <span className="sp-pill">
                {sprint.status === "archived" ? "已归档" : "已结束"}
              </span>
            </div>
            <div className="sp-leg-foot">
              <span className="sp-mono">
                周期 {sprint.startDay} → {sprint.endDay} · 实际结束日{" "}
                {sprint.closedDay ?? "未知"}
              </span>
              <span className="sp-mono">
                最终进度 {pctLabel(overall.pct)}（应达 {pctLabel(overall.expectedPct)}）
              </span>
            </div>
            {practice.seconds > 0 && (
              <small>
                推进台旁证：{domainNames.length ? domainNames.join("、") + " " : ""}
                同期投入 {fmtDuration(practice.seconds)}（跨期不可相加）
              </small>
            )}
            <small>
              {sprint.closedDay ? "完成记录统计至实际结束日。" : "旧记录缺少实际结束日，按计划范围展示已有记录。"}
            </small>
          </div>

          <MetroRoutePanel
            projection={view}
            pickedNode={pickedNode}
            expandedMobileNodes={expandedMobile}
            busyKeys={new Set()}
            onPickNode={(id) => setPickedNodeId(id)}
            onToggleExpandMobileNode={(id) =>
              setExpandedMobile((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onToggleNode={() => {}}
            readOnly
          />

          <div className="sp-edit-card">
            <label className="sp-field">
              <span>复盘总结（已结束仍可补写或修订）</span>
              {draft && draft.original !== (sprint.result ?? "") && (
                <span className="sp-banner" role="alert">
                  最新复盘为「{sprint.result || "空"}」。请保留下方需要的文字。
                  <button type="button" onClick={() => setDraft({ ...draft, original: sprint.result ?? "" })}>
                    已对照，继续编辑
                  </button>
                </span>
              )}
              <textarea
                value={resultDraft}
                onChange={(e) => setDraft({ original: draft?.original ?? sprint.result ?? "", text: e.target.value })}
                placeholder="记录这期最大的收获或踩坑…"
                maxLength={4000}
              />
            </label>
            <div className="sp-banner-actions">
              <button type="button" className="primary" disabled={saving} onClick={() => void saveResult()}>
                保存复盘
              </button>
              <button type="button" disabled={saving} onClick={() => void toggleArchive()}>
                {sprint.status === "archived" ? "取消归档" : "归档本期"}
              </button>
              <button
                type="button"
                disabled={saving || !canReopen}
                title={canReopen ? "重新打开为当前进行中的 Sprint" : "当前已有进行中的 Sprint，结束后才可重新打开"}
                onClick={() => void reopenSprint()}
              >
                重新打开
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
