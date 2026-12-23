import React, { useEffect, useMemo, useRef, useState } from "react";
import "./mac-app-lock.css";
import {
  appLock,
  appLockChanged,
  chooseLockedApp,
  hasMacAppLock,
  type AppLockBlock,
  type AppLockPlan,
  type AppLockRule,
  type AppLockState,
  type AppLockStatus,
} from "../data/mac-app-lock.ts";
import { useEntities, type AnyEntity as Entity } from "../data/entities.ts";
import type { Navigate } from "../navigation.ts";
import { Icon } from "../ui/Icon.tsx";
import { Empty, Heading, str } from "../ui/shared.tsx";
import { useReleaseChannel } from "./workspace-config.ts";

const OFFLINE_RECOVER_CMD = `"/Applications/SELF OS.app/Contents/Helpers/SelfOSAppLock" recover`;
const BLOCK_FRESH_SECONDS = 120;
const SCHEME_A_WAIT_SECONDS = 300;

const shanghaiTimeFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const shanghaiDateTimeFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const shanghaiDayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const shanghaiDayLabelFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "long",
  day: "numeric",
  weekday: "short",
});

function formatShanghaiTime(unixSeconds: number) {
  return shanghaiTimeFmt.format(new Date(unixSeconds * 1000));
}

function formatShanghaiDateTime(unixSeconds: number) {
  return shanghaiDateTimeFmt.format(new Date(unixSeconds * 1000));
}

function formatShanghaiDayHeading(unixSeconds: number, nowSec: number) {
  const targetKey = shanghaiDayKeyFmt.format(new Date(unixSeconds * 1000));
  const todayKey = shanghaiDayKeyFmt.format(new Date(nowSec * 1000));
  const yestKey = shanghaiDayKeyFmt.format(new Date((nowSec - 86400) * 1000));
  const pretty = shanghaiDayLabelFmt.format(new Date(unixSeconds * 1000));
  if (targetKey === todayKey) return `今天 · ${pretty}`;
  if (targetKey === yestKey) return `昨天 · ${pretty}`;
  return pretty;
}

function formatClockMinute(clockMinute: number) {
  const h = Math.floor(clockMinute / 60);
  const m = clockMinute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function parseClockMinute(value: string): number | undefined {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return undefined;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return undefined;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
  const total = hour * 60 + minute;
  return total >= 1 && total <= 1439 ? total : undefined;
}

function formatCountdown(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const min = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(min).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatHoursMinutes(seconds: number) {
  const totalMin = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatMinutesFloor(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  if (mins === 0 && rem > 0) return `0 分 ${rem} 秒`;
  return `${mins} 分钟`;
}

function unicodeCharCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const seg = new Intl.Segmenter("zh", { granularity: "grapheme" });
    let count = 0;
    for (const _ of seg.segment(trimmed)) count++;
    return count;
  }
  return Array.from(trimmed).length;
}

export function translateAppLockError(error: unknown): string {
  const code = error instanceof Error ? error.message.trim() : String(error ?? "").trim();
  switch (code) {
    case "cancelled":
      return "";
    case "protectedApp":
      return "该应用受系统或恢复安全保护（如系统设置、Apple 系统应用、SELF OS、常见终端或密码管理工具），无法加入受限列表。";
    case "invalidRule":
      return "规则配置未通过校验：启用时至少需要 1 个应用（最多 64 个），每个应用至少设置 1 项有效门槛（番茄钟 1–57、分钟 1–1440、北京时间 00:01–23:59）。若今日已有 64 条规则，请先删除并待次日生效后再添加新应用。";
    case "duplicateApp":
      return "同一应用标识只能保留一条规则，请去重后再保存。";
    case "setupRequired":
      return "首次使用自律锁前，请先开启开关并至少添加 1 个受限应用。";
    case "alreadySetup":
      return "自律锁已完成初始配置，请刷新状态后再试。";
    case "wrongKey":
      return "离线恢复密钥不匹配，请核对后重试。";
    case "waitPending":
      return "仍在 5 分钟冷却等待中，请倒计时结束后再点击确认。";
    case "waitExpired":
      return "10 分钟确认窗口已过期，请重新提交临时解锁申请。";
    case "needReason":
      return "请填写 1–300 字的紧急解锁原因（不能全为空白）。";
    case "notLocked":
      return "该应用当前未处于锁定状态，无需紧急解锁。";
    case "stale":
      return "本机自律锁状态已变化，已为你刷新最新状态，请核对后再操作。";
    case "backgroundApproval":
      return "尚未获得 macOS 后台运行授权：请前往「系统设置 → 通用 → 登录项与扩展」允许 SELF OS 后台活动，返回后点击「刷新状态」并重新保存。";
    case "busy":
      return "原生弹窗或后台操作正在进行中，请稍候片刻再点击刷新。";
    case "denied":
      return "操作被拒绝：请确认处于测试版、新应用通过系统选择器选择且符合当前状态约束。";
    case "wrongSite":
      return "本机自律锁已绑定到其他站点来源，当前页面无权读取或修改，请切回原绑定站点。";
    case "invalidProgress":
      return "推进台进度数据格式异常，请稍后刷新重试。";
    case "unavailable":
      return "无法读取或写入本机自律锁服务，请重启 Mac 客户端后重试。";
    case "reviewTask":
      return "临时解锁审核未获批准。还不清楚你现在具体要处理哪件事。";
    case "reviewTiming":
      return "临时解锁审核未获批准。任务已明确，还缺少现在就要处理的原因。";
    case "reviewAction":
      return "临时解锁审核未获批准。请说明要用这个应用完成哪一步。";
    case "reviewLeisure":
      return "临时解锁审核未获批准。单纯休息、消遣或图方便不符合紧急解锁条件。";
    case "reviewDenied":
      return "临时解锁审核未获批准。请说明具体紧急事项、不能等的原因，以及需要使用此应用完成的动作。";
    case "reviewUnavailable":
      return "AI 审核暂不可用（Codex 命令行未安装、未登录、请求超时或回复无效）。请稍后重试，或使用离线恢复密钥。";
    case "reviewPending":
      return "当前已有一条正在审核中的申请，请等待完成或超时后再试。";
    case "consentRequired":
      return "请先确认知情同意后再提交给 Codex 审核。";
    case "cardUsed":
      return "今日 AI 卡已使用过，每日上海时间零点刷新且不结转。";
    case "noLockedAI":
      return "当前没有处于锁定状态的 AI 应用，无需使用今日 AI 卡。";
    default:
      return code ? `自律锁操作失败（${code}），请刷新状态后重试。` : "自律锁操作失败，请刷新状态后重试。";
  }
}

// ── Shared single-process reactive store ──────────────────────────────────────

type StoreSnapshot = {
  state: AppLockState | null;
  syncedAtMs: number;
  loading: boolean;
  busy: boolean;
  readError: string;
  chosenNames: Record<string, string>;
};

let storeData: StoreSnapshot = {
  state: null,
  syncedAtMs: 0,
  loading: false,
  busy: false,
  readError: "",
  chosenNames: {},
};

let writeEpoch = 0;
let lastWriteUnix = 0;
let readInFlight: Promise<AppLockState | null> | null = null;
const listeners = new Set<() => void>();

function emitStore() {
  for (const fn of listeners) fn();
}

function setStore(patch: Partial<StoreSnapshot>) {
  storeData = { ...storeData, ...patch };
  emitStore();
}

function subscribeStore(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function useAppLockStore(): StoreSnapshot {
  const [snap, setSnap] = useState(storeData);
  useEffect(() => {
    setSnap(storeData);
    return subscribeStore(() => setSnap(storeData));
  }, []);
  return snap;
}

function resetStoreOnChannelLeave() {
  writeEpoch++;
  readInFlight = null;
  storeData = {
    state: null,
    syncedAtMs: 0,
    loading: false,
    busy: false,
    readError: "",
    chosenNames: {},
  };
  emitStore();
}

function resolveAppName(appID: string, state: AppLockState | null, chosenNames: Record<string, string>) {
  return state?.names?.[appID] || chosenNames[appID] || appID;
}

function applyPushStatus(next: AppLockStatus) {
  if (!hasMacAppLock()) return;
  if (lastWriteUnix > 0 && next.now < lastWriteUnix) return;
  const prev = storeData.state;
  if (!prev) {
    void refreshAppLockState();
    return;
  }
  const revisionChanged = prev.revision !== next.revision;
  const lockedChanged =
    prev.locked.length !== next.locked.length ||
    prev.locked.some((id, i) => next.locked[i] !== id);
  const reviewOrCardChanged =
    prev.reviewing !== next.reviewing ||
    prev.aiCardUntil !== next.aiCardUntil;
  const merged: AppLockState = {
    ...prev,
    ...next,
    names: prev.names,
    waits: prev.waits,
    history: prev.history,
  };
  setStore({
    state: merged,
    syncedAtMs: Date.now(),
    readError: "",
  });
  if (revisionChanged || lockedChanged || reviewOrCardChanged) {
    void refreshAppLockState();
  }
}

async function refreshAppLockState(opts?: { silent?: boolean }): Promise<AppLockState | null> {
  if (!hasMacAppLock()) return null;
  if (readInFlight) return readInFlight;
  const startedEpoch = writeEpoch;
  if (!opts?.silent && !storeData.state) {
    setStore({ loading: true });
  }
  let task: Promise<AppLockState | null> | null = null;
  task = (async () => {
    try {
      const fresh = await appLock({ action: "read" });
      if (!hasMacAppLock() || startedEpoch !== writeEpoch) return storeData.state;
      setStore({
        state: fresh,
        syncedAtMs: Date.now(),
        loading: false,
        readError: "",
      });
      return fresh;
    } catch (err) {
      if (!hasMacAppLock() || startedEpoch !== writeEpoch) return storeData.state;
      const msg = translateAppLockError(err);
      setStore({
        loading: false,
        readError: msg || "无法读取本机自律锁状态。",
      });
      return null;
    } finally {
      if (readInFlight === task) readInFlight = null;
    }
  })();
  readInFlight = task;
  return task;
}

async function runAppLockWrite<T>(fn: () => Promise<T>): Promise<T> {
  if (storeData.busy) throw new Error("busy");
  setStore({ busy: true });
  writeEpoch++;
  try {
    return await fn();
  } finally {
    setStore({ busy: false });
  }
}

function commitCommandState(next: AppLockState) {
  lastWriteUnix = Math.max(lastWriteUnix, next.now);
  setStore({
    state: next,
    syncedAtMs: Date.now(),
    loading: false,
    readError: "",
  });
}

function recordChosenAppName(appID: string, name: string) {
  setStore({
    chosenNames: { ...storeData.chosenNames, [appID]: name },
  });
}

// ── Anchored Clock Hook ───────────────────────────────────────────────────────

function useAnchoredUnixNow(state: AppLockState | null, syncedAtMs: number, active: boolean) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setTick(Date.now());
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, state?.now, syncedAtMs]);
  if (!state) return Math.floor(tick / 1000);
  const delta = Math.max(0, Math.floor((tick - syncedAtMs) / 1000));
  return state.now + delta;
}

// ── Rule Types, Formatting & Compilation ──────────────────────────────────────

type RuleConfig = {
  domainMode: "all" | "selected";
  domains: string[];
  mode: "all" | "any";
  usePomodoros: boolean;
  pomodoros: string;
  useMinutes: boolean;
  minutes: string;
  useClock: boolean;
  clockTime: string;
};

type DraftRule = RuleConfig & { appID: string };

type DraftState = {
  baseRevision: string;
  enabled: boolean;
  rules: DraftRule[];
  dirty: boolean;
};

const DEFAULT_RULE_CONFIG: RuleConfig = {
  domainMode: "all",
  domains: [],
  mode: "all",
  usePomodoros: true,
  pomodoros: "8",
  useMinutes: true,
  minutes: "300",
  useClock: false,
  clockTime: "21:00",
};

