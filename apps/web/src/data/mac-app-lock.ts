import {
  appLockProgress,
  type AppLockProgress,
  type AppLockScope,
} from "../../../../modules/practice/index.ts";
import { loadEntities, observeEntities } from "./entities.ts";
import { getReleaseChannel } from "./release-channel.ts";

export type AppLockRule = AppLockScope & {
  mode: "all" | "any";
  pomodoros?: number;
  minutes?: number;
  clockMinute?: number;
};
export type AppLockPlan = { enabled: boolean; rules: AppLockRule[] };
export type AppLockBlock = {
  kind: "blocked" | "hideFailed";
  at: number;
  appID: string;
};
export type AppLockStatus = {
  configured: boolean;
  monitorRunning: boolean;
  background: "enabled" | "requiresApproval" | "inactive";
  revision: string;
  today: AppLockPlan;
  tomorrow?: AppLockPlan;
  now: number;
  midnight: number;
  locked: string[];
  progress: Record<string, AppLockProgress>;
  observedAt?: number;
  passes: Record<string, number>;
  aiApps: string[];
  aiCardUntil?: number; // Present even after use expires, until next midnight.
  reviewing?: string;
  recoveredUntil?: number;
  lastBlock?: AppLockBlock;
};
export type AppLockState = AppLockStatus & {
  reviewerAvailable: boolean;
  names: Record<string, string>;
  waits: Record<
    string,
    { reason: string; approvedAt: number; readyAt: number; expiresAt: number }
  >;
  history: {
    kind:
      | "requested"
      | "approved"
      | "denied"
      | "unavailable"
      | "temporary"
      | "recovery"
      | "aiCard";
    appID?: string;
    reason?: string;
    reviewIssue?: string;
    at: number;
    until?: number;
  }[];
};
type Command =
  | { action: "read" | "recover" | "cancelRecovery" | "unregister" }
  | { action: "save"; revision: string; plan: AppLockPlan }
  | { action: "begin"; appID: string; reason: string; consent?: true }
  | { action: "useCard"; revision: string }
  | { action: "confirm" | "cancel"; appID: string };
type Port = { postMessage(body: string): Promise<unknown> };
const refresh = "selfos-lock-refresh";
export const appLockChanged = "selfos-lock-changed";
function port() {
  return (
    window as Window & {
      webkit?: { messageHandlers?: { selfOSAppLock?: Port } };
    }
  ).webkit?.messageHandlers?.selfOSAppLock;
}
export function hasMacAppLock() {
  return getReleaseChannel() === "beta" && !!port();
}
async function invoke<T>(body: object): Promise<T> {
  const native = port();
  if (!native || !hasMacAppLock()) throw Error("denied");
  return (await native.postMessage(
    JSON.stringify({ ...body, beta: true }),
  )) as T;
}
export function chooseLockedApp() {
  return invoke<{ appID: string; name: string }>({ action: "choose" });
}
export async function appLock(command: Command = { action: "read" }) {
  try {
    return await invoke<AppLockState>(command);
  } finally {
    if (command.action !== "read") window.dispatchEvent(new Event(refresh));
  }
}

// Existing restrictions still need progress after switching channels. Never
// register a service, create a rule, or read emergency reasons from this path.
export function installAppLockSync() {
  const native = port();
  if (!native) return;
  let disposed = false,
    busy = false,
    queued = false,
    timer: number | undefined;
  let previous: AppLockStatus | undefined;
  let lastRows: Awaited<ReturnType<typeof loadEntities>> | undefined;
  let running = false;
  const sync = async () => {
    if (disposed) return;
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    window.clearTimeout(timer);
    try {
      const status = (await native.postMessage(
        JSON.stringify({ action: "probe", beta: getReleaseChannel() === "beta" }),
      )) as AppLockStatus | null;
      if (disposed) return;
      if (!status) {
        previous = undefined;
        lastRows = undefined;
        return;
      }
      const rows = await loadEntities("session");
      if (disposed) return;
      let next = status;
      if (
        rows !== lastRows ||
        running ||
        previous?.revision !== status.revision ||
        status.now - (status.observedAt ?? 0) >= 120
      ) {
        const now = Date.now();
        const values = appLockProgress(
          rows,
          status.today.rules,
          (status.midnight - 86400) * 1000,
          now,
        );
        next = (await native.postMessage(
          JSON.stringify({
            action: "progress",
            revision: status.revision,
            stamp: Math.floor(now / 1000),
            values,
          }),
        )) as AppLockStatus;
        running = rows.some((r) => r.data.status === "running");
        lastRows = rows;
      }
      if (disposed) return;
      if (getReleaseChannel() === "beta") {
        const unlocked =
          previous?.midnight === next.midnight
            ? previous.locked.filter((id) => !next.locked.includes(id))
            : [];
        window.dispatchEvent(
          new CustomEvent(appLockChanged, {
            detail: { state: next, unlocked },
          }),
        );
      }
      previous = next;
    } catch {
      // A rejected stale revision, unavailable store or open native prompt
      // must not interrupt the workspace or grant access. Retry on next tick.
      lastRows = undefined;
    } finally {
      busy = false;
      if (!disposed)
        timer = window.setTimeout(
          sync,
          queued ? 100 : !previous ? 60000 : running ? 5000 : 15000,
        );
      queued = false;
    }
  };
  const cancel = observeEntities("session", () => void sync());
  window.addEventListener("focus", sync);
  window.addEventListener(refresh, sync);
  document.addEventListener("visibilitychange", sync);
  void sync();
  return () => {
    disposed = true;
    cancel();
    window.clearTimeout(timer);
    window.removeEventListener("focus", sync);
    window.removeEventListener(refresh, sync);
    document.removeEventListener("visibilitychange", sync);
  };
}
