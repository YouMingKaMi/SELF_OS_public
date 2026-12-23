/** Live exchange connection status and revocation API (`/v1/treasury/connections`). */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectionsPath,
  type TreasuryConnection,
  type TreasuryConnectionsResponse,
} from "../../../../packages/contracts/treasury-connections.ts";
import { isLocalMode } from "./local-mode.ts";
import { synchronize } from "./sync.ts";

export type { TreasuryConnection, TreasuryConnectionsResponse };

export type TreasuryConnectionsErrorCode =
  | "UNAUTHORIZED"
  | "COLLECTOR_SCOPE"
  | "UPGRADE_REQUIRED"
  | "NETWORK"
  | "UNAVAILABLE";

export type TreasuryConnectionsState =
  | { kind: "idle" }
  | { kind: "local" }
  | { kind: "ok"; data: TreasuryConnectionsResponse }
  | { kind: "error"; code: TreasuryConnectionsErrorCode; message: string };

export class TreasuryConnectionError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const TREASURY_CONNECTIONS_CHANGED_EVENT = "selfos-treasury-connections-changed";

const TREASURY_ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "当前设备配对凭证已失效，请前往设置重新配对。",
  COLLECTOR_SCOPE: "当前凭证权限受限，无法执行该操作；请使用已配对设备重试。",
  STALE_SYNC_PLAN: "账户数据刚刚变化，已重新获取最新状态，请核对后再确认。",
  LEGACY_COLLECTOR: "旧连接缺少设备身份，无法直接远端撤销；请先点击「暂停接收」，并在原采集端停用旧任务。",
  COLLECTOR_PAUSED: "该钱包当前处于暂停接收状态，请先点击「恢复接收」。",
  COLLECTOR_DISCONNECTED: "该钱包的采集授权已撤销，请在 Mac 客户端重新预览并接入。",
  EXCHANGE_IDENTITY_MISMATCH: "交易所账户身份与原钱包绑定不一致，系统已拦截，不会自动接管或另建钱包。",
  EXPLICIT_WALLET_REQUIRED: "请明确指定要绑定的目标钱包，系统不会自动接管或另建钱包。",
  AMBIGUOUS_ASSET: "已存在相同代码或行情的标的，请刷新并定位已有标的核对。",
  ASSET_HISTORY_LOCKED: "该标的已有行情、成本或流水记录，代码与币种已锁定以保护原账。",
  INSUFFICIENT_TREASURY_BALANCE: "扣款侧当时或后续时刻余额不足，整组记录已被拒绝；请刷新核对两侧历史余额与时间。",
  BEFORE_COST_BASIS: "该笔成交早于或落在成本起点内，已计入起算基线，无需重复补记。",
  DUPLICATE_COST_ENTRY: "相同时间、钱包和数量疑似已有重复成交，请先核对流水。",
  TRANSFER_LINK_IMMUTABLE: "关联流水不允许直接编辑单边金额或时间；如需修改，请先撤销两笔关联流水。",
  TRANSFER_BEFORE_BALANCE: "成交或划转时间之后已有余额盘点，请先核对盘点记录（或改选只补成本）。",
  WALLET_CATEGORY_MISMATCH: "已同步过的钱包不可更改账户类型。",
  WALLET_NOT_FOUND: "未找到对应的已连接钱包，请刷新列表后再试。",
  "INVALID_TIME:at": "时间无效：不能晚于现在，且不能与同一时刻记录冲突。",
  "INVALID_TIME:costBasisAt": "成本起点时间不能晚于现在。",
};

export function translateTreasuryError(input: unknown, fallback = "操作未能完成，请稍后重试。"): string {
  const raw =
    input instanceof TreasuryConnectionError
      ? input.code
      : input instanceof Error
        ? input.message
        : typeof input === "string"
          ? input
          : "";
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (TREASURY_ERROR_MESSAGES[trimmed]) return TREASURY_ERROR_MESSAGES[trimmed];
  for (const [code, text] of Object.entries(TREASURY_ERROR_MESSAGES)) {
    if (trimmed.includes(code)) return text;
  }
  if (/[\u4e00-\u9fff]/.test(trimmed)) return trimmed;
  return fallback;
}

function isConnectionsResponse(value: unknown): value is TreasuryConnectionsResponse {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.workspaceId === "string" &&
    typeof obj.deviceName === "string" &&
    Array.isArray(obj.connections)
  );
}

