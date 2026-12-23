import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  remove,
  saveEdit,
  settle,
  synchronize,
  usePending,
  useSyncStatus,
  type AnyEntity,
} from "../data/entities.ts";
import {
  disconnectTreasuryConnection,
  translateTreasuryError,
  TreasuryConnectionError,
  useTreasuryConnections,
  type TreasuryConnection,
} from "../data/treasury-connections.ts";
import { Icon } from "../ui/Icon.tsx";
import { perform, str } from "../ui/shared.tsx";
import "./treasury-connections.css";

export const FIAT_PRESETS = [
  { quoteId: "fx:USD", name: "美元", symbol: "USD", kind: "fiat", market: "外币", currency: "USD" },
  { quoteId: "fx:HKD", name: "港币", symbol: "HKD", kind: "fiat", market: "外币", currency: "HKD" },
  { quoteId: "fx:EUR", name: "欧元", symbol: "EUR", kind: "fiat", market: "外币", currency: "EUR" },
  { quoteId: "fx:JPY", name: "日元", symbol: "JPY", kind: "fiat", market: "外币", currency: "JPY" },
  { quoteId: "fx:GBP", name: "英镑", symbol: "GBP", kind: "fiat", market: "外币", currency: "GBP" },
] as const;

const PROVIDER_LABELS: Record<string, string> = {
  okx: "欧易 OKX",
  binance: "币安 Binance",
};

type StateMeta = {
  label: string;
  tone: "ok" | "warn" | "danger" | "muted";
  hint?: string;
};

type DisconnectTarget = {
  walletId: string;
  version: number;
  name: string;
  deviceName: string;
  suffix: string;
  state: TreasuryConnection["state"];
};

type PauseIntent = {
  targetPaused: boolean;
  fromVersion: number;
  enqueued: boolean;
};

type WalletFeedback = {
  tone: "ok" | "warn" | "error";
  text: string;
};

const STATE_META: Record<TreasuryConnection["state"], StateMeta> = {
  ok: {
    label: "最近检查正常",
    tone: "ok",
  },
  stale: {
    label: "余额采集已滞后",
    tone: "warn",
    hint: "请检查采集 Mac 的网络和后台任务。离线失败可能无法上报。",
  },
  legacy: {
    label: "旧连接",
    tone: "muted",
    hint: "由独立定时任务采集。若停止更新，请在原 Mac 预览并核对钱包绑定。",
  },
  review: {
    label: "待复核",
    tone: "warn",
    hint: "余额大幅变化、绑定或成本需复核，请回到采集 Mac 重新预览确认。",
  },
  exchange_auth: {
    label: "密钥权限异常",
    tone: "danger",
    hint: "请检查交易所密钥是否为仅读权限，或更换新的只读密钥后重新预览。",
  },
  unavailable: {
    label: "最近检查未完成",
    tone: "warn",
    hint: "网络或交易所暂时不可用，可稍后自动或手动重试。",
  },
  device_revoked: {
    label: "采集设备已取消配对",
    tone: "danger",
    hint: "原采集设备配对已失效，请重新配对 Mac 后再次接入。",
  },
  disconnected: {
    label: "授权已撤销",
    tone: "muted",
    hint: "服务端采集授权已撤销（钱包与历史保留）；如需继续自动核对，请回 Mac 客户端重新接入。",
  },
  paused: {
    label: "已暂停接收",
    tone: "muted",
    hint: "服务端已停止接收自动同步，历史记录不变；随时可恢复接收。",
  },
  local_paused: {
    label: "仅采集端暂停",
    tone: "warn",
    hint: "当前仅在采集 Mac 上暂停了定时检查，服务端仍允许接收；可在采集 Mac 恢复或在此处全钱包停收。",
  },
  resuming: {
    label: "正在恢复",
    tone: "muted",
    hint: "采集 Mac 已恢复定时检查，正在等待下一次核对结果。",
  },
};

const SCOPE_LABELS: Record<string, string> = {
  cost: "定投与生息",
  earn: "稳定币利息",
  spot: "现货（已有配置）",
  filtered: "过滤未更新",
  partial: "部分来源未覆盖",
};

