/** The data API for feature screens. Screens never touch IndexedDB or fetch. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type {
  AnyEntity,
  Data,
  Entity,
  EntityData,
  EntityType,
} from "../../../../packages/contracts/entities.ts";
import type { Pending } from "./db.ts";
import { ensure, pendingSnapshot, readAll, ready, snapshot, subscribe } from "./store.ts";
import { enqueue, enqueueTogether, statusSnapshot, type SyncState as WorkspaceSyncState, type SyncStatus as WorkspaceSyncStatus } from "./sync.ts";
import { fieldPatch } from "../../../../packages/contracts/edit.ts";
import { assertRemovable, guardedParents, trashReferences } from "../../../../packages/contracts/trash-order.ts";
import { useDatedEntities } from "./dated-entities.ts";

export type { PurgeTrashTarget, PurgeTrashResponse } from "../../../../packages/contracts/trash.ts";
export type { AnyEntity, Data, Entity, EntityData, EntityType, Pending };
export { useDatedEntities };
export { isLocalMode } from "./local-mode.ts";
export { importWorkspaceBackup, parseWorkspaceImport, reviewImport } from "./import.ts";
export type { ImportReview, ImportResult, ImportStrategy, ParsedWorkspaceBackup } from "./import.ts";
export {
  enqueueTogether,
  transferJournalText,
  settle,
  undoPending,
  startSync,
  synchronize,
  pairDevice,
  purgeTrash,
} from "./sync.ts";
export type { WorkspaceSyncState, WorkspaceSyncStatus };
export type SyncState = Exclude<WorkspaceSyncState, "local">;
export type SyncStatus = { state: SyncState; message: string };

/** Headless consumers use the same local projection as feature screens. */
export async function loadEntities(type: EntityType): Promise<AnyEntity[]> {
  await Promise.all([ready, ensure(type)]);
  return snapshot(type);
}

export function observeEntities(type: EntityType, listener: (rows: AnyEntity[]) => void) {
  return subscribe([type], () => listener(snapshot(type)));
}

const combined = new Map<string, { parts: AnyEntity[][]; all: AnyEntity[] }>();
/**
 * Live entities of the named types. The component re-renders only when one of
 * those types changes, and the returned array keeps its identity until then.
 */
export function useEntities<T extends EntityType>(
  type: T,
): { entities: Entity<T>[] };
/** Several types at once come back as generic records; narrow with `e.type`. */
export function useEntities(
  ...types: EntityType[]
): { entities: AnyEntity[] };
export function useEntities(...types: EntityType[]): {
  entities: AnyEntity[];
} {
  const key = types.join(",");
  const topics = useMemo(() => types, [key]);
  const entities = useSyncExternalStore(
    (listener) => subscribe(topics, listener),
    () => {
      if (topics.length === 1) return snapshot(topics[0]);
      const parts = topics.map(snapshot);
      const cached = combined.get(key);
      if (cached && cached.parts.every((part, i) => part === parts[i]))
        return cached.all;
      const all = parts.flat();
      combined.set(key, { parts, all });
      return all;
    },
  );
  return { entities };
}

/** Local writes not yet confirmed by the server. */
export function usePending(): Pending[] {
  return useSyncExternalStore(
    (listener) => subscribe(["pending"], listener),
    pendingSnapshot,
  );
}
// Existing views exhaustively handle the server states. Local-aware views opt in to the full status.
const localStatusForExistingViews: SyncStatus = { state: "synced", message: "仅本机" };
export function useSyncStatus(): SyncStatus;
export function useSyncStatus(includeLocal: true): WorkspaceSyncStatus;
export function useSyncStatus(includeLocal?: true): WorkspaceSyncStatus {
  const status = useSyncExternalStore(
    (listener) => subscribe(["status"], listener),
    statusSnapshot,
  );
  return !includeLocal && status.state === "local" ? localStatusForExistingViews : status;
}

/**
 * Every record on this device, tombstones included. Reads the whole local database:
 * only for search, export and the recycle bin, never for an ordinary screen.
 */
const emptyWorkspace: AnyEntity[] = [];
export function useEverything(enabled = true): AnyEntity[] {
  const [all, setAll] = useState<AnyEntity[]>(emptyWorkspace);
  useEffect(() => {
    if (!enabled) {
      setAll(emptyWorkspace);
      return;
    }
    let revision = 0;
    function refresh() {
      const request = ++revision;
      void readAll().then((rows) => { if (request === revision) setAll(rows); });
    }
    const unsubscribe = subscribe(["entities"], refresh);
    refresh();
    return () => {
      revision++;
      unsubscribe();
    };
  }, [enabled]);
  return enabled ? all : emptyWorkspace;
}

