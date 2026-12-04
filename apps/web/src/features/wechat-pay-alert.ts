import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchWeChatPayStatus,
  type WeChatPayStatus,
} from "../data/wechat-pay-status.ts";

const DISMISSED_KEY = "selfos-wechat-pay-dismissed-incident";

function readDismissed(): string {
  try {
    return localStorage.getItem(DISMISSED_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeDismissed(incidentKey: string) {
  try {
    localStorage.setItem(DISMISSED_KEY, incidentKey);
  } catch {
    // Ignore storage unavailability in private browsing.
  }
}

export function formatWeChatPayAlertTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export function weChatPayAlertTitle(status: WeChatPayStatus["status"]): string {
  return status === "paused" ? "微信自动记账已暂停" : "微信自动记账异常";
}

export function useWeChatPayAlert(refreshKey?: unknown) {
  const [status, setStatus] = useState<WeChatPayStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [dismissed, setDismissed] = useState<string>(() => readDismissed());
  const requestSeq = useRef(0);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    const next = await fetchWeChatPayStatus();
    if (!mounted.current || seq !== requestSeq.current) return;
    if (next) setStatus(next);
    setLoaded(true);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onResume = () => {
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    return () => {
      mounted.current = false;
      requestSeq.current += 1;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
    };
  }, [refresh, refreshKey]);

  const isAlert = status?.status === "paused" || status?.status === "error";
  const incidentKey = isAlert
    ? status.incidentId ||
      `${status.status}:${status.reasonCode ?? ""}:${status.occurredAt ?? ""}`
    : null;
  const shouldPopup = Boolean(isAlert && incidentKey && dismissed !== incidentKey);

  const acknowledge = useCallback(() => {
    if (!incidentKey) return;
    writeDismissed(incidentKey);
    setDismissed(incidentKey);
  }, [incidentKey]);

  return {
    status,
    loaded,
    isAlert,
    incidentKey,
    shouldPopup,
    acknowledge,
    refresh,
  };
}