function cloneRuleConfig(cfg: RuleConfig): RuleConfig {
  return {
    domainMode: cfg.domainMode,
    domains: [...cfg.domains],
    mode: cfg.mode,
    usePomodoros: cfg.usePomodoros,
    pomodoros: cfg.pomodoros,
    useMinutes: cfg.useMinutes,
    minutes: cfg.minutes,
    useClock: cfg.useClock,
    clockTime: cfg.clockTime,
  };
}

function clonePlan(plan: AppLockPlan): AppLockPlan {
  return {
    enabled: plan.enabled,
    rules: plan.rules.map((r) => ({
      appID: r.appID,
      domains: [...r.domains],
      mode: r.mode,
      ...(r.pomodoros !== undefined ? { pomodoros: r.pomodoros } : {}),
      ...(r.minutes !== undefined ? { minutes: r.minutes } : {}),
      ...(r.clockMinute !== undefined ? { clockMinute: r.clockMinute } : {}),
    })),
  };
}

function ruleGateSummary(rule: AppLockRule): string {
  const parts: string[] = [];
  if (rule.pomodoros !== undefined) parts.push(`${rule.pomodoros} 个完整番茄钟`);
  if (rule.minutes !== undefined) parts.push(`${rule.minutes} 分钟有效推进`);
  if (rule.clockMinute !== undefined) parts.push(`北京时间 ${formatClockMinute(rule.clockMinute)} 后`);
  const joiner = rule.mode === "all" ? " 且 " : " 或 ";
  return parts.length ? parts.join(joiner) : "未设置门槛";
}

function draftGateShortSummary(cfg: RuleConfig): string {
  const parts: string[] = [];
  if (cfg.usePomodoros) parts.push(`${cfg.pomodoros || "?"} 番茄`);
  if (cfg.useMinutes) parts.push(`${cfg.minutes || "?"} 分钟`);
  if (cfg.useClock) parts.push(`${cfg.clockTime || "?"} 后`);
  return parts.length ? parts.join(cfg.mode === "all" ? " + " : " / ") : "未设门槛";
}

function draftNaturalPreview(cfg: RuleConfig, domainMap: Map<string, string>): string {
  const scope =
    cfg.domainMode === "all"
      ? "全部领域"
      : cfg.domains.length === 0
        ? "未选择领域"
        : cfg.domains.map((id) => domainMap.get(id) ?? `已删除领域(${id.slice(0, 6)})`).join("、");
  const gates: string[] = [];
  if (cfg.usePomodoros) gates.push(`完成 ${cfg.pomodoros || "?"} 个完整番茄钟`);
  if (cfg.useMinutes) gates.push(`累计 ${cfg.minutes || "?"} 分钟有效推进`);
  if (cfg.useClock) gates.push(`到达北京时间 ${cfg.clockTime || "?"} 后`);
  if (gates.length === 0) return "尚未勾选任何解锁门槛，请至少开启一项。";
  const joiner = cfg.mode === "all" ? "，且" : "，或";
  return `在「${scope}」${gates.join(joiner)}自动放行。`;
}

function domainScopeSummary(rule: AppLockRule, domainMap: Map<string, string>) {
  if (!rule.domains.length) return { text: "全部领域", missingCount: 0 };
  let missingCount = 0;
  const labels = rule.domains.map((id) => {
    const name = domainMap.get(id);
    if (!name) {
      missingCount++;
      return `已删除领域(${id.slice(0, 6)})`;
    }
    return name;
  });
  return { text: labels.join("、"), missingCount };
}

function ruleToDraft(rule: AppLockRule): DraftRule {
  return {
    appID: rule.appID,
    domainMode: rule.domains.length === 0 ? "all" : "selected",
    domains: [...rule.domains],
    mode: rule.mode,
    usePomodoros: rule.pomodoros !== undefined,
    pomodoros: String(rule.pomodoros ?? 8),
    useMinutes: rule.minutes !== undefined,
    minutes: String(rule.minutes ?? 300),
    useClock: rule.clockMinute !== undefined,
    clockTime: formatClockMinute(rule.clockMinute ?? 1260),
  };
}

function buildDraftFromState(state: AppLockState): DraftState {
  const source = state.tomorrow ?? state.today;
  return {
    baseRevision: state.revision,
    enabled: source.enabled,
    rules: source.rules.map(ruleToDraft),
    dirty: false,
  };
}

function parseIntInRange(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

function compileDraftPlan(
  draft: DraftState,
  state: AppLockState,
  chosenNames: Record<string, string>,
): { plan?: AppLockPlan; error?: string } {
  if (draft.rules.length > 64) return { error: "最多只能配置 64 个受限应用。" };
  if (!state.configured && !draft.enabled) {
    return { error: "首次配置自律锁时请先开启开关并至少添加 1 个受限应用。" };
  }
  if (draft.enabled && draft.rules.length === 0) {
    return { error: "启用自律锁时至少需要保留 1 个受限应用。" };
  }
  const seen = new Set<string>();
  const compiled: AppLockRule[] = [];
  for (const r of draft.rules) {
    const label = resolveAppName(r.appID, state, chosenNames);
    if (seen.has(r.appID)) return { error: `应用「${label}」存在重复规则，请保留一条。` };
    seen.add(r.appID);
    if (r.domainMode === "selected" && r.domains.length === 0) {
      return { error: `「${label}」已选为指定领域模式，请至少勾选 1 个领域或切回「全部领域」。` };
    }
    if (r.domains.length > 128) return { error: `「${label}」最多选择 128 个领域。` };
    let pomodoros: number | undefined;
    if (r.usePomodoros) {
      pomodoros = parseIntInRange(r.pomodoros, 1, 57);
      if (pomodoros === undefined) return { error: `「${label}」的番茄钟数量须为 1–57 的整数。` };
    }
    let minutes: number | undefined;
    if (r.useMinutes) {
      minutes = parseIntInRange(r.minutes, 1, 1440);
      if (minutes === undefined) return { error: `「${label}」的有效分钟须为 1–1440 的整数。` };
    }
    let clockMinute: number | undefined;
    if (r.useClock) {
      clockMinute = parseClockMinute(r.clockTime);
      if (clockMinute === undefined) return { error: `「${label}」的解锁时刻须在 00:01–23:59 之间。` };
    }
    if (pomodoros === undefined && minutes === undefined && clockMinute === undefined) {
      return { error: `「${label}」至少需要设置 1 项解锁门槛（番茄钟、有效时长或上海时刻）。` };
    }
    compiled.push({
      appID: r.appID,
      domains: r.domainMode === "all" ? [] : [...r.domains],
      mode: r.mode,
      ...(pomodoros !== undefined ? { pomodoros } : {}),
      ...(minutes !== undefined ? { minutes } : {}),
      ...(clockMinute !== undefined ? { clockMinute } : {}),
    });
  }
  return { plan: { enabled: draft.enabled, rules: compiled } };
}

function protectionBadge(state: AppLockState | null, readError: string) {
  if (!state) {
    if (readError) return { label: "状态未知", tone: "warn" as const };
    return { label: "读取中…", tone: "neutral" as const };
  }
  if (!state.configured) return { label: "未启用", tone: "neutral" as const };
  if (state.today.enabled) {
    if (state.background === "requiresApproval") return { label: "等待系统后台授权", tone: "warn" as const };
    if (state.background === "enabled" && state.monitorRunning) return { label: "保护运行中", tone: "ok" as const };
    if (state.background === "inactive") return { label: "后台未注册", tone: "warn" as const };
    return { label: "后台守护未运行", tone: "warn" as const };
  }
  if (state.tomorrow?.enabled) return { label: "待明日零点启用", tone: "warn" as const };
  return { label: "已停用", tone: "neutral" as const };
}

function ruleRuntimeBadge(rule: AppLockRule, state: AppLockState, nowSec: number) {
  if (!state.today.enabled) return { label: "未启用", tone: "neutral" as const };
  if (state.recoveredUntil && state.recoveredUntil > nowSec) {
    return { label: `离线密钥放行 · 至 ${formatShanghaiTime(state.recoveredUntil)}`, tone: "ok" as const };
  }
  if (state.aiApps?.includes(rule.appID) && state.aiCardUntil && state.aiCardUntil > nowSec) {
    const remMin = Math.max(1, Math.ceil((state.aiCardUntil - nowSec) / 60));
    return { label: `AI 卡放行 · 剩 ${remMin} 分`, tone: "ok" as const };
  }
  const passUntil = state.passes[rule.appID];
  if (passUntil && passUntil > nowSec) {
    const remMin = Math.max(1, Math.ceil((passUntil - nowSec) / 60));
    return { label: `临时放行 · 剩 ${remMin} 分`, tone: "warn" as const };
  }
  if (state.locked.includes(rule.appID)) return { label: "受限中", tone: "locked" as const };
  return { label: "当前已放行", tone: "ok" as const };
}

function aiCardInfo(state: AppLockState | null, nowSec: number) {
  if (!state || !Array.isArray(state.aiApps)) return null;
  const lockedAIApps = state.aiApps.filter((id) => state.locked.includes(id));
  const configuredAIApps = state.today.rules
    .map((r) => r.appID)
    .filter((id) => state.aiApps.includes(id));
  const until = state.aiCardUntil;
  const status: "unused" | "active" | "used" =
    until == null ? "unused" : until > nowSec ? "active" : "used";
  const remainingSec = status === "active" && until != null ? Math.max(0, until - nowSec) : 0;
  const tonightWindowSec = Math.max(0, state.midnight - nowSec);
  const canUse =
    status === "unused" &&
    state.today.enabled &&
    lockedAIApps.length > 0 &&
    !(state.recoveredUntil && state.recoveredUntil > nowSec) &&
    tonightWindowSec > 0;
  return {
    status,
    until,
    remainingSec,
    tonightWindowSec,
    lockedAIApps,
    configuredAIApps,
    canUse,
  };
}

const historyLabels: Record<string, string> = {
  requested: "发起审核",
  approved: "审核获批",
  denied: "审核拒绝",
  unavailable: "审核失败",
  temporary: "临时放行",
  recovery: "离线密钥全量放行",
  aiCard: "使用每日 AI 卡",
};

function historyTone(kind: string): "neutral" | "warn" | "ok" {
  if (kind === "requested") return "neutral";
  if (kind === "denied" || kind === "unavailable" || kind === "temporary") return "warn";
  return "ok";
}

// ── Shared Rule Fields Editor (Used by both Unified Template & App Inspector) ─

function RuleFieldsEditor({
  value,
  labelPrefix,
  domains,
  domainMap,
  onChange,
}: {
  value: RuleConfig;
  labelPrefix: string;
  domains: Entity[];
  domainMap: Map<string, string>;
  onChange: (updater: (prev: RuleConfig) => RuleConfig) => void;
}) {
  const missingDomainIds = value.domains.filter((id) => !domainMap.has(id));
  const pomoNum = parseIntInRange(value.pomodoros, 1, 57);
  const minNum = parseIntInRange(value.minutes, 1, 1440);

  return (
    <>
      <div className="al-field-block">
        <div className="al-field-head">
          <span className="al-block-title">统计领域范围</span>
          <div className="segmented">
            <button
              type="button"
              className={value.domainMode === "all" ? "active" : ""}
              onClick={() => onChange((r) => ({ ...r, domainMode: "all", domains: [] }))}
            >
              全部领域
            </button>
            <button
              type="button"
              className={value.domainMode === "selected" ? "active" : ""}
              onClick={() => onChange((r) => ({ ...r, domainMode: "selected" }))}
            >
              指定领域
            </button>
          </div>
        </div>

        {value.domainMode === "selected" && (
          <div className="applock-domain-chips">
            {domains.map((d: Entity) => {
              const selected = value.domains.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  className={"applock-domain-chip" + (selected ? " selected" : "")}
                  onClick={() =>
                    onChange((r) => ({
                      ...r,
                      domains: selected
                        ? r.domains.filter((x) => x !== d.id)
                        : [...r.domains, d.id],
                    }))
                  }
                >
                  {selected ? "✓ " : ""}
                  {str(d, "name")}
                </button>
              );
            })}
            {missingDomainIds.map((missingId) => (
              <button
                key={missingId}
                type="button"
                className="applock-domain-chip missing"
                title="该领域已删除，点击可移出规则"
                onClick={() =>
                  onChange((r) => ({
                    ...r,
                    domains: r.domains.filter((x) => x !== missingId),
                  }))
                }
              >
                已删除领域 ({missingId.slice(0, 6)}) ×
              </button>
            ))}
            {value.domains.length === 0 && (
              <span className="muted-note">请至少勾选 1 个领域，或切回「全部领域」。</span>
            )}
          </div>
        )}
      </div>

      <div className="al-field-block">
        <div className="al-field-head">
          <span className="al-block-title">解锁门槛</span>
          <div className="segmented">
            <button
              type="button"
              className={value.mode === "all" ? "active" : ""}
              onClick={() => onChange((r) => ({ ...r, mode: "all" }))}
            >
              全部满足
            </button>
            <button
              type="button"
              className={value.mode === "any" ? "active" : ""}
              onClick={() => onChange((r) => ({ ...r, mode: "any" }))}
            >
              满足任一
            </button>
          </div>
        </div>

        <div className="al-gates-grid">
          <div className={"al-gate-card" + (value.usePomodoros ? " enabled" : "")}>
            <div className="al-gate-top">
              <label>
                <input
                  type="checkbox"
                  checked={value.usePomodoros}
                  onChange={(e) => onChange((r) => ({ ...r, usePomodoros: e.target.checked }))}
                />
                <span>完整番茄钟</span>
              </label>
              <small>1–57 个</small>
            </div>
            {value.usePomodoros ? (
              <>
                <div className="al-gate-input-row">
                  <input
                    type="number"
                    min={1}
                    max={57}
                    aria-label={`${labelPrefix} 番茄钟目标`}
                    value={value.pomodoros}
                    onChange={(e) => onChange((r) => ({ ...r, pomodoros: e.target.value }))}
                  />
                  <span className="al-gate-hint">个</span>
                </div>
                <span className="al-gate-hint">
                  {pomoNum ? `≈ ${pomoNum * 25} 分钟（同时计入有效时长）` : "请输入 1–57 的整数"}
                </span>
              </>
            ) : (
              <span className="al-gate-hint">未启用 · 勾选后按完整 25 分钟番茄计数</span>
            )}
          </div>

          <div className={"al-gate-card" + (value.useMinutes ? " enabled" : "")}>
            <div className="al-gate-top">
              <label>
                <input
                  type="checkbox"
                  checked={value.useMinutes}
                  onChange={(e) => onChange((r) => ({ ...r, useMinutes: e.target.checked }))}
                />
                <span>有效时长</span>
              </label>
              <small>1–1440 分</small>
            </div>
            {value.useMinutes ? (
              <>
                <div className="al-gate-input-row">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    aria-label={`${labelPrefix} 分钟目标`}
                    value={value.minutes}
                    onChange={(e) => onChange((r) => ({ ...r, minutes: e.target.value }))}
                  />
                  <span className="al-gate-hint">分钟</span>
                </div>
                <span className="al-gate-hint">
                  {minNum ? `≈ ${(minNum / 60).toFixed(1)} 小时真实计时` : "请输入 1–1440 的整数"}
                </span>
              </>
            ) : (
              <span className="al-gate-hint">未启用 · 排除补录、取消与重叠时段</span>
            )}
          </div>

          <div className={"al-gate-card" + (value.useClock ? " enabled" : "")}>
            <div className="al-gate-top">
              <label>
                <input
                  type="checkbox"
                  checked={value.useClock}
                  onChange={(e) => onChange((r) => ({ ...r, useClock: e.target.checked }))}
                />
                <span>上海时刻</span>
              </label>
              <small>北京时间</small>
            </div>
            {value.useClock ? (
              <>
                <div className="al-gate-input-row">
                  <input
                    type="time"
                    aria-label={`${labelPrefix} 解锁时刻`}
                    value={value.clockTime}
                    onChange={(e) => onChange((r) => ({ ...r, clockTime: e.target.value }))}
                  />
                  <span className="al-gate-hint">之后</span>
                </div>
                <span className="al-gate-hint">到达该时刻后自动满足此项条件</span>
              </>
            ) : (
              <span className="al-gate-hint">未启用 · 可设置如 21:00 后放行</span>
            )}
          </div>
        </div>
      </div>

      <div className="al-rule-preview">
        <strong>规则预览：</strong>
        {draftNaturalPreview(value, domainMap)}
      </div>
    </>
  );
}