function formatLocalTime(value: unknown) {
  if (typeof value !== "string" || !value) return "暂无记录";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "暂无记录";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatScopeTag(raw: string): { label: string; warn: boolean } {
  if (raw === "partial") return { label: SCOPE_LABELS.partial, warn: true };
  const [kind, symbol = ""] = raw.split(":");
  const base = SCOPE_LABELS[kind] ?? kind;
  return {
    label: symbol ? `${base} ${symbol}` : base,
    warn: kind === "filtered" || kind === "partial",
  };
}

function providerName(provider: string) {
  return PROVIDER_LABELS[provider.toLowerCase()] ?? provider.toUpperCase();
}

function SaleReceipt({ entry, asset }: { entry: AnyEntity; asset?: AnyEntity }) {
  const [value, setValue] = useState("");
  const currency = asset?.data.currency || (asset?.data.kind === "crypto" ? "USD" : "CNY");
  return (
    <div className="tc-inline-row">
      <span className="tc-inline-text">
        <time className="mono">{formatLocalTime(entry.data.at)}</time> · {str(asset, "name")} · 卖出{" "}
        {String(entry.data.costQuantity ?? entry.data.quantity).replace(/^-/, "")}
      </span>
      <span className="tc-inline-controls">
        <input
          inputMode="decimal"
          placeholder={"扣费后实收 " + currency}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          type="button"
          disabled={!/^\d{1,18}(\.\d{1,12})?$/.test(value.trim())}
          onClick={() =>
            perform(saveEdit("walletEntry", entry.id, entry.data, { ...entry.data, costAmount: value.trim() }))
          }
        >
          补实收
        </button>
      </span>
    </div>
  );
}

const TREASURY_ENTITY_TYPES = new Set(["wallet", "asset", "walletEntry", "assetPrice"]);

/** Surfaces rejected/conflicted treasury sync writes with actionable recovery directly inside Treasury. */
export function TreasurySyncAlerts({
  assets,
  onLocateAsset,
}: {
  assets: AnyEntity[];
  onLocateAsset?: (assetId: string) => void;
}) {
  const pending = usePending();
  const stuck = useMemo(() => {
    const seen = new Set<string>();
    return pending.filter((op) => {
      if (!TREASURY_ENTITY_TYPES.has(op.entityType)) return false;
      if (op.state !== "error" && op.state !== "conflict") return false;
      const key = op.batchId ? `batch:${op.batchId}` : `op:${op.operationId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [pending]);

  if (!stuck.length) return null;

  return (
    <div className="tc-sync-alerts" role="alert">
      {stuck.map((op) => {
        const isAmbiguous = op.error?.includes("AMBIGUOUS_ASSET");
        const sym = typeof op.data?.symbol === "string" ? op.data.symbol.trim().toUpperCase() : "";
        const qid = typeof op.data?.quoteId === "string" ? op.data.quoteId : "";
        const existingAsset = isAmbiguous
          ? assets.find(
              (a) =>
                a.id !== op.entityId &&
                a.data.kind === op.data?.kind &&
                ((sym && str(a, "symbol").trim().toUpperCase() === sym) || (qid && a.data.quoteId === qid)),
            )
          : undefined;
        const message =
          op.state === "conflict"
            ? "另一台设备已修改相同记录，请刷新核对最新状态。"
            : translateTreasuryError(op.error, "同步未通过校验，请核对数据。");
        return (
          <div className="tc-sync-alert-row" key={op.operationId}>
            <div className="tc-sync-alert-copy">
              <strong>国库同步未生效</strong>
              <span>{message}</span>
            </div>
            <div className="tc-sync-alert-actions">
              {existingAsset && onLocateAsset && (
                <button
                  type="button"
                  onClick={() => {
                    onLocateAsset(existingAsset.id);
                    perform(settle(op.entityId, false));
                  }}
                >
                  定位已有标的
                </button>
              )}
              <button
                type="button"
                onClick={() => perform(synchronize())}
              >
                刷新核对
              </button>
              <button
                type="button"
                className="muted"
                onClick={() => perform(settle(op.entityId, false))}
              >
                采用服务器版本
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Workspace sync and exchange collection have different clocks. Keep this
// read-only warning visible even when the connection editor is unavailable.
export function TreasuryFreshness({wallets}: {wallets: AnyEntity[]}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60000);
    window.addEventListener("focus", update);
    return () => { clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  return <>{wallets.map(({id,data}) => {
    if (!data.syncAccount || data.syncPaused || data.syncGrant === "revoked") return null;
    const time = data.syncSuccessAt || data.syncObservedAt;
    const age = typeof time === "string" ? now - Date.parse(time) : Infinity;
    const limit = typeof data.syncMinutes === "number" ? Math.max(data.syncMinutes * 2,45) : 30;
    const issue = data.syncHealth && data.syncHealth !== "ok";
    if (!issue && age <= limit*60000) return null;
    return <div key={id} role="status" className="tc-callout warn">
      {String(data.name)} · {issue ? "自动采集需检查" : "余额未及时更新"} · 上次收到余额 {formatLocalTime(data.syncObservedAt)}
      {age > limit*60000 && Number.isFinite(age) && "（已过 " + Math.floor(age/60000) + " 分钟）"}
    </div>;
  })}</>;
}

export function TreasuryConnections({
  wallets,
  entries,
  assets,
  variant = "desktop",
  onCreateManualWallet,
  onOpenWallet,
  onLocateAsset,
}: {
  wallets: AnyEntity[];
  entries: AnyEntity[];
  assets: AnyEntity[];
  variant?: "desktop" | "mobile";
  onCreateManualWallet?: () => void;
  onOpenWallet?: (walletId: string) => void;
  onLocateAsset?: (assetId: string) => void;
}) {
  const pending = usePending();
  const syncStatus = useSyncStatus(true);
  const isNativeMac =
    typeof document !== "undefined" && document.documentElement.dataset.treasury === "native";

  // Track wallet-scoped outbox entries so pause/resume never reports success on conflict/error/discard.
  const pendingWalletIds = useMemo(() => {
    const map = new Map<string, { state: string; error?: string }>();
    for (const op of pending) {
      if (op.entityType === "wallet") {
        map.set(op.entityId, { state: op.state, error: op.error });
      }
    }
    return map;
  }, [pending]);

  const walletRefreshKey = useMemo(
    () =>
      wallets
        .map((w) =>
          [
            w.id,
            w.version,
            w.data.syncPaused ? 1 : 0,
            w.data.syncObservedAt ?? "",
            w.data.syncHealth ?? "",
            w.data.syncGrant ?? "",
            pendingWalletIds.get(w.id)?.state ?? "",
          ].join(":"),
        )
        .sort()
        .join("|"),
    [wallets, pendingWalletIds],
  );

  const [expanded, setExpanded] = useState(false);
  const [autoExpandedOnce, setAutoExpandedOnce] = useState(false);
  const [help, setHelp] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<DisconnectTarget | null>(null);
  const [busyWalletId, setBusyWalletId] = useState<string | null>(null);
  const [feedbackByWallet, setFeedbackByWallet] = useState<Record<string, WalletFeedback>>({});
  const [pauseTick, setPauseTick] = useState(0);
  const pauseIntentsRef = useRef<Map<string, PauseIntent>>(new Map());
  const walletsRef = useRef(wallets);
  walletsRef.current = wallets;

  const clearIdleFeedback = useCallback(() => {
    setFeedbackByWallet((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next: Record<string, WalletFeedback> = {};
      for (const [id, item] of Object.entries(prev)) {
        if (pauseIntentsRef.current.has(id)) next[id] = item;
      }
      return next;
    });
  }, []);

  const { state, loading, refresh } = useTreasuryConnections(
    true,
    walletRefreshKey,
    clearIdleFeedback,
  );

  const connections = state.kind === "ok" ? state.data.connections : [];
  // Old CLI snapshots lack a heartbeat and an advertised interval. Show the age
  // of the last accepted balance without claiming the collector is online.
  const now = Date.now();
  const overdue = connections.filter(c => !c.paused && (c.state === "stale" ||
    (c.state === "legacy" && c.observedAt && now - Date.parse(c.observedAt) > 30 * 60_000)));
  const attentionCount = useMemo(
    () =>
      connections.filter(
        (c) => c.state !== "ok" || c.paused || c.pending.length > 0 || Boolean(c.gapAt),
      ).length,
    [connections],
  );

  // Auto-expand once if there are actionable issues so users don't miss review/auth alerts.
  useEffect(() => {
    if (!autoExpandedOnce && attentionCount > 0) {
      setExpanded(true);
      setAutoExpandedOnce(true);
    }
  }, [attentionCount, autoExpandedOnce]);

  // Invalidate any open revoke confirmation whenever the underlying connection version/device changes.
  useEffect(() => {
    if (!disconnectTarget) return;
    if (state.kind !== "ok") {
      setDisconnectTarget(null);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [disconnectTarget.walletId]: {
          tone: "warn",
          text: "连接状态已更新或暂不可用，原撤销确认框已自动关闭；请刷新核对后再操作。",
        },
      }));
      return;
    }
    const live = state.data.connections.find((c) => c.walletId === disconnectTarget.walletId);
    const changed =
      !live ||
      live.version !== disconnectTarget.version ||
      (live.deviceName ?? "") !== disconnectTarget.deviceName ||
      (live.suffix ?? "") !== disconnectTarget.suffix ||
      live.state === "disconnected";
    if (changed) {
      setDisconnectTarget(null);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [disconnectTarget.walletId]: {
          tone: "warn",
          text:
            live?.state === "disconnected"
              ? "该连接的采集授权已撤销，已关闭原确认框。"
              : "连接版本或采集设备刚刚更新，原撤销确认框已自动关闭；请重新核对最新采集设备后再操作。",
        },
      }));
    }
  }, [state, disconnectTarget]);

  // Strict pause/resume state machine: never treat conflict/error/discard/offline as success.
  useEffect(() => {
    const intents = pauseIntentsRef.current;
    if (!intents.size) return;

    const toVerify: Array<{ walletId: string; intent: PauseIntent }> = [];

    for (const [walletId, intent] of intents.entries()) {
      const pendingOp = pendingWalletIds.get(walletId);
      if (pendingOp) {
        if (pendingOp.state === "error" || pendingOp.state === "conflict") {
          intents.delete(walletId);
          setFeedbackByWallet((prev) => {
            if (!prev[walletId]) return prev;
            const next = { ...prev };
            delete next[walletId];
            return next;
          });
        } else if (
          syncStatus.state === "offline" ||
          syncStatus.state === "unreachable" ||
          syncStatus.state === "unauthorized"
        ) {
          setFeedbackByWallet((prev) => ({
            ...prev,
            [walletId]: {
              tone: "warn",
              text: "当前离线或无法连接同步服务，修改暂存本机队列，尚未同步生效。",
            },
          }));
        }
        continue;
      }

      // Pending operation cleared without error/conflict after saveEdit resolved.
      if (!intent.enqueued) continue;
      intents.delete(walletId);
      const localWallet = walletsRef.current.find((w) => w.id === walletId);
      if (!localWallet || Boolean(localWallet.data.syncPaused) !== intent.targetPaused) {
        // Discarded or overwritten by server before reaching target value: refresh and report actual server state.
        void refresh().then((fresh) => {
          if (fresh.kind !== "ok") {
            setFeedbackByWallet((prev) => ({
              ...prev,
              [walletId]: { tone: "error", text: "本次修改未生效，且暂时无法核对服务器状态，请稍后刷新。" },
            }));
            return;
          }
          const latest = fresh.data.connections.find((c) => c.walletId === walletId);
          setFeedbackByWallet((prev) => ({
            ...prev,
            [walletId]: {
              tone: "warn",
              text: latest
                ? latest.paused
                  ? "未按原请求变更：当前服务器状态为已暂停接收。"
                  : "未按原请求变更：当前服务器仍在正常接收。"
                : "连接状态已更新，请重新核对。",
            },
          }));
        });
        continue;
      }
      toVerify.push({ walletId, intent });
    }

    if (!toVerify.length) return;
    void refresh().then((fresh) => {
      setFeedbackByWallet((prev) => {
        const next = { ...prev };
        for (const { walletId, intent } of toVerify) {
          if (fresh.kind !== "ok") {
            next[walletId] = {
              tone: "error",
              text: "未能向服务器核对最新状态（离线或服务暂不可用），请联网后刷新确认。",
            };
            continue;
          }
          const latest = fresh.data.connections.find((c) => c.walletId === walletId);
          if (latest && latest.paused === intent.targetPaused && latest.version >= intent.fromVersion) {
            next[walletId] = {
              tone: "ok",
              text: intent.targetPaused ? "已暂停接收（已同步生效）" : "已恢复接收（已同步生效）",
            };
          } else {
            next[walletId] = {
              tone: "warn",
              text: latest
                ? latest.paused
                  ? "服务器当前为已暂停接收，与刚才请求不一致，请重新核对。"
                  : "服务器当前仍在接收，与刚才请求不一致，请重新核对。"
                : "连接状态已变化，请重新核对。",
            };
          }
        }
        return next;
      });
    });
  }, [pendingWalletIds, pauseTick, refresh, syncStatus.state]);

  async function handleManualRefresh() {
    clearIdleFeedback();
    await refresh();
  }

  function openMacConnect(selectedWalletId?: string) {
    const bridge = (
      window as Window & {
        webkit?: {
          messageHandlers?: {
            selfOSShell?: { postMessage: (action: object) => void };
          };
        };
      }
    ).webkit?.messageHandlers?.selfOSShell;
    if (document.documentElement.dataset.treasury === "native" && bridge) {
      const candidates = wallets
        .filter((w) => w.data.category === "crypto" || Boolean(w.data.syncAccount))
        .map((w) => {
          const [provider = "", alias = ""] = str(w, "syncAccount").split(":");
          return { id: w.id, name: str(w, "name"), provider, alias };
        });
      const validSelection =
        selectedWalletId && candidates.some((c) => c.id === selectedWalletId)
          ? selectedWalletId
          : undefined;
      bridge.postMessage(
        validSelection
          ? { action: "treasuryConnections", wallets: candidates, selectedWalletId: validSelection }
          : { action: "treasuryConnections", wallets: candidates },
      );
    } else {
      setHelp((v) => !v);
    }
  }

  async function togglePause(conn: TreasuryConnection) {
    const localWallet = wallets.find((w) => w.id === conn.walletId);
    const pendingOp = pendingWalletIds.get(conn.walletId);
    if (pendingOp && (pendingOp.state === "error" || pendingOp.state === "conflict")) {
      pauseIntentsRef.current.delete(conn.walletId);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: {
          tone: "error",
          text: translateTreasuryError(pendingOp.error, "该钱包有未处理的同步冲突，请先采用服务器版本后再操作。"),
        },
      }));
      return;
    }
    if (!localWallet) {
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "warn", text: "本机正在拉取该钱包记录，请稍候刷新后再试。" },
      }));
      await synchronize();
      await refresh();
      return;
    }
    const targetPaused = !conn.paused;
    if (Boolean(localWallet.data.syncPaused) === targetPaused) {
      // Local state already equals target; sync and verify real server status without claiming success blindly.
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "warn", text: "正在核对服务器最新状态…" },
      }));
      await synchronize();
      const fresh = await refresh();
      if (fresh.kind !== "ok") {
        setFeedbackByWallet((prev) => ({
          ...prev,
          [conn.walletId]: { tone: "error", text: "暂时无法核对服务器状态，请稍后刷新。" },
        }));
        return;
      }
      const latest = fresh.data.connections.find((c) => c.walletId === conn.walletId);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: latest && latest.paused === targetPaused
          ? { tone: "ok", text: targetPaused ? "已暂停接收（已同步生效）" : "已恢复接收（已同步生效）" }
          : {
              tone: "warn",
              text: latest?.paused
                ? "服务器当前仍为已暂停接收，请重试。"
                : "服务器当前仍在接收，请重试。",
            },
      }));
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "warn", text: "当前离线，修改会暂存本机队列；联网同步后才会生效。" },
      }));
    } else {
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "warn", text: "等待同步生效…" },
      }));
    }
    const intent: PauseIntent = {
      targetPaused,
      fromVersion: conn.version,
      enqueued: false,
    };
    pauseIntentsRef.current.set(conn.walletId, intent);
    try {
      await saveEdit("wallet", localWallet.id, localWallet.data, {
        ...localWallet.data,
        syncPaused: targetPaused,
      });
      intent.enqueued = true;
      setPauseTick((n) => n + 1);
    } catch (err) {
      pauseIntentsRef.current.delete(conn.walletId);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "error", text: translateTreasuryError(err, "提交停收设置失败。") },
      }));
    }
  }

  async function adoptServerVersion(conn: TreasuryConnection) {
    // Explicitly drop any local pause intent BEFORE settling so clearing the outbox never triggers false success.
    pauseIntentsRef.current.delete(conn.walletId);
    setBusyWalletId(conn.walletId);
    try {
      await settle(conn.walletId, false);
      await synchronize();
      const fresh = await refresh();
      if (fresh.kind === "ok") {
        const latest = fresh.data.connections.find((c) => c.walletId === conn.walletId);
        setFeedbackByWallet((prev) => ({
          ...prev,
          [conn.walletId]: {
            tone: "warn",
            text: latest
              ? latest.paused
                ? "已采用服务器版本：当前为已暂停接收。"
                : "已采用服务器版本：当前仍在正常接收（未停收）。"
              : "已采用服务器版本并刷新状态。",
          },
        }));
      } else {
        setFeedbackByWallet((prev) => ({
          ...prev,
          [conn.walletId]: {
            tone: "error",
            text: "已放弃本机修改，但暂时无法读取服务器最新状态，请稍后刷新核对。",
          },
        }));
      }
    } catch (err) {
      setFeedbackByWallet((prev) => ({
        ...prev,
        [conn.walletId]: { tone: "error", text: translateTreasuryError(err, "恢复服务器版本失败。") },
      }));
    } finally {
      setBusyWalletId(null);
    }
  }

  async function confirmDisconnect(target: DisconnectTarget) {
    setBusyWalletId(target.walletId);
    setFeedbackByWallet((prev) => {
      const next = { ...prev };
      delete next[target.walletId];
      return next;
    });
    try {
      await disconnectTreasuryConnection(target.walletId, target.version);
      setDisconnectTarget(null);
      setFeedbackByWallet((prev) => ({
        ...prev,
        [target.walletId]: {
          tone: "ok",
          text: "已撤销服务端采集授权（钱包与历史记录已保留）。如不再使用密钥，请另行到交易所作废。",
        },
      }));
      await refresh();
    } catch (err) {
      const code = err instanceof TreasuryConnectionError ? err.code : "";
      if (code === "STALE_SYNC_PLAN" || code === "WALLET_NOT_FOUND") {
        // Close stale confirmation immediately and force fresh review; never carry new version into old prompt.
        setDisconnectTarget(null);
        await refresh();
        setFeedbackByWallet((prev) => ({
          ...prev,
          [target.walletId]: {
            tone: "warn",
            text: "账户连接版本或采集设备已变化，已关闭原确认框并刷新最新状态；请重新核对后再点击「撤销授权」。",
          },
        }));
      } else {
        setFeedbackByWallet((prev) => ({
          ...prev,
          [target.walletId]: {
            tone: "error",
            text: translateTreasuryError(err, "撤销采集授权失败。"),
          },
        }));
      }
    } finally {
      setBusyWalletId(null);
    }
  }

  const missing = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.data.costKind === "sell" &&
          !e.data.costAmount &&
          !e.data.costSourceId &&
          !e.data.transferPeerId,
      ),
    [entries],
  );
  const supplements = useMemo(
    () => entries.filter((e) => e.data.costKind && e.data.quantity === "0" && !e.data.costSourceId),
    [entries],
  );

  const isEmptyWorkspace = wallets.length === 0 && assets.length === 0;
  const showBody = expanded || isEmptyWorkspace || state.kind === "error";

  return (
    <section className={`treasury-connect tc-${variant}`}>
      <TreasurySyncAlerts assets={assets} onLocateAsset={onLocateAsset} />

      <div className="tc-shell">
        <div className="tc-bar">
          <button
            type="button"
            className="tc-toggle"
            aria-expanded={showBody}
            onClick={() => setExpanded((v) => !v)}
          >
            <Icon name={showBody ? "chevron-down" : "chevron-right"} size={13} />
            <strong>交易所连接</strong>
            {state.kind === "ok" && (
              <span className="tc-pill mono">
                {connections.length} 个连接
              </span>
            )}
            {state.kind === "ok" && attentionCount > 0 && (
              <span className="tc-pill warn">{overdue.length ? `${overdue.length} 个余额更新滞后` : `${attentionCount} 项待关注`}</span>
            )}
            {state.kind === "local" && <span className="tc-pill">仅本机模式</span>}
            {state.kind === "error" && <span className="tc-pill danger">状态暂不可读</span>}
          </button>

          {state.kind === "ok" && (
            <span className="tc-identity mono" title="核对当前配对工作区与本机名称">
              工作区 {state.data.workspaceId} · 本机 {state.data.deviceName}
            </span>
          )}

          <div className="tc-bar-actions">
            {state.kind !== "local" && (
              <button
                type="button"
                className="ghost tc-icon-btn"
                aria-label="刷新连接状态"
                title="刷新连接状态"
                disabled={loading}
                onClick={() => void handleManualRefresh()}
              >
                <Icon name="sync" size={13} />
              </button>
            )}
            <button type="button" onClick={() => openMacConnect()}>
              连接交易所
            </button>
          </div>
        </div>

        {help && (
          <div className="tc-guide">
            <strong>Mac 客户端接入说明</strong>
            <p>
              请在已配对的新版 Mac 客户端打开「国库 → 连接交易所」，支持欧易（OKX）与币安（Binance）只读 API
              密钥。密钥仅保存在采集 Mac 的本机钥匙串，浏览器和手机不接收密钥，但可随时查看状态、暂停接收或撤销授权。
            </p>
          </div>
        )}

        {showBody && (
          <div className="tc-body">
            {state.kind === "local" && (
              <div className="tc-notice">
                <strong>当前为仅本机模式</strong>
                <p>手工钱包与记账可正常离线使用。如需自动核对交易所余额，请先在设置中配对同步服务并在 Mac 客户端接入。</p>
              </div>
            )}

            {state.kind === "error" && (
              <div className="tc-notice danger" role="alert">
                <strong>连接状态暂时不可用</strong>
                <p>{state.message}</p>
                <div className="tc-notice-actions">
                  <button type="button" disabled={loading} onClick={() => void handleManualRefresh()}>
                    {loading ? "正在重试…" : "重新获取"}
                  </button>
                </div>
              </div>
            )}

            {isEmptyWorkspace && state.kind !== "error" && (
              <div className="tc-onboarding">
                <div className="tc-choice">
                  <strong>连接交易所（只读自动核对）</strong>
                  <p>
                    {isNativeMac
                      ? "直接接入你的欧易或币安只读密钥。确认前可预览工作区、账户、钱包及余额变化，随时可停收或撤销。"
                      : "前往已配对的新版 Mac 客户端「国库 → 连接交易所」连接欧易或币安只读密钥；浏览器与手机不收集密钥。"}
                  </p>
                  <button type="button" className="primary" onClick={() => openMacConnect()}>
                    {isNativeMac ? "连接交易所" : "查看 Mac 接入说明"}
                  </button>
                </div>
                {onCreateManualWallet && (
                  <div className="tc-choice">
                    <strong>新建手工钱包（离线/自由记账）</strong>
                    <p>
                      适合人民币钱包、多币种银行卡、证券账户或手动维护的冷钱包；不需要任何交易所密钥，也不会报连接异常。
                    </p>
                    <button type="button" onClick={onCreateManualWallet}>
                      新建手工钱包
                    </button>
                  </div>
                )}
              </div>
            )}

            {state.kind === "ok" && !connections.length && !isEmptyWorkspace && (
              <div className="tc-empty-line">
                <span>
                  当前工作区（<code className="mono">{state.data.workspaceId}</code>）尚未接入交易所；现有手工钱包照常记账。
                </span>
                {onCreateManualWallet && (
                  <button type="button" className="ghost" onClick={onCreateManualWallet}>
                    ＋ 新建手工钱包
                  </button>
                )}
              </div>
            )}

            {state.kind === "ok" && connections.length > 0 && (
              <>
                <p className="tc-footnote">
                  以下为服务端收到的最新核对快照（本地时间），不代表采集端当前在线。顶部「已同步」仅表示工作区同步。独立后台采集不依赖窗口，应用内采集需 Mac 客户端保持运行。
                </p>
                <div className="tc-list">
                  {connections.map((conn) => {
                    const meta: StateMeta = conn.state === "legacy" && overdue.includes(conn)
                      ? { label: "旧连接 · 余额超过 30 分钟未更新", tone: "warn",
                          hint: STATE_META.legacy.hint }
                      : STATE_META[conn.state];
                    const pendingOp = pendingWalletIds.get(conn.walletId);
                    const isWaitingSync =
                      pendingOp?.state === "queued" || pendingOp?.state === "sending";
                    const hasPendingError =
                      pendingOp?.state === "error" || pendingOp?.state === "conflict";
                    const frozenConfirm =
                      disconnectTarget?.walletId === conn.walletId ? disconnectTarget : null;
                    const isBusy = busyWalletId === conn.walletId;
                    const feedback = feedbackByWallet[conn.walletId];
                    const canRevoke = conn.state !== "disconnected";

                    return (
                      <article className="tc-card" key={conn.walletId}>
                        <div className="tc-card-head">
                          <div className="tc-card-title">
                            {onOpenWallet ? (
                              <button
                                type="button"
                                className="tc-wallet-link"
                                onClick={() => onOpenWallet(conn.walletId)}
                              >
                                {conn.name}
                              </button>
                            ) : (
                              <strong className="tc-wallet-name">{conn.name}</strong>
                            )}
                            <span className="tc-source mono">
                              {providerName(conn.provider)}
                              {conn.suffix ? ` · 尾号 ${conn.suffix}` : ""}
                            </span>
                          </div>
                          <div className="tc-badges">
                            <span className={`tc-badge ${meta.tone}`}>{meta.label}</span>
                            {conn.paused && conn.state !== "paused" && (
                              <span className="tc-badge muted">已暂停接收</span>
                            )}
                            {isWaitingSync && <span className="tc-badge warn">等待同步…</span>}
                          </div>
                        </div>

                        <div className="tc-meta-row">
                          <span>
                            采集设备：{conn.deviceName || "未记录设备"}
                            {conn.thisDevice ? "（本机）" : ""}
                          </span>
                          {conn.intervalMinutes ? (
                            <span className="mono">每 {conn.intervalMinutes} 分钟</span>
                          ) : null}
                        </div>

                        <div className="tc-scopes">
                          <span className="tc-scope-tag">余额核对</span>
                          {conn.scope.map((item) => {
                            const tag = formatScopeTag(item);
                            return (
                              <span
                                className={"tc-scope-tag" + (tag.warn ? " warn" : "")}
                                key={item}
                              >
                                {tag.label}
                              </span>
                            );
                          })}
                        </div>

                        <div className="tc-times mono">
                          {conn.state !== "legacy" && <>
                            <span>最近成功 {formatLocalTime(conn.lastSuccessAt)}</span>
                            <span>最近尝试 {formatLocalTime(conn.lastAttemptAt)}</span>
                          </>}
                          <span>余额采集 {formatLocalTime(conn.observedAt)}</span>
                          {conn.nextCheckAt && <span>预计下次 {formatLocalTime(conn.nextCheckAt)}</span>}
                        </div>

                        {meta.hint && <p className="tc-hint">{meta.hint}</p>}

                        {conn.paused && conn.state === "disconnected" && (
                          <div className="tc-callout warn">
                            当前既已暂停接收，又已撤销授权；重新接入前请先点击「恢复接收」解除停收，再回到 Mac 客户端重新预览连接。
                          </div>
                        )}

                        {conn.pending.length > 0 && (
                          <div className="tc-callout warn">
                            待复核币种：{conn.pending.join("、")}（存在未覆盖交易、费用或历史范围缺口，请在核对后补记或调整）
                          </div>
                        )}

                        {conn.gapAt && (
                          <div className="tc-callout warn">
                            <span>
                              自 <span className="mono">{formatLocalTime(conn.gapAt)}</span> 起可能缺少利息记录。
                            </span>
                          </div>
                        )}

                        {hasPendingError && (
                          <div className="tc-callout danger">
                            <span>
                              {pendingOp.state === "conflict"
                                ? "钱包已被其他设备更新，本次停收设置产生冲突，当前以服务器状态为准。"
                                : translateTreasuryError(pendingOp.error, "停收设置未通过同步校验。")}
                            </span>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void adoptServerVersion(conn)}
                            >
                              采用服务器版本
                            </button>
                          </div>
                        )}

                        {feedback && !hasPendingError && (
                          <div
                            className={
                              "tc-callout " +
                              (feedback.tone === "error"
                                ? "danger"
                                : feedback.tone === "warn"
                                  ? "warn"
                                  : "ok")
                            }
                            role={feedback.tone === "error" ? "alert" : "status"}
                          >
                            {feedback.text}
                          </div>
                        )}

                        <div className="tc-card-actions">
                          <button
                            type="button"
                            disabled={isWaitingSync || isBusy || hasPendingError}
                            onClick={() => void togglePause(conn)}
                          >
                            {isWaitingSync ? "等待同步…" : conn.paused ? "恢复接收" : "暂停接收"}
                          </button>

                          {isNativeMac && (
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => openMacConnect(conn.walletId)}
                            >
                              {conn.state === "review"
                                ? "在 Mac 重新预览"
                                : conn.state === "disconnected" || conn.state === "device_revoked"
                                  ? "在 Mac 重新接入"
                                  : "配置 / 换机"}
                            </button>
                          )}

                          {canRevoke && !frozenConfirm && (
                            <button
                              type="button"
                              className="ghost danger"
                              disabled={isBusy}
                              onClick={() =>
                                setDisconnectTarget({
                                  walletId: conn.walletId,
                                  version: conn.version,
                                  name: conn.name,
                                  deviceName: conn.deviceName ?? "",
                                  suffix: conn.suffix ?? "",
                                  state: conn.state,
                                })
                              }
                            >
                              撤销授权
                            </button>
                          )}
                        </div>

                        {frozenConfirm && (
                          <div className="tc-confirm-box">
                            <strong>确认撤销「{frozenConfirm.name}」的服务端采集授权？</strong>
                            <small className="tc-confirm-meta mono">
                              核对目标：采集设备 {frozenConfirm.deviceName || "未记录设备"}
                              {frozenConfirm.suffix ? ` · 尾号 ${frozenConfirm.suffix}` : ""} · 版本 v
                              {frozenConfirm.version}
                            </small>
                            <ul>
                              <li>仅撤销服务端写入授权，钱包、来源绑定与全部历史记录都会保留。</li>
                              <li>删除 Mac 本机钥匙串配置需在 Mac「账户连接」中解绑。</li>
                              <li>彻底作废 API 密钥需另行前往对应交易所后台操作。</li>
                            </ul>
                            <div className="tc-confirm-actions">
                              <button
                                type="button"
                                className="danger"
                                disabled={isBusy}
                                onClick={() => void confirmDisconnect(frozenConfirm)}
                              >
                                {isBusy ? "撤销中…" : "确认撤销服务端授权"}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setDisconnectTarget(null)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {!!missing.length && (
        <details className="tc-extra">
          <summary>缺少卖出实收 · {missing.length} 笔</summary>
          {missing.map((e) => (
            <SaleReceipt key={e.id} entry={e} asset={assets.find((a) => a.id === e.data.assetId)} />
          ))}
        </details>
      )}

      {!!supplements.length && (
        <details className="tc-extra">
          <summary>手动补记 · {supplements.length} 笔</summary>
          {supplements.map((e) => (
            <div className="tc-inline-row" key={e.id}>
              <span className="tc-inline-text">
                <time className="mono">{formatLocalTime(e.data.at)}</time> ·{" "}
                {str(wallets.find((w) => w.id === e.data.walletId), "name")} ·{" "}
                {e.data.costKind === "sell" ? "卖出" : "买入"} {str(e, "costQuantity")}{" "}
                {str(assets.find((a) => a.id === e.data.assetId), "name")}
              </span>
              <button
                type="button"
                className="ghost danger"
                onClick={() => {
                  if (confirm("撤销这笔补记？持仓余额不变。")) perform(remove(e));
                }}
              >
                撤销
              </button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