export async function fetchTreasuryConnections(): Promise<TreasuryConnectionsState> {
  if (isLocalMode()) return { kind: "local" };
  try {
    const response = await fetch(connectionsPath, {
      headers: { "x-council-request": "1" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => ({}));
    const code = typeof body?.error === "string" ? body.error : "";
    if (response.status === 401) {
      return { kind: "error", code: "UNAUTHORIZED", message: translateTreasuryError("UNAUTHORIZED") };
    }
    if (response.status === 403) {
      return {
        kind: "error",
        code: "COLLECTOR_SCOPE",
        message: translateTreasuryError(code || "COLLECTOR_SCOPE"),
      };
    }
    if ([404, 405, 501].includes(response.status)) {
      return {
        kind: "error",
        code: "UPGRADE_REQUIRED",
        message: "当前同步服务版本较旧，缺少连接状态接口；请先升级服务，手工记账仍可正常使用。",
      };
    }
    if (!response.ok || !isConnectionsResponse(body)) {
      return {
        kind: "error",
        code: "UNAVAILABLE",
        message: translateTreasuryError(code, "暂时无法获取连接状态，手工记账仍可正常使用。"),
      };
    }
    return { kind: "ok", data: body };
  } catch {
    return {
      kind: "error",
      code: "NETWORK",
      message: "当前无法连接同步服务，暂时无法读取交易所连接状态；手工记账仍可正常使用。",
    };
  }
}

export async function disconnectTreasuryConnection(
  walletId: string,
  version: number,
): Promise<{ revision?: string }> {
  if (isLocalMode()) {
    throw new TreasuryConnectionError("LOCAL_MODE", "仅本机模式未连接服务器，无法撤销服务端授权。");
  }
  let response: Response;
  try {
    response = await fetch(connectionsPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-council-request": "1",
      },
      body: JSON.stringify({ action: "disconnect", walletId, version }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new TreasuryConnectionError("NETWORK", "网络不可达，暂时无法撤销采集授权，请稍后重试。");
  }
  const body = await response.json().catch(() => ({}));
  const code = typeof body?.error === "string" ? body.error : "";
  if (response.ok) {
    void synchronize();
    return body as { revision?: string };
  }
  if (response.status === 401) {
    throw new TreasuryConnectionError("UNAUTHORIZED", translateTreasuryError("UNAUTHORIZED"), 401);
  }
  if (response.status === 403) {
    throw new TreasuryConnectionError(
      code || "COLLECTOR_SCOPE",
      translateTreasuryError(code || "COLLECTOR_SCOPE"),
      403,
    );
  }
  if ([404, 405, 501].includes(response.status)) {
    throw new TreasuryConnectionError(
      "UPGRADE_REQUIRED",
      "当前同步服务版本较旧，不支持远端撤销采集授权，请先升级服务。",
      response.status,
    );
  }
  if (response.status === 409) {
    throw new TreasuryConnectionError(
      code || "STALE_SYNC_PLAN",
      translateTreasuryError(code || "STALE_SYNC_PLAN"),
      409,
    );
  }
  throw new TreasuryConnectionError(
    code || "UNAVAILABLE",
    translateTreasuryError(code, "撤销采集授权失败，请稍后重试。"),
    response.status,
  );
}

/**
 * Live Beta hook for `/v1/treasury/connections`.
 * Refreshes on mount, foreground return, wallet sync updates, native Mac events, and every 60s.
 */
export function useTreasuryConnections(
  enabled: boolean,
  refreshKey: string,
  onExternalRefresh?: () => void,
) {
  const [state, setState] = useState<TreasuryConnectionsState>(() =>
    !enabled ? { kind: "idle" } : isLocalMode() ? { kind: "local" } : { kind: "idle" },
  );
  const [loading, setLoading] = useState(false);
  const seqRef = useRef(0);
  const onExternalRefreshRef = useRef(onExternalRefresh);
  onExternalRefreshRef.current = onExternalRefresh;

  const refresh = useCallback(async (): Promise<TreasuryConnectionsState> => {
    if (!enabled) return { kind: "idle" };
    const seq = ++seqRef.current;
    setLoading(true);
    const next = await fetchTreasuryConnections();
    if (seq === seqRef.current) {
      setState(next);
      setLoading(false);
    }
    return next;
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setState({ kind: "idle" });
      setLoading(false);
      return;
    }
    void refresh();
  }, [enabled, refreshKey, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const refreshExternal = () => {
      onExternalRefreshRef.current?.();
      void refresh();
    };
    const onVisible = () => {
      if (!document.hidden) refreshExternal();
    };
    const onFocus = () => refreshExternal();
    const onNative = () => {
      void synchronize();
      refreshExternal();
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) refreshExternal();
    }, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener(TREASURY_CONNECTIONS_CHANGED_EVENT, onNative);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(TREASURY_CONNECTIONS_CHANGED_EVENT, onNative);
    };
  }, [enabled, refresh]);

  return { state, loading, refresh };
}