// ── Tactile Goal Meter (Overview Row) ─────────────────────────────────────────

function TactileGoalMeter({
  rule,
  progress,
  nowSec,
  midnight,
}: {
  rule: AppLockRule;
  progress?: AppLockState["progress"][string];
  nowSec: number;
  midnight: number;
}) {
  const dayStart = midnight - 86400;
  const elapsedMin = progress ? Math.floor(Math.max(0, progress.seconds) / 60) : null;
  const clockReached =
    rule.clockMinute !== undefined && nowSec - dayStart >= rule.clockMinute * 60;

  return (
    <div className="al-goals" title={ruleGateSummary(rule)}>
      {rule.pomodoros !== undefined && (
        <div className="al-goal-row">
          <div className="al-goal-meta">
            <span>番茄钟</span>
            <b className={progress && progress.pomodoros >= rule.pomodoros ? "met" : ""}>
              {progress ? `${progress.pomodoros} / ${rule.pomodoros}` : `— / ${rule.pomodoros}`}
            </b>
          </div>
          {rule.pomodoros <= 12 ? (
            <div
              className={"al-pips" + (progress && progress.pomodoros >= rule.pomodoros ? " met" : "")}
              aria-hidden="true"
            >
              {Array.from({ length: rule.pomodoros }, (_, i) => (
                <i key={i} className={progress && i < progress.pomodoros ? "filled" : ""} />
              ))}
            </div>
          ) : (
            <div
              className={"al-bar-track" + (progress && progress.pomodoros >= rule.pomodoros ? " met" : "")}
              aria-hidden="true"
            >
              <i style={{ width: `${Math.min(100, ((progress?.pomodoros ?? 0) / rule.pomodoros) * 100)}%` }} />
            </div>
          )}
        </div>
      )}

      {rule.minutes !== undefined && (
        <div className="al-goal-row">
          <div className="al-goal-meta">
            <span>有效时长</span>
            <b className={elapsedMin !== null && elapsedMin >= rule.minutes ? "met" : ""}>
              {elapsedMin !== null ? `${elapsedMin} / ${rule.minutes} 分钟` : `— / ${rule.minutes} 分钟`}
            </b>
          </div>
          <div
            className={"al-bar-track" + (elapsedMin !== null && elapsedMin >= rule.minutes ? " met" : "")}
            aria-hidden="true"
          >
            <i style={{ width: `${Math.min(100, ((elapsedMin ?? 0) / rule.minutes) * 100)}%` }} />
          </div>
        </div>
      )}

      {rule.clockMinute !== undefined && (
        <div className={"al-clock-gate" + (clockReached ? " met" : "")}>
          <Icon name="clock" size={12} />
          <span>
            北京时间 {formatClockMinute(rule.clockMinute)} 后{clockReached ? "（已到达）" : ""}
          </span>
        </div>
      )}

      {!progress && (rule.pomodoros !== undefined || rule.minutes !== undefined) && (
        <small>等待推进台同步</small>
      )}
    </div>
  );
}

// ── Unified Emergency Unlock Modal ────────────────────────────────────────────