/** Create (no `existing`) or replace an entity. Returns its id once it is durable on this device. */
export function put<T extends EntityType>(
  type: T,
  data: EntityData<T> | Data,
  existing?: { id: string },
) {
  return enqueue(
    type,
    existing?.id ?? crypto.randomUUID(),
    "put",
    data as Data,
  );
}
export function missingParents(row: AnyEntity, trash: AnyEntity[]) {
  const ids = new Set([...trashReferences([row])].map(ref => ref.target.entityId));
  if (row.type === "task" && Array.isArray(row.data.prerequisiteIds))
    for (const id of row.data.prerequisiteIds) ids.add(id);
  return trash.filter(e => e.deleted && ids.has(e.id));
}

export function purgeTargets(entity: AnyEntity) {
  const targets = [{ entityType: entity.type, entityId: entity.id }];
  if (entity.type === "walletEntry" && entity.data.transferPeerId)
    targets.push({ entityType: "walletEntry", entityId: String(entity.data.transferPeerId) });
  return targets;
}

export function lastSyncLabel() {
  try {
    const value = localStorage.getItem("pc-next-last-success");
    if (value) return new Date(value).toLocaleString("zh-CN");
  } catch { /* Storage can be disabled. */ }
  return "暂无记录";
}

export async function restoreRecord(entity: AnyEntity) {
  if (entity.type === "walletEntry" && entity.data.transferPeerId)
    return changeTransfer(entity.id, true);
  return put(entity.type, entity.data, entity);
}

async function changeTransfer(id: string, restore: boolean) {
  const rows = await readAll();
  const row = rows.find(e => e.id === id && e.type === "walletEntry");
  const peer = rows.find(e => e.id === row?.data.transferPeerId && e.type === "walletEntry");
  if (!row || !peer || peer.data.transferPeerId !== id || row.deleted !== restore || peer.deleted !== restore)
    throw new Error("划转关联不完整，请先核对两边流水。");
  const later = [row, peer].map(entry => rows.some(e => !e.deleted && e.type === "walletEntry" &&
    e.data.walletId === entry.data.walletId && e.data.assetId === entry.data.assetId && e.data.mode === "set" &&
    Date.parse(String(e.data.at)) >= Date.parse(String(entry.data.at)) && Date.parse(String(e.data.at)) <= Date.now()));
  if (later[0] !== later[1]) throw new Error("一侧有后续盘点，撤销或恢复会改变总量，请先核对两边流水。");
  await enqueueTogether([row, peer].map(e => ({
    type: "walletEntry", id: e.id, action: restore ? "put" : "delete", baseVersion: e.version,
    ...(restore ? { data: e.data } : {}),
  })));
  return id;
}

export async function remove(entity: { type: EntityType; id: string }) {
  if (entity.type === "walletEntry" && (await readAll()).find(e => e.id === entity.id)?.data.transferPeerId)
    return changeTransfer(entity.id, false);
  if (entity.type === "task" || entity.type === "taskList") {
    const rows = (await readAll()).filter(e => !e.deleted);
    if (entity.type === "task") {
      const linked = rows.filter(e => e.type === "task" && Array.isArray(e.data.prerequisiteIds) && e.data.prerequisiteIds.includes(entity.id));
      if (linked.length) throw new Error("请先解除这些任务的前置关系 · " + linked.map(e => e.data.title).join("、"));
    } else {
      const tasks = rows.filter(e => e.type === "task" && e.data.listId === entity.id).length;
      const children = rows.filter(e => e.type === "taskList" && e.data.parentId === entity.id).length;
      if (tasks || children) throw new Error(`还有 ${tasks} 个任务、${children} 个子文件夹，请先移走。`);
    }
  }
  if (guardedParents.has(entity.type)) assertRemovable(await readAll(), entity.type, entity.id);
  return enqueue(entity.type, entity.id, "delete");
}

/** Persist only fields changed since this editor opened. */
export function saveEdit(type: EntityType, id: string, base: Data, edited: Data) {
  const patch = fieldPatch(base, edited);
  if (type === "walletEntry" && base.transferPeerId && Object.keys(patch).some(key => key !== "reason"))
    return Promise.reject(new Error("关联流水只允许改备注。要改金额，请先撤销两笔流水。"));
  return Object.keys(patch).length
    ? enqueue(type, id, "patch", patch, base)
    : Promise.resolve(id);
}

/** Deterministic id for "one record per natural key" (a habit on a day, a budget for a month). */
export async function stableId(key: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)),
  );
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes.slice(0, 16)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
export async function putKey<T extends EntityType>(
  type: T,
  key: string,
  data: EntityData<T> | Data,
) {
  return enqueue(type, await stableId(type + ":" + key), "put", data as Data);
}