function EmergencyUnlockModal({
  initialAppID,
  onClose,
}: {
  initialAppID?: string;
  onClose: () => void;
}) {
  const { isBeta } = useReleaseChannel();
  const { state, syncedAtMs, busy, chosenNames } = useAppLockStore();
  const [selectedAppID, setSelectedAppID] = useState(initialAppID ?? "");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState("");
  const [showCli, setShowCli] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);

  const nowSec = useAnchoredUnixNow(state, syncedAtMs, true);
  const lockedApps = state?.locked ?? [];
  const effectiveAppID = lockedApps.includes(selectedAppID)
    ? selectedAppID
    : initialAppID && lockedApps.includes(initialAppID)
      ? initialAppID
      : (lockedApps[0] ?? "");
  const activeWait = effectiveAppID && state ? state.waits[effectiveAppID] : undefined;
  const waitPhase: "none" | "waiting" | "ready" | "expired" = !activeWait
    ? "none"
    : nowSec < activeWait.readyAt
      ? "waiting"
      : nowSec < activeWait.expiresAt
        ? "ready"
        : "expired";

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isBeta || !hasMacAppLock()) {
      onCloseRef.current();
      return;
    }
    void refreshAppLockState({ silent: true });
    const onFocus = () => {
      if (!document.hidden && hasMacAppLock()) void refreshAppLockState({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [isBeta]);

  const lockedKey = lockedApps.join(",");
  const prevLockedKeyRef = useRef(lockedKey);
  useEffect(() => {
    if (prevLockedKeyRef.current === lockedKey) return;
    prevLockedKeyRef.current = lockedKey;
    if (hasMacAppLock()) void refreshAppLockState({ silent: true });
  }, [lockedKey]);

  const prevPhaseRef = useRef(waitPhase);
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = waitPhase;
    if (prev !== waitPhase && (waitPhase === "ready" || waitPhase === "expired")) {
      void refreshAppLockState({ silent: true });
    }
  }, [waitPhase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!isBeta || !hasMacAppLock()) return null;

  const canStartSchemeA = Boolean(
    state && effectiveAppID && nowSec + SCHEME_A_WAIT_SECONDS < state.midnight,
  );
  const reviewingAppID = state?.reviewing || (submittingReview ? effectiveAppID : "");
  const reasonCount = unicodeCharCount(reason);
  const reasonValid = reasonCount >= 1 && reasonCount <= 300;

  async function handleBegin() {
    if (!effectiveAppID) return;
    if (!reasonValid) {
      setFeedback("请填写 1–300 字的紧急解锁原因（不能全为空白）。");
      return;
    }
    setFeedback("");
    setSubmittingReview(true);
    try {
      const next = await runAppLockWrite(() =>
        appLock({
          action: "begin",
          appID: effectiveAppID,
          reason: reason.trim(),
          consent: true,
        }),
      );
      commitCommandState(next);
      setReason("");
      if (next.waits[effectiveAppID]) {
        setFeedback("AI 审核已通过，已开始 5 分钟冷却，满 5 分钟后请再次点击确认。");
      }
    } catch (err) {
      const code = err instanceof Error ? err.message.trim() : "";
      const msg = translateAppLockError(err);
      if (msg) setFeedback(msg);
      if (
        [
          "reviewTask",
          "reviewTiming",
          "reviewAction",
          "reviewLeisure",
          "reviewDenied",
          "reviewUnavailable",
          "reviewPending",
          "consentRequired",
          "waitPending",
          "waitExpired",
          "notLocked",
          "stale",
          "busy",
        ].includes(code)
      ) {
        void refreshAppLockState({ silent: true });
      }
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleConfirm() {
    if (!effectiveAppID) return;
    setFeedback("");
    try {
      const next = await runAppLockWrite(() =>
        appLock({ action: "confirm", appID: effectiveAppID }),
      );
      commitCommandState(next);
      const until = next.passes[effectiveAppID];
      const name = resolveAppName(effectiveAppID, next, chosenNames);
      setFeedback(
        until
          ? `已临时放行「${name}」至上海时间 ${formatShanghaiTime(until)}。`
          : `已临时放行「${name}」。`,
      );
    } catch (err) {
      const code = err instanceof Error ? err.message.trim() : "";
      const msg = translateAppLockError(err);
      if (msg) setFeedback(msg);
      if (["waitPending", "waitExpired", "notLocked", "stale", "busy"].includes(code)) {
        void refreshAppLockState({ silent: true });
      }
    }
  }

  async function handleCancelWait() {
    if (!effectiveAppID) return;
    setFeedback("");
    try {
      const next = await runAppLockWrite(() =>
        appLock({ action: "cancel", appID: effectiveAppID }),
      );
      commitCommandState(next);
      setFeedback("已取消本次临时解锁申请。");
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setFeedback(msg);
      void refreshAppLockState({ silent: true });
    }
  }

  async function handleRecover() {
    setFeedback("");
    try {
      const next = await runAppLockWrite(() => appLock({ action: "recover" }));
      commitCommandState(next);
      setFeedback(
        next.recoveredUntil
          ? `离线密钥验证成功，所有受限应用已放行至上海时间 ${formatShanghaiTime(next.recoveredUntil)}。`
          : "离线密钥验证成功，已放行全部受限应用至今日零点。",
      );
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setFeedback(msg);
      const code = err instanceof Error ? err.message.trim() : "";
      if (["busy", "stale"].includes(code)) void refreshAppLockState({ silent: true });
    }
  }

  return (
    <div
      className="applock-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="自律锁紧急解锁"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="applock-modal">
        <div className="applock-modal-head">
          <h2>紧急解锁</h2>
          <button type="button" className="ghost" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="applock-modal-body">
          {feedback && (
            <div className="applock-alert" role="status">
              {feedback}
            </div>
          )}

          {/* Scheme A */}
          <div className="al-modal-card">
            <div className="al-modal-card-head">
              <h3>A 方案 · AI 审核 + 5 分钟冷却</h3>
              <span className="applock-pill">单应用 · 最多 30 分钟</span>
            </div>

            {!state ? (
              <p className="muted-note">正在读取本机自律锁状态…</p>
            ) : lockedApps.length === 0 ? (
              <p className="muted-note">当前没有处于锁定状态的应用。</p>
            ) : (
              <>
                <label className="settings-line">
                  受限应用
                  <select
                    aria-label="选择需要紧急解锁的应用"
                    value={effectiveAppID}
                    disabled={Boolean(reviewingAppID)}
                    onChange={(e) => {
                      setSelectedAppID(e.target.value);
                      setFeedback("");
                    }}
                  >
                    {lockedApps.map((id) => (
                      <option key={id} value={id}>
                        {resolveAppName(id, state, chosenNames)}
                      </option>
                    ))}
                  </select>
                </label>

                {reviewingAppID ? (
                  <div className="applock-alert warn" role="status">
                    <strong>
                      审核中 · 正在等待 Codex 审核「{resolveAppName(reviewingAppID, state, chosenNames)}」
                    </strong>
                    <span>
                      审核通过后才会开始 5 分钟冷却（约 60 秒超时，异常中断 90 秒后失效；取消不会撤回已发送的内容）。下方 B 方案离线恢复密钥始终可用。
                    </span>
                    <div className="form-actions">
                      <button
                        type="button"
                        disabled={submittingReview}
                        onClick={() => void refreshAppLockState({ silent: true })}
                      >
                        刷新审核状态
                      </button>
                      {!submittingReview && (
                        <button type="button" disabled={busy} onClick={() => void handleCancelWait()}>
                          取消本地等待
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    {waitPhase === "waiting" && activeWait && (
                      <div className="applock-alert warn">
                        <strong>AI 审核已通过 · 冷却等待中（满 5 分钟后需再次点击确认）</strong>
                        <div className="applock-countdown">
                          还需等待 {formatCountdown(activeWait.readyAt - nowSec)}
                        </div>
                        <span>
                          确认窗口：{formatShanghaiTime(activeWait.readyAt)} – {formatShanghaiTime(activeWait.expiresAt)}
                        </span>
                        <div className="al-history-quote">申请原因：{activeWait.reason}</div>
                        <div className="form-actions">
                          <button type="button" disabled={busy} onClick={() => void handleCancelWait()}>
                            取消本次申请
                          </button>
                        </div>
                      </div>
                    )}

                    {waitPhase === "ready" && activeWait && (
                      <div className="applock-alert ok">
                        <strong>冷却已完成 · 请在确认窗口内手动放行</strong>
                        <div className="applock-countdown">
                          窗口剩余 {formatCountdown(activeWait.expiresAt - nowSec)}
                        </div>
                        <span>
                          确认后仅放行「{resolveAppName(effectiveAppID, state, chosenNames)}」30 分钟（最晚至今日零点）。
                        </span>
                        <div className="al-history-quote">申请原因：{activeWait.reason}</div>
                        <div className="form-actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() => void handleConfirm()}
                          >
                            {busy ? "处理中…" : "确认临时放行"}
                          </button>
                          <button type="button" disabled={busy} onClick={() => void handleCancelWait()}>
                            取消本次申请
                          </button>
                        </div>
                      </div>
                    )}

                    {(waitPhase === "none" || waitPhase === "expired") && (
                      <>
                        {waitPhase === "expired" && (
                          <div className="applock-alert warn">
                            上次 10 分钟确认窗口已过期，如需放行请重新提交 AI 审核。
                          </div>
                        )}
                        {!canStartSchemeA ? (
                          <div className="applock-alert warn">
                            距离上海时间零点已不足 5 分钟（23:55 后无法完成完整等待），请等待零点自动放行或改用下方 B 方案离线密钥。
                          </div>
                        ) : (
                          <>
                            <p className="muted-note">
                              将把理由及目标应用标识交给 Codex 审核，消耗当前账号额度。请勿填写隐私、密钥。审核通过后等待 5 分钟。
                              {state.reviewerAvailable === false && "（当前未检测到本机 Codex 命令行程序，提交可能返回审核不可用。）"}
                            </p>
                            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              <span>
                                紧急解锁原因（1–300 字）· 当前 {reasonCount} 字
                              </span>
                              <textarea
                                aria-label="紧急解锁原因"
                                placeholder="说明具体紧急事项、不能等的原因，以及需要使用此应用完成的动作…"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                              />
                            </label>
                            <div className="form-actions">
                              <button
                                type="button"
                                className="primary"
                                disabled={busy || !reasonValid}
                                onClick={() => void handleBegin()}
                              >
                                {submittingReview ? "审核中…" : "提交 AI 审核"}
                              </button>
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Scheme B */}
          <div className="al-modal-card">
            <div className="al-modal-card-head">
              <h3>B 方案 · 离线恢复密钥</h3>
              <span className="applock-pill ok">全量放行至零点</span>
            </div>
            <p className="muted-note">
              点击后由原生系统安全窗口明文输入你离线抄写的恢复密钥，网页绝不接触或保存密钥。
            </p>
            <div className="form-actions">
              <button
                type="button"
                disabled={busy || !state?.configured}
                onClick={() => void handleRecover()}
              >
                {busy ? "等待原生验证…" : "用离线密钥放行全部应用"}
              </button>
              <button type="button" className="ghost" onClick={() => setShowCli((v) => !v)}>
                {showCli ? "收起终端命令" : "网页不可用时的终端恢复命令"}
              </button>
            </div>
            {showCli && (
              <div className="applock-alert">
                <span>在 macOS 终端运行以下命令并按提示输入密钥（切勿把密钥写在参数或日志里）：</span>
                <code className="applock-code">{OFFLINE_RECOVER_CMD}</code>
                <div className="form-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      void navigator.clipboard?.writeText(OFFLINE_RECOVER_CMD);
                      setCopiedCli(true);
                      window.setTimeout(() => setCopiedCli(false), 2000);
                    }}
                  >
                    {copiedCli ? "已复制命令" : "复制终端命令"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Global Root Host (Mounted once in main.tsx alongside PomodoroNotice) ──────

export function MacAppLockHost({ navigate }: { navigate: Navigate }) {
  const { isBeta } = useReleaseChannel();
  const enabled = isBeta && hasMacAppLock();
  const { state, syncedAtMs, busy, chosenNames } = useAppLockStore();

  const [bannerBlock, setBannerBlock] = useState<AppLockBlock | null>(null);
  const [bannerNote, setBannerNote] = useState("");
  const [unlockedToast, setUnlockedToast] = useState<string[]>([]);
  const [emergencyAppID, setEmergencyAppID] = useState<string | null>(null);
  const seenBlocksRef = useRef(new Set<string>());
  const toastTimerRef = useRef<number | undefined>(undefined);
  const nowSec = useAnchoredUnixNow(state, syncedAtMs, enabled && Boolean(bannerBlock));

  const maybeShowBlock = (status: AppLockStatus) => {
    const blk = status.lastBlock;
    if (!blk) return;
    const age = status.now - blk.at;
    if (age < 0 || age > BLOCK_FRESH_SECONDS) return;
    if (!status.locked.includes(blk.appID)) return;
    const key = `${blk.appID}:${blk.at}:${blk.kind}`;
    if (seenBlocksRef.current.has(key)) return;
    seenBlocksRef.current.add(key);
    setBannerBlock(blk);
  };

  useEffect(() => {
    if (!enabled) {
      setBannerBlock(null);
      setUnlockedToast([]);
      setEmergencyAppID(null);
      window.clearTimeout(toastTimerRef.current);
      resetStoreOnChannelLeave();
      return;
    }

    const onChange = (event: Event) => {
      if (!hasMacAppLock()) return;
      const detail = (event as CustomEvent<{ state: AppLockStatus; unlocked: string[] }>).detail;
      if (!detail?.state) return;
      applyPushStatus(detail.state);
      maybeShowBlock(detail.state);

      setBannerBlock((cur) => {
        if (!cur) return null;
        const age = detail.state.now - cur.at;
        if (age < 0 || age > BLOCK_FRESH_SECONDS || !detail.state.locked.includes(cur.appID)) {
          return null;
        }
        return cur;
      });

      if (detail.unlocked?.length) {
        setUnlockedToast(detail.unlocked);
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => setUnlockedToast([]), 8000);
      }
    };

    window.addEventListener(appLockChanged, onChange);
    void refreshAppLockState({ silent: true }).then((fresh) => {
      if (fresh && hasMacAppLock()) maybeShowBlock(fresh);
    });

    return () => {
      window.removeEventListener(appLockChanged, onChange);
      window.clearTimeout(toastTimerRef.current);
      resetStoreOnChannelLeave();
    };
  }, [enabled]);

  useEffect(() => {
    if (!bannerBlock || !state) return;
    const age = state.now - bannerBlock.at;
    if (age < 0 || age > BLOCK_FRESH_SECONDS || !state.locked.includes(bannerBlock.appID)) {
      setBannerBlock(null);
    }
  }, [bannerBlock, state]);

  if (!enabled) return null;

  const blockAppName = bannerBlock ? resolveAppName(bannerBlock.appID, state, chosenNames) : "";
  const blockRule =
    bannerBlock && state ? state.today.rules.find((r) => r.appID === bannerBlock.appID) : undefined;
  const blockProg = bannerBlock && state ? state.progress[bannerBlock.appID] : undefined;
  const hostCard = aiCardInfo(state, nowSec);
  const showBannerAiCard = Boolean(
    bannerBlock && state && hostCard && hostCard.canUse && state.aiApps.includes(bannerBlock.appID),
  );

  async function handleBannerUseCard() {
    if (!state || !hostCard?.canUse) return;
    setBannerNote("");
    try {
      const next = await runAppLockWrite(() =>
        appLock({ action: "useCard", revision: state.revision }),
      );
      commitCommandState(next);
      setBannerBlock(null);
      const remMin = Math.max(1, Math.ceil(Math.max(0, (next.aiCardUntil ?? 0) - next.now) / 60));
      setUnlockedToast([`今日 AI 卡（约 ${remMin} 分钟）`]);
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setUnlockedToast([]), 8000);
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setBannerNote(msg);
      void refreshAppLockState({ silent: true });
    }
  }

  return (
    <>
      {(bannerBlock || unlockedToast.length > 0) && (
        <div className="applock-floating-stack">
          {bannerBlock && (
            <div
              className={"applock-banner" + (bannerBlock.kind === "hideFailed" ? " hide-failed" : "")}
              role="alert"
            >
              <div className="applock-banner-head">
                <strong>
                  {bannerBlock.kind === "hideFailed"
                    ? `未能自动隐藏「${blockAppName}」窗口`
                    : `「${blockAppName}」当前受限`}
                </strong>
                <button
                  type="button"
                  className="ghost"
                  aria-label="关闭拦截提示"
                  onClick={() => {
                    setBannerBlock(null);
                    setBannerNote("");
                  }}
                >
                  ×
                </button>
              </div>
              <p>
                {bannerBlock.kind === "hideFailed"
                  ? "系统未能隐藏该应用窗口，请手动切回 SELF OS 专注完成今日目标。"
                  : blockRule
                    ? `放行条件：${ruleGateSummary(blockRule)}。`
                    : "该应用当前受自律锁限制。"}
                {blockProg
                  ? ` 今日已记录 ${blockProg.pomodoros} 个番茄钟 · ${formatMinutesFloor(blockProg.seconds)}。`
                  : " 当前正在等待推进台同步进度。"}
              </p>
              {showBannerAiCard && hostCard && hostCard.tonightWindowSec < 900 && (
                <p>
                  提示：距上海时间零点仅剩约 {Math.max(1, Math.floor(hostCard.tonightWindowSec / 60))} 分钟，此刻使用今日 AI 卡最长可用至零点。
                </p>
              )}
              {bannerNote && <p>{bannerNote}</p>}
              <div className="applock-banner-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setBannerBlock(null);
                    setBannerNote("");
                    navigate("practice");
                  }}
                >
                  前往个人推进台
                </button>
                {showBannerAiCard && (
                  <button type="button" disabled={busy} onClick={() => void handleBannerUseCard()}>
                    {busy ? "开启中…" : "使用今日 AI 卡 · 15 分钟"}
                  </button>
                )}
                <button type="button" onClick={() => setEmergencyAppID(bannerBlock.appID)}>
                  紧急解锁
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setBannerBlock(null);
                    setBannerNote("");
                  }}
                >
                  关闭
                </button>
              </div>
            </div>
          )}

          {unlockedToast.length > 0 && (
            <div className="applock-banner unlocked" role="status">
              <div className="applock-banner-head">
                <strong>
                  已放行 · {unlockedToast.map((id) => resolveAppName(id, state, chosenNames)).join("、")}
                </strong>
                <button
                  type="button"
                  className="ghost"
                  aria-label="关闭放行提示"
                  onClick={() => setUnlockedToast([])}
                >
                  ×
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {emergencyAppID !== null && (
        <EmergencyUnlockModal
          initialAppID={emergencyAppID || undefined}
          onClose={() => setEmergencyAppID(null)}
        />
      )}
    </>
  );
}

// ── Main Dedicated App Lock Workbench Page ────────────────────────────────────

type WorkspaceTab = "overview" | "rules" | "history";
type AppFilter = "all" | "locked" | "open";
type HistoryFilter = "all" | "requests" | "grants";

export function MacAppLockPage() {
  const { isBeta } = useReleaseChannel();
  const enabled = isBeta && hasMacAppLock();
  const { state, syncedAtMs, loading, busy, readError, chosenNames } = useAppLockStore();
  const { entities: domainEntities } = useEntities("domain");
  const domains = useMemo(
    () => [...domainEntities].sort((a, b) => Number(a.data.order ?? 0) - Number(b.data.order ?? 0)),
    [domainEntities],
  );
  const domainMap = useMemo(
    () => new Map<string, string>(domains.map((d) => [d.id, str(d, "name")])),
    [domains],
  );

  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [appFilter, setAppFilter] = useState<AppFilter>("all");
  const [inspectorTarget, setInspectorTarget] = useState<"template" | string>("template");
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [template, setTemplate] = useState<RuleConfig>(() => cloneRuleConfig(DEFAULT_RULE_CONFIG));
  const [templateTouched, setTemplateTouched] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const [preAuthPlan, setPreAuthPlan] = useState<AppLockPlan | null>(null);
  const [emergencyModalAppID, setEmergencyModalAppID] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [historyLimit, setHistoryLimit] = useState(30);

  const postSaveTimerRef = useRef<number | undefined>(undefined);
  const midnightTimerRef = useRef<number | undefined>(undefined);
  const nowSec = useAnchoredUnixNow(state, syncedAtMs, enabled);

  useEffect(() => {
    if (!enabled) {
      setDraft(null);
      setPreAuthPlan(null);
      setNotice(null);
      setEmergencyModalAppID(null);
      window.clearTimeout(postSaveTimerRef.current);
      window.clearTimeout(midnightTimerRef.current);
      return;
    }
    void refreshAppLockState();
    const onResume = () => {
      if (!document.hidden && hasMacAppLock()) void refreshAppLockState({ silent: true });
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);
    return () => {
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
      window.clearTimeout(postSaveTimerRef.current);
      window.clearTimeout(midnightTimerRef.current);
    };
  }, [enabled]);

  useEffect(() => {
    window.clearTimeout(midnightTimerRef.current);
    if (!enabled || !state) return;
    const msUntilMidnight = Math.max(1000, (state.midnight - state.now + 1) * 1000);
    if (msUntilMidnight > 24 * 3600 * 1000 + 60_000) return;
    midnightTimerRef.current = window.setTimeout(() => {
      if (hasMacAppLock()) void refreshAppLockState({ silent: true });
    }, msUntilMidnight);
    return () => window.clearTimeout(midnightTimerRef.current);
  }, [enabled, state?.midnight, state?.now]);

  useEffect(() => {
    if (!state) return;
    setDraft((prev) => {
      if (!prev || !prev.dirty) return buildDraftFromState(state);
      return prev;
    });
  }, [state]);

  const card = aiCardInfo(state, nowSec);
  const prevCardStatusRef = useRef(card?.status);
  useEffect(() => {
    const prev = prevCardStatusRef.current;
    prevCardStatusRef.current = card?.status;
    if (enabled && prev === "active" && card?.status === "used" && hasMacAppLock()) {
      void refreshAppLockState({ silent: true });
    }
  }, [enabled, card?.status]);

  const visibleHistory = useMemo(() => {
    const rows = state?.history ?? [];
    if (historyFilter === "requests") {
      return rows.filter((r) => r.kind === "requested");
    }
    if (historyFilter === "grants") {
      return rows.filter((r) => ["temporary", "aiCard", "recovery"].includes(r.kind));
    }
    return rows;
  }, [state?.history, historyFilter]);

  const groupedHistory = useMemo(() => {
    const sliced = visibleHistory.slice(-historyLimit).reverse();
    const groups: { dayKey: string; heading: string; items: typeof sliced }[] = [];
    for (const item of sliced) {
      const dayKey = shanghaiDayKeyFmt.format(new Date(item.at * 1000));
      const last = groups[groups.length - 1];
      if (last && last.dayKey === dayKey) {
        last.items.push(item);
      } else {
        groups.push({
          dayKey,
          heading: formatShanghaiDayHeading(item.at, nowSec),
          items: [item],
        });
      }
    }
    return groups;
  }, [visibleHistory, historyLimit, nowSec]);

  if (!enabled) return null;

  const badge = protectionBadge(state, readError);
  const revisionDrift = Boolean(draft?.dirty && state && draft.baseRevision !== state.revision);
  const canUnregister = Boolean(
    state && !state.today.enabled && !state.tomorrow?.enabled && state.background !== "inactive",
  );

  // Active waits for inline workbench strip
  const activeWaits = state
    ? Object.entries(state.waits).filter(([, w]) => nowSec < w.expiresAt)
    : [];

  // Executive telemetry calculations
  const totalRules = state?.today.rules.length ?? 0;
  const lockedCount = state ? state.today.rules.filter((r) => state.locked.includes(r.appID)).length : 0;
  const openCount = totalRules - lockedCount;
  const untilMidnightSec = state ? Math.max(0, state.midnight - nowSec) : 0;

  const primaryGoalTelemetry = (() => {
    if (!state || totalRules === 0) return { main: "—", sub: "尚未添加受限应用", tone: "" };
    if (!state.today.enabled) return { main: "已停用", sub: "当前未限制应用", tone: "" };
    if (lockedCount === 0) return { main: "100%", sub: "今日全部受限应用已放行", tone: "ok" };
    // Pick the first locked rule with pomodoro or minute target to summarize real progress
    const targetRule =
      state.today.rules.find(
        (r) => state.locked.includes(r.appID) && (r.pomodoros !== undefined || r.minutes !== undefined),
      ) ?? state.today.rules[0];
    const prog = state.progress[targetRule.appID];
    if (!prog) return { main: "等待同步", sub: "正在读取推进台记录", tone: "" };
    if (targetRule.pomodoros !== undefined) {
      const subMin =
        targetRule.minutes !== undefined
          ? `有效时长 ${Math.floor(prog.seconds / 60)} / ${targetRule.minutes} 分钟`
          : `已专注 ${formatMinutesFloor(prog.seconds)}`;
      return {
        main: `${prog.pomodoros} / ${targetRule.pomodoros} 番茄`,
        sub: subMin,
        tone: prog.pomodoros >= targetRule.pomodoros ? "ok" : "",
      };
    }
    if (targetRule.minutes !== undefined) {
      const mins = Math.floor(prog.seconds / 60);
      return {
        main: `${mins} / ${targetRule.minutes} 分`,
        sub: `已完成 ${prog.pomodoros} 个完整番茄钟`,
        tone: mins >= targetRule.minutes ? "ok" : "",
      };
    }
    return {
      main: targetRule.clockMinute !== undefined ? `${formatClockMinute(targetRule.clockMinute)} 后` : "按时刻",
      sub: "到达设定时刻后自动放行",
      tone: "",
    };
  })();

  const filteredTodayRules = (state?.today.rules ?? []).filter((r) => {
    const isLocked = state!.locked.includes(r.appID);
    if (appFilter === "locked") return isLocked;
    if (appFilter === "open") return !isLocked;
    return true;
  });

  // Resolve current Rule Studio selection
  const activeDraftRule =
    inspectorTarget !== "template"
      ? draft?.rules.find((r) => r.appID === inspectorTarget) ?? draft?.rules[0] ?? null
      : null;
  const resolvedInspectorTarget: "template" | string =
    inspectorTarget === "template"
      ? "template"
      : activeDraftRule
        ? activeDraftRule.appID
        : "template";

  function openRuleStudio(targetAppID?: string) {
    setNotice(null);
    setPreAuthPlan(null);
    if (targetAppID) {
      setInspectorTarget(targetAppID);
    } else if (draft?.rules[0]) {
      setInspectorTarget(draft.rules[0].appID);
    } else {
      setInspectorTarget("template");
    }
    setTab("rules");
  }

  function mutateDraft(updater: (prev: DraftState) => DraftState) {
    setDraft((prev) => {
      const base = prev ?? (state ? buildDraftFromState(state) : null);
      if (!base) return prev;
      return { ...updater(base), dirty: true };
    });
    setPreAuthPlan(null);
  }

  async function handleChooseApp() {
    if (!state) return;
    setNotice(null);
    try {
      const chosen = await runAppLockWrite(() => chooseLockedApp());
      recordChosenAppName(chosen.appID, chosen.name);
      setInspectorTarget(chosen.appID);
      mutateDraft((prev) => {
        if (prev.rules.some((r) => r.appID === chosen.appID)) return prev;
        const seed = templateTouched
          ? template
          : prev.rules[0]
            ? cloneRuleConfig(prev.rules[0])
            : template;
        return {
          ...prev,
          enabled: !state.configured ? true : prev.enabled,
          rules: [...prev.rules, { appID: chosen.appID, ...cloneRuleConfig(seed) }],
        };
      });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "error", text: msg });
    }
  }

  function applyTemplateToAll() {
    if (!draft || draft.rules.length === 0) return;
    if (template.domainMode === "selected" && template.domains.length === 0) {
      setNotice({
        tone: "warn",
        text: "统一模板选择了「指定领域」，请先至少勾选 1 个领域再套用。",
      });
      return;
    }
    const count = draft.rules.length;
    mutateDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => ({ appID: r.appID, ...cloneRuleConfig(template) })),
    }));
    setNotice({
      tone: "ok",
      text: `已将统一模板套用到全部 ${count} 个受限应用，可继续单独微调或直接保存。`,
    });
  }

  async function executeSave(plan: AppLockPlan, revision: string, wasUnconfigured: boolean) {
    setNotice(null);
    setPreAuthPlan(null);
    try {
      const saved = await runAppLockWrite(() => appLock({ action: "save", revision, plan }));
      commitCommandState(saved);
      setDraft(buildDraftFromState(saved));
      setTab("overview");

      if (saved.today.enabled && !saved.monitorRunning) {
        setNotice({ tone: "warn", text: "规则已保存，正在等待后台监听进程启动并确认运行状态…" });
        window.clearTimeout(postSaveTimerRef.current);
        postSaveTimerRef.current = window.setTimeout(() => {
          void refreshAppLockState({ silent: true }).then((recheck) => {
            if (!recheck) return;
            if (recheck.today.enabled && recheck.background === "enabled" && recheck.monitorRunning) {
              setNotice({ tone: "ok", text: "自律锁规则已生效，后台保护运行中。" });
            } else if (recheck.today.enabled && !recheck.monitorRunning) {
              setNotice({
                tone: "warn",
                text: "规则已保存，但后台监听尚未持有运行锁。请检查系统设置「登录项与扩展」或稍后点击刷新。",
              });
            }
          });
        }, 1500);
      } else if (saved.tomorrow) {
        setNotice({
          tone: "ok",
          text: "已保存：收紧或新增部分已立即生效，放宽/停用/删除部分将在上海时间次日零点生效。",
        });
      } else if (saved.today.enabled) {
        setNotice({ tone: "ok", text: "自律锁规则已保存并生效。" });
      } else {
        setNotice({ tone: "ok", text: "自律锁已停用。" });
      }
    } catch (err) {
      const code = err instanceof Error ? err.message.trim() : "";
      const baseMsg = translateAppLockError(err);
      if (["stale", "backgroundApproval", "busy", "alreadySetup"].includes(code)) {
        const refreshed = await refreshAppLockState({ silent: true });
        if (wasUnconfigured && refreshed && !refreshed.configured) {
          setNotice({
            tone: "warn",
            text:
              code === "backgroundApproval"
                ? `${baseMsg}（本次未生成新密钥；批准系统后台运行后，回到这里再点保存即可一次完成抄录与启用。）`
                : `${baseMsg} 本次保存尚未完成，刚才抄录的密钥尚未生效；完成授权或核对后再次保存时，系统会生成一份新的恢复密钥。`,
          });
          return;
        }
      }
      if (baseMsg) {
        setNotice({
          tone: code === "backgroundApproval" || code === "stale" ? "warn" : "error",
          text: baseMsg,
        });
      }
    }
  }

  function handleSaveClick() {
    if (!state || !draft) return;
    setNotice(null);
    if (draft.baseRevision !== state.revision) {
      setNotice({
        tone: "warn",
        text: "本机自律锁状态已在编辑期间变化，请先核对最新状态，选择「丢弃草稿并加载最新」或「我已核对，基于当前版本提交」。",
      });
      return;
    }
    const { plan, error } = compileDraftPlan(draft, state, chosenNames);
    if (!plan) {
      setNotice({ tone: "error", text: error ?? "规则配置无效。" });
      return;
    }
    if (!state.configured) {
      setPreAuthPlan(plan);
      return;
    }
    void executeSave(plan, draft.baseRevision, false);
  }

  async function handleCancelTomorrow() {
    if (!state?.tomorrow) return;
    if (
      !window.confirm(
        draft?.dirty
          ? "取消明日改动也会丢弃未保存的草稿。确定恢复为今日规则吗？"
          : "确定取消全部待明日零点生效的改动，恢复为今日正在执行的规则吗？",
      )
    ) {
      return;
    }
    setNotice(null);
    const fresh = await refreshAppLockState({ silent: true });
    if (!fresh) return;
    if (!fresh.tomorrow) {
      setNotice({ tone: "ok", text: "当前已没有待生效的明日改动。" });
      return;
    }
    await executeSave(clonePlan(fresh.today), fresh.revision, false);
  }

  async function handleUnregister() {
    if (!canUnregister) return;
    if (!window.confirm("确定移除 SELF OS 自律锁的 macOS 系统登录项后台注册吗？")) return;
    setNotice(null);
    try {
      const next = await runAppLockWrite(() => appLock({ action: "unregister" }));
      commitCommandState(next);
      setNotice({ tone: "ok", text: "已移除自律锁的系统后台注册。" });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "error", text: msg });
      void refreshAppLockState({ silent: true });
    }
  }

  async function handleCancelRecovery() {
    if (!state?.recoveredUntil || state.recoveredUntil <= nowSec) return;
    setNotice(null);
    try {
      const next = await runAppLockWrite(() => appLock({ action: "cancelRecovery" }));
      commitCommandState(next);
      setNotice({ tone: "ok", text: "已取消离线密钥放行，未达到目标的应用已恢复锁定。" });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "error", text: msg });
      void refreshAppLockState({ silent: true });
    }
  }

  async function handleUseCard() {
    if (!state || !card?.canUse) return;
    setNotice(null);
    try {
      const next = await runAppLockWrite(() =>
        appLock({ action: "useCard", revision: state.revision }),
      );
      commitCommandState(next);
      const remMin = Math.max(1, Math.ceil(Math.max(0, (next.aiCardUntil ?? 0) - next.now) / 60));
      setNotice({
        tone: "ok",
        text: next.aiCardUntil
          ? `已开启今日 AI 卡，所有已设限的 AI 应用共享放行约 ${remMin} 分钟（至上海时间 ${formatShanghaiTime(next.aiCardUntil)}，不可暂停）。`
          : "已开启今日 AI 卡。",
      });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "warn", text: msg });
      void refreshAppLockState({ silent: true });
    }
  }

  async function handleInlineConfirmWait(appID: string) {
    setNotice(null);
    try {
      const next = await runAppLockWrite(() => appLock({ action: "confirm", appID }));
      commitCommandState(next);
      const until = next.passes[appID];
      const name = resolveAppName(appID, next, chosenNames);
      setNotice({
        tone: "ok",
        text: until
          ? `已临时放行「${name}」至上海时间 ${formatShanghaiTime(until)}。`
          : `已临时放行「${name}」。`,
      });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "warn", text: msg });
      void refreshAppLockState({ silent: true });
    }
  }

  async function handleInlineCancelWait(appID: string) {
    setNotice(null);
    try {
      const next = await runAppLockWrite(() => appLock({ action: "cancel", appID }));
      commitCommandState(next);
      setNotice({ tone: "ok", text: "已取消本次临时解锁申请。" });
    } catch (err) {
      const msg = translateAppLockError(err);
      if (msg) setNotice({ tone: "warn", text: msg });
      void refreshAppLockState({ silent: true });
    }
  }

  return (
    <div className="applock-panel">
      <Heading
        eyebrow="APP LOCK · MAC"
        title="应用锁"
        description="按推进台真实专注进度控制本机软件访问；规则与记录仅保存在这台 Mac。"
      >
        <span className={`applock-pill ${badge.tone}`}>
          <i className="dot" />
          {badge.label}
        </span>
        <button
          type="button"
          className="ghost"
          title="刷新状态"
          aria-label="刷新状态"
          disabled={loading || busy}
          onClick={() => void refreshAppLockState()}
        >
          <Icon name="sync" />
        </button>
        {state?.configured && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setEmergencyModalAppID(state.locked[0] ?? "")}
          >
            紧急解锁
          </button>
        )}
      </Heading>

      {/* Primary Workspace Sub-Navigation */}
      <div className="al-subbar">
        <div className="al-tabs" role="tablist" aria-label="应用锁视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "overview"}
            className={tab === "overview" ? "active" : ""}
            onClick={() => setTab("overview")}
          >
            今日状态
            {totalRules > 0 && <span className="al-tab-count">{lockedCount}/{totalRules}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "rules"}
            className={tab === "rules" ? "active" : ""}
            onClick={() => openRuleStudio(inspectorTarget === "template" ? undefined : inspectorTarget)}
          >
            规则编排
            {draft?.dirty && <i className="al-unsaved-dot" aria-label="有未保存草稿" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "history"}
            className={tab === "history" ? "active" : ""}
            onClick={() => setTab("history")}
          >
            解锁记录
            {state && state.history.length > 0 && (
              <span className="al-tab-count">{state.history.length}</span>
            )}
          </button>
        </div>

        {state && (
          <div className="al-subbar-meta">
            <span>
              后台：{state.background === "enabled" ? "已授权" : state.background === "requiresApproval" ? "待批准" : "未注册"}
              {" · "}
              守护：{state.monitorRunning ? "运行中" : "未运行"}
            </span>
            <span>
              {state.observedAt ? `推进台同步 ${formatShanghaiTime(state.observedAt)}` : "等待推进台同步"}
            </span>
          </div>
        )}
      </div>

      {loading && !state && <div className="quiet-empty">正在读取本机自律锁状态…</div>}
      {readError && (
        <div className="applock-alert error" role="alert">
          <strong>状态读取失败</strong>
          <span>{readError}</span>
        </div>
      )}
      {notice && (
        <div className={`applock-alert ${notice.tone}`} role="status">
          {notice.text}
        </div>
      )}

      {state && (
        <>
          {/* Executive Telemetry Strip */}
          <div className="al-metrics">
            <div className="al-metric">
              <span className="al-metric-label">当前受限应用</span>
              <strong className={"al-metric-value" + (totalRules > 0 && lockedCount === 0 ? " ok" : "")}>
                {totalRules === 0 ? "0" : `${lockedCount} / ${totalRules}`}
              </strong>
              <span className="al-metric-sub">
                {totalRules === 0
                  ? "点击规则编排添加应用"
                  : state.recoveredUntil && state.recoveredUntil > nowSec
                    ? `密钥全量放行至 ${formatShanghaiTime(state.recoveredUntil)}`
                    : lockedCount === 0
                      ? "今日已全部放行"
                      : `${openCount} 款已放行 · ${lockedCount} 款锁定中`}
              </span>
            </div>

            <div className="al-metric">
              <span className="al-metric-label">今日主线进度</span>
              <strong className={"al-metric-value " + primaryGoalTelemetry.tone}>
                {primaryGoalTelemetry.main}
              </strong>
              <span className="al-metric-sub">{primaryGoalTelemetry.sub}</span>
            </div>

            <div className="al-metric">
              <span className="al-metric-label">每日 AI 卡</span>
              <strong
                className={
                  "al-metric-value" +
                  (card?.status === "active" ? " ok" : card?.canUse ? "" : "")
                }
              >
                {!card
                  ? "不可用"
                  : card.status === "active"
                    ? formatCountdown(card.remainingSec)
                    : card.status === "used"
                      ? "今日已用"
                      : `${Math.min(15, Math.ceil(card.tonightWindowSec / 60))} 分钟`}
              </strong>
              <span className="al-metric-sub">
                {!card
                  ? "需新版 Mac 壳支持"
                  : card.status === "active" && card.until
                    ? `共享放行至 ${formatShanghaiTime(card.until)}`
                    : card.status === "used"
                      ? "明日 00:00 刷新，不结转"
                      : card.canUse
                        ? `覆盖 ${card.lockedAIApps.length} 款锁定中的 AI 应用`
                        : "当前无锁定中的 AI 应用"}
              </span>
            </div>

            <div className="al-metric">
              <span className="al-metric-label">距次日零点</span>
              <strong className="al-metric-value">{formatHoursMinutes(untilMidnightSec)}</strong>
              <span className="al-metric-sub">北京时间 00:00 刷新规则与额度</span>
            </div>
          </div>

          {/* ════════════════ TAB 1 · TODAY OVERVIEW ════════════════ */}
          {tab === "overview" && (
            <>
              {state.background === "requiresApproval" && (
                <div className="applock-alert warn">
                  <strong>需要在 macOS 系统设置中允许后台活动</strong>
                  <span>
                    请打开「系统设置 → 通用 → 登录项与扩展」，开启 SELF OS 的后台运行权限，然后回到这里点刷新并重新保存。
                  </span>
                </div>
              )}

              {state.recoveredUntil && state.recoveredUntil > nowSec && (
                <div className="applock-alert ok">
                  <div className="al-strip-row">
                    <div>
                      <strong>离线密钥全量放行中</strong>
                      <div>有效至北京时间 {formatShanghaiTime(state.recoveredUntil)}，如需提前恢复限制可随时取消。</div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCancelRecovery()}
                    >
                      {busy ? "处理中…" : "恢复锁定（取消放行）"}
                    </button>
                  </div>
                </div>
              )}

              {/* Live In-Flight Codex Review or 5-Minute Cooldown Strip */}
              {state.reviewing && (
                <div className="applock-alert warn">
                  <div className="al-strip-row">
                    <div>
                      <strong>
                        正在进行 Codex AI 审核 · {resolveAppName(state.reviewing, state, chosenNames)}
                      </strong>
                      <div>审核通过后才会进入 5 分钟冷却；若需立刻放行，可点右上角「紧急解锁」使用离线密钥。</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEmergencyModalAppID(state.reviewing ?? "")}
                    >
                      查看审核
                    </button>
                  </div>
                </div>
              )}

              {activeWaits.map(([appID, wait]) => {
                const isReady = nowSec >= wait.readyAt;
                const name = resolveAppName(appID, state, chosenNames);
                return (
                  <div
                    key={appID}
                    className={"applock-alert " + (isReady ? "ok" : "warn")}
                  >
                    <div className="al-strip-row">
                      <div className="al-strip-inline">
                        <strong>
                          {isReady
                            ? `冷却已完成 · 可立即临时放行「${name}」`
                            : `临时解锁冷却中 · 「${name}」`}
                        </strong>
                        <span>
                          {isReady
                            ? `确认窗口剩余 ${formatCountdown(wait.expiresAt - nowSec)}（放行 30 分钟）`
                            : `还需等待 ${formatCountdown(wait.readyAt - nowSec)} · 窗口 ${formatShanghaiTime(wait.readyAt)}–${formatShanghaiTime(wait.expiresAt)}`}
                        </span>
                      </div>
                      <div className="form-actions">
                        {isReady && (
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() => void handleInlineConfirmWait(appID)}
                          >
                            确认临时放行
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleInlineCancelWait(appID)}
                        >
                          取消申请
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {state.tomorrow && (
                <div className="applock-alert warn">
                  <div className="al-strip-row">
                    <div className="al-strip-inline">
                      <strong>
                        明日零点待生效变更 ·{" "}
                        {state.tomorrow.enabled
                          ? `共 ${state.tomorrow.rules.length} 个应用`
                          : "停用应用锁"}
                      </strong>
                      <span>放宽、移除或停用会在北京时间次日 00:00 自动切换</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCancelTomorrow()}
                    >
                      取消待生效改动
                    </button>
                  </div>
                  {state.tomorrow.rules.length > 0 && (
                    <details>
                      <summary>展开明日规则明细</summary>
                      <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                        {state.tomorrow.rules.map((r) => (
                          <span key={r.appID}>
                            {resolveAppName(r.appID, state, chosenNames)} · {ruleGateSummary(r)}（
                            {domainScopeSummary(r, domainMap).text}）
                          </span>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}

              <div className="al-overview-grid">
                {/* Left Main Column: Live App Roster */}
                <section className="al-card">
                  <div className="al-card-head">
                    <h2>
                      今日受限应用
                      <small>{totalRules}</small>
                    </h2>
                    <div className="form-actions">
                      {lockedCount > 0 && openCount > 0 && (
                        <div className="segmented" role="group" aria-label="筛选应用状态">
                          <button
                            type="button"
                            className={appFilter === "all" ? "active" : ""}
                            onClick={() => setAppFilter("all")}
                          >
                            全部 {totalRules}
                          </button>
                          <button
                            type="button"
                            className={appFilter === "locked" ? "active" : ""}
                            onClick={() => setAppFilter("locked")}
                          >
                            受限 {lockedCount}
                          </button>
                          <button
                            type="button"
                            className={appFilter === "open" ? "active" : ""}
                            onClick={() => setAppFilter("open")}
                          >
                            已放行 {openCount}
                          </button>
                        </div>
                      )}
                      <button type="button" onClick={() => openRuleStudio()}>
                        <Icon name="sliders" size={13} /> 编辑规则
                      </button>
                    </div>
                  </div>

                  {totalRules === 0 ? (
                    <div className="al-empty-state">
                      <div className="al-empty-icon">
                        <Icon name="appLock" size={22} />
                      </div>
                      <strong>尚未配置受限应用</strong>
                      <p>
                        选择这台 Mac 上容易让你分心的软件，设定番茄钟、有效时长或时刻门槛；未达标前应用会自动拦截。
                      </p>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => openRuleStudio()}
                      >
                        开始编排规则
                      </button>
                    </div>
                  ) : (
                    <div className="al-app-list">
                      {filteredTodayRules.map((rule) => {
                        const id = rule.appID;
                        const name = resolveAppName(id, state, chosenNames);
                        const status = ruleRuntimeBadge(rule, state, nowSec);
                        const scope = domainScopeSummary(rule, domainMap);
                        const isLocked = state.locked.includes(id);
                        const isAI = state.aiApps?.includes(id);
                        const wait = state.waits[id];
                        const multiGate =
                          [rule.pomodoros, rule.minutes, rule.clockMinute].filter(
                            (v) => v !== undefined,
                          ).length > 1;
                        return (
                          <div className="al-app-row" key={id}>
                            <div className="al-app-identity">
                              <div className={`al-monogram ${status.tone}`} aria-hidden="true">
                                {Array.from(name)[0]?.toUpperCase() || "?"}
                                <span className="al-mono-state" />
                              </div>
                              <div className="al-app-info">
                                <div className="al-app-title-line">
                                  <strong title={id}>{name}</strong>
                                  {isAI && <span className="al-ai-badge">AI</span>}
                                </div>
                                <span
                                  className={"al-app-scope" + (scope.missingCount ? " warn" : "")}
                                >
                                  {scope.text}
                                  {multiGate && (rule.mode === "all" ? " · 全部满足" : " · 满足任一")}
                                  {scope.missingCount > 0 && " · 含已删除领域"}
                                </span>
                              </div>
                            </div>

                            <TactileGoalMeter
                              rule={rule}
                              progress={state.progress[id]}
                              nowSec={nowSec}
                              midnight={state.midnight}
                            />

                            <div className="al-app-actions">
                              <span className={`applock-pill ${status.tone}`}>
                                <i className="dot" />
                                {status.label}
                              </span>
                              <div className="al-app-action-btns">
                                {isLocked && (
                                  <button
                                    type="button"
                                    className="ghost"
                                    disabled={busy}
                                    onClick={() => setEmergencyModalAppID(id)}
                                  >
                                    {wait && nowSec < wait.expiresAt ? "查看冷却" : "申请解锁"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="ghost"
                                  title={`编辑 ${name} 的规则`}
                                  aria-label={`编辑 ${name} 的规则`}
                                  onClick={() => openRuleStudio(id)}
                                >
                                  <Icon name="edit" size={13} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="al-card-foot">
                    <span>仅保存于当前 Mac · 切回正式版后已启用规则仍继续生效</span>
                    <span>
                      {state.observedAt
                        ? `上次同步 ${formatShanghaiTime(state.observedAt)}`
                        : "等待推进台同步"}
                    </span>
                  </div>
                </section>

                {/* Right Rail: Daily AI Pass + Emergency Hatch + Recent Feed */}
                <aside className="al-rail">
                  {card && (
                    <section className={"al-pass-card" + (card.status === "active" ? " active" : "")}>
                      <div className="al-pass-head">
                        <h2>
                          <Icon name="sparkles" size={14} /> 每日 AI 卡
                        </h2>
                        <span
                          className={
                            "applock-pill " +
                            (card.status === "active"
                              ? "ok"
                              : card.status === "used"
                                ? "neutral"
                                : card.canUse
                                  ? "warn"
                                  : "neutral")
                          }
                        >
                          <i className="dot" />
                          {card.status === "active"
                            ? "使用中"
                            : card.status === "used"
                              ? "今日已用"
                              : card.canUse
                                ? "今日可用"
                                : "无需使用"}
                        </span>
                      </div>

                      <div className="al-pass-readout">
                        <strong>
                          {card.status === "active"
                            ? formatCountdown(card.remainingSec)
                            : card.status === "used"
                              ? "00:00"
                              : `${String(Math.min(15, Math.ceil(card.tonightWindowSec / 60))).padStart(2, "0")}:00`}
                        </strong>
                        <span>
                          {card.status === "active"
                            ? "剩余倒计时"
                            : card.status === "used"
                              ? "明日 00:00 刷新"
                              : "共享 15 分钟"}
                        </span>
                      </div>

                      <div className="al-pass-bars" aria-hidden="true">
                        {Array.from({ length: 15 }, (_, i) => {
                          const activeSec =
                            card.status === "unused"
                              ? Math.min(900, card.tonightWindowSec)
                              : card.remainingSec;
                          return <i key={i} className={i * 60 < activeSec ? "filled" : ""} />;
                        })}
                      </div>

                      {card.configuredAIApps.length > 0 && (
                        <div className="al-pass-covered">
                          覆盖 AI 应用：
                          {card.configuredAIApps
                            .map((id) => resolveAppName(id, state, chosenNames))
                            .join("、")}
                        </div>
                      )}

                      <p className="al-pass-copy">
                        {card.status === "active" && card.until
                          ? `共享放行至北京时间 ${formatShanghaiTime(card.until)}，倒计时不可暂停，退出或重启不重置。`
                          : card.status === "used"
                            ? "今日 AI 卡已用完，北京时间次日 00:00 刷新，不结转。"
                            : card.canUse && card.tonightWindowSec < 900
                              ? `距零点仅剩约 ${Math.max(1, Math.floor(card.tonightWindowSec / 60))} 分钟，此刻使用最长可用至零点。`
                              : "已设限的原生名单 AI 应用共享 15 分钟，不可暂停；每日零点刷新，不累积。"}
                      </p>

                      {card.canUse && (
                        <button
                          type="button"
                          className="primary"
                          disabled={busy}
                          onClick={() => void handleUseCard()}
                        >
                          {busy
                            ? "开启中…"
                            : card.tonightWindowSec < 900
                              ? "使用今日 AI 卡 · 至零点"
                              : "使用今日 AI 卡 · 15 分钟"}
                        </button>
                      )}
                    </section>
                  )}

                  {state.configured && (
                    <section className="al-card al-escape-card">
                      <div className="al-pass-head">
                        <h2>
                          <Icon name="dept-shield" size={14} /> 应急通道
                        </h2>
                      </div>
                      <div className="al-escape-list">
                        <div className="al-escape-item">
                          <strong>A 方案 · Codex 审核</strong>
                          <span>5 分钟冷却 · 放行 30 分</span>
                        </div>
                        <div className="al-escape-item">
                          <strong>B 方案 · 离线密钥</strong>
                          <span>全量放行至零点</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setEmergencyModalAppID(state.locked[0] ?? "")}
                      >
                        打开紧急解锁
                      </button>
                    </section>
                  )}

                  <section className="al-card">
                    <div className="al-card-head">
                      <h2>最近动态</h2>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setTab("history")}
                      >
                        全部 <Icon name="chevron-right" size={12} />
                      </button>
                    </div>
                    {state.history.length === 0 ? (
                      <div style={{ padding: "14px 16px" }}>
                        <small>本机暂无解锁申请或放行记录</small>
                      </div>
                    ) : (
                      <div className="al-mini-feed">
                        {state.history
                          .slice(-4)
                          .reverse()
                          .map((item, idx) => (
                            <div className="al-mini-event" key={`${item.at}-${item.kind}-${idx}`}>
                              <div className="al-mini-event-top">
                                <strong>{historyLabels[item.kind] ?? "其他记录"}</strong>
                                <time>{formatShanghaiDateTime(item.at)}</time>
                              </div>
                              {(item.appID || item.reason) && (
                                <small>
                                  {item.kind !== "aiCard" && item.appID
                                    ? resolveAppName(item.appID, state, chosenNames)
                                    : ""}
                                  {item.kind !== "aiCard" && item.appID && item.reason ? " · " : ""}
                                  {item.reason ?? ""}
                                </small>
                              )}
                            </div>
                          ))}
                      </div>
                    )}
                  </section>
                </aside>
              </div>
            </>
          )}

          {/* ════════════════ TAB 2 · INLINE RULE STUDIO ════════════════ */}
          {tab === "rules" && draft && (
            <>
              <div className="al-studio-bar">
                <label className="al-switch-label">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) =>
                      mutateDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                  />
                  <span>
                    启用本机应用自律锁
                    <span className="al-switch-hint">
                      基于{state.tomorrow ? "明日待生效规则" : "今日规则"}编辑 · 收紧立即生效，放宽或停用次日零点生效
                    </span>
                  </span>
                </label>

                <div className="form-actions">
                  {canUnregister && (
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => void handleUnregister()}
                    >
                      移除系统后台注册
                    </button>
                  )}
                  {draft.dirty && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDraft(buildDraftFromState(state));
                        setPreAuthPlan(null);
                        setNotice(null);
                      }}
                    >
                      放弃草稿
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || revisionDrift || (!draft.dirty && state.configured)}
                    onClick={handleSaveClick}
                  >
                    {busy
                      ? "保存中…"
                      : !state.configured
                        ? "保存并首次启用自律锁"
                        : "保存规则"}
                  </button>
                </div>
              </div>

              {draft.dirty && (
                <div className="applock-alert warn">
                  <div className="al-strip-row">
                    <strong>
                      {revisionDrift
                        ? "本机状态在编辑期间已更新（跨零点或其他操作）"
                        : "有未保存的规则草稿（离开应用锁页面后不会自动保存）"}
                    </strong>
                    {revisionDrift && (
                      <div className="form-actions">
                        <button
                          type="button"
                          onClick={() => {
                            setDraft(buildDraftFromState(state));
                            setNotice(null);
                          }}
                        >
                          丢弃草稿并加载最新
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDraft((prev) =>
                              prev ? { ...prev, baseRevision: state.revision } : prev,
                            );
                            setNotice({ tone: "ok", text: "已确认核对最新状态，可继续保存当前草稿。" });
                          }}
                        >
                          我已核对，基于当前版本提交
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {preAuthPlan && !state.configured && (
                <div className="applock-preauth" role="region" aria-label="首次启用自律锁确认">
                  <strong>首次启用前请核对以下规则与流程</strong>
                  <ul>
                    {preAuthPlan.rules.map((r) => (
                      <li key={r.appID}>
                        {resolveAppName(r.appID, state, chosenNames)}：{ruleGateSummary(r)}（
                        {domainScopeSummary(r, domainMap).text}）
                      </li>
                    ))}
                  </ul>
                  <p className="muted-note">
                    1. 首次启用后将<strong>立即生效</strong>并限制尚未达标的应用；后续新增或收紧立即生效，放宽、删除或停用将在<strong>北京时间次日零点</strong>生效。
                  </p>
                  <p className="muted-note">
                    2. 系统会先检查并注册后台登录项权限（未批准时会先打开系统设置，不会白抄密钥）；权限就绪后原生窗口将生成随机离线恢复密钥，请离线抄写并以<strong>明文输入核对</strong>。
                  </p>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void executeSave(preAuthPlan, draft.baseRevision, true)}
                    >
                      {busy ? "等待原生授权…" : "确认规则并生成离线恢复密钥"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setPreAuthPlan(null)}>
                      返回修改
                    </button>
                  </div>
                </div>
              )}

              <div className="al-studio-split">
                {/* Left Roster */}
                <aside className="al-roster" aria-label="受限应用编排列表">
                  <button
                    type="button"
                    className={
                      "al-roster-item template-entry" +
                      (resolvedInspectorTarget === "template" ? " active" : "")
                    }
                    onClick={() => {
                      if (!templateTouched && draft.rules[0]) {
                        setTemplate(cloneRuleConfig(draft.rules[0]));
                      }
                      setInspectorTarget("template");
                    }}
                  >
                    <div className="al-roster-item-top">
                      <strong>✦ 统一规则模板</strong>
                      <span className="al-ai-badge">批量</span>
                    </div>
                    <small>一键套用到全部应用 · 新应用默认继承</small>
                  </button>

                  <div className="al-roster-group-label">
                    <span>受限应用</span>
                    <span>{draft.rules.length} / 64</span>
                  </div>

                  {draft.rules.length === 0 ? (
                    <div style={{ padding: "12px 14px" }}>
                      <small>尚未添加应用，请点击下方按钮选择本机软件。</small>
                    </div>
                  ) : (
                    draft.rules.map((r) => {
                      const name = resolveAppName(r.appID, state, chosenNames);
                      const hasMissing = r.domains.some((id) => !domainMap.has(id));
                      return (
                        <button
                          key={r.appID}
                          type="button"
                          className={
                            "al-roster-item" +
                            (resolvedInspectorTarget === r.appID ? " active" : "")
                          }
                          onClick={() => setInspectorTarget(r.appID)}
                        >
                          <div className="al-roster-item-top">
                            <strong>{name}</strong>
                            {state.aiApps?.includes(r.appID) && (
                              <span className="al-ai-badge">AI</span>
                            )}
                          </div>
                          <small style={hasMissing ? { color: "var(--warn)" } : undefined}>
                            {draftGateShortSummary(r)}
                            {hasMissing ? " · 含已删除领域" : ""}
                          </small>
                        </button>
                      );
                    })
                  )}

                  <div className="al-roster-foot">
                    <button
                      type="button"
                      disabled={busy || draft.rules.length >= 64}
                      onClick={() => void handleChooseApp()}
                    >
                      ＋ 选择受限应用
                    </button>
                  </div>
                </aside>

                {/* Right Inspector */}
                <section className="al-inspector" aria-label="规则详细配置">
                  {resolvedInspectorTarget === "template" ? (
                    <>
                      <div className="al-inspector-head">
                        <div>
                          <h3>✦ 统一规则模板</h3>
                          <span className="al-bundle-id">
                            配置通用门槛并一键套用到所有受限应用；下方或左侧任意应用仍可单独微调。
                          </span>
                        </div>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || draft.rules.length === 0}
                          onClick={applyTemplateToAll}
                        >
                          套用到全部受限应用{draft.rules.length > 0 ? `（${draft.rules.length} 个）` : ""}
                        </button>
                      </div>

                      <RuleFieldsEditor
                        value={template}
                        labelPrefix="统一模板"
                        domains={domains}
                        domainMap={domainMap}
                        onChange={(updater) => {
                          setTemplateTouched(true);
                          setTemplate((prev) => updater(prev));
                        }}
                      />
                    </>
                  ) : activeDraftRule ? (
                    <>
                      <div className="al-inspector-head">
                        <div>
                          <h3>
                            {resolveAppName(activeDraftRule.appID, state, chosenNames)}
                            {state.aiApps?.includes(activeDraftRule.appID) && (
                              <span className="al-ai-badge">AI</span>
                            )}
                          </h3>
                          <span className="al-bundle-id">{activeDraftRule.appID}</span>
                        </div>
                        <div className="form-actions">
                          {draft.rules.length >= 2 && (
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => {
                                setTemplate(cloneRuleConfig(activeDraftRule));
                                setTemplateTouched(true);
                                setInspectorTarget("template");
                                setNotice({
                                  tone: "ok",
                                  text: `已将「${resolveAppName(activeDraftRule.appID, state, chosenNames)}」载入统一模板，点「套用到全部受限应用」即可批量同步。`,
                                });
                              }}
                            >
                              设为统一模板
                            </button>
                          )}
                          <button
                            type="button"
                            className="danger"
                            onClick={() => {
                              const removing = activeDraftRule.appID;
                              const nextRules = draft.rules.filter((r) => r.appID !== removing);
                              mutateDraft((prev) => ({ ...prev, rules: nextRules }));
                              setInspectorTarget(nextRules[0]?.appID ?? "template");
                            }}
                          >
                            移除应用
                          </button>
                        </div>
                      </div>

                      <RuleFieldsEditor
                        value={activeDraftRule}
                        labelPrefix={resolveAppName(activeDraftRule.appID, state, chosenNames)}
                        domains={domains}
                        domainMap={domainMap}
                        onChange={(updater) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            rules: prev.rules.map((r) =>
                              r.appID === activeDraftRule.appID
                                ? { appID: r.appID, ...updater(r) }
                                : r,
                            ),
                          }))
                        }
                      />
                    </>
                  ) : null}
                </section>
              </div>
            </>
          )}

          {/* ════════════════ TAB 3 · DATE-GROUPED HISTORY ════════════════ */}
          {tab === "history" && (
            <section className="al-history-card">
              <div className="al-card-head">
                <h2>
                  本机解锁记录
                  <small>{visibleHistory.length} 条</small>
                </h2>
                <div className="segmented" role="group" aria-label="筛选记录类型">
                  <button
                    type="button"
                    className={historyFilter === "all" ? "active" : ""}
                    onClick={() => {
                      setHistoryFilter("all");
                      setHistoryLimit(30);
                    }}
                  >
                    全部
                  </button>
                  <button
                    type="button"
                    className={historyFilter === "requests" ? "active" : ""}
                    onClick={() => {
                      setHistoryFilter("requests");
                      setHistoryLimit(30);
                    }}
                  >
                    仅看申请理由
                  </button>
                  <button
                    type="button"
                    className={historyFilter === "grants" ? "active" : ""}
                    onClick={() => {
                      setHistoryFilter("grants");
                      setHistoryLimit(30);
                    }}
                  >
                    实际放行
                  </button>
                </div>
              </div>

              {groupedHistory.length === 0 ? (
                <div style={{ padding: "28px 16px" }}>
                  <Empty text="暂无匹配的本机解锁记录。" />
                </div>
              ) : (
                <div className="al-history-groups">
                  {groupedHistory.map((group) => (
                    <div key={group.dayKey}>
                      <div className="al-history-day-head">{group.heading}</div>
                      {group.items.map((item, idx) => (
                        <div className="al-history-entry" key={`${item.at}-${item.kind}-${idx}`}>
                          <span className="al-history-time">{formatShanghaiTime(item.at)}</span>
                          <div className="al-history-body">
                            <div className="al-history-headline">
                              <span className={`applock-pill ${historyTone(item.kind)}`}>
                                <i className="dot" />
                                {historyLabels[item.kind] ?? "其他记录"}
                              </span>
                              {item.kind !== "aiCard" && item.appID && (
                                <strong>{resolveAppName(item.appID, state, chosenNames)}</strong>
                              )}
                              {item.until && (
                                <span className="al-history-until">
                                  有效至 {formatShanghaiTime(item.until)}
                                </span>
                              )}
                            </div>
                            {item.reviewIssue && item.kind === "denied" && (
                              <div className="al-history-issue">
                                {translateAppLockError(item.reviewIssue)}
                              </div>
                            )}
                            {item.reason && <div className="al-history-quote">{item.reason}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                  {visibleHistory.length > historyLimit && (
                    <div className="al-history-more">
                      <button
                        type="button"
                        onClick={() => setHistoryLimit((n) => n + 30)}
                      >
                        加载更早 30 条记录
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {emergencyModalAppID !== null && (
        <EmergencyUnlockModal
          initialAppID={emergencyModalAppID || undefined}
          onClose={() => setEmergencyModalAppID(null)}
        />
      )}
    </div>
  );
}
