import type { AnyEntity } from "../../../../packages/contracts/entities.ts";
import {
  localDay,
  sprintGraph,
  sprintTypes,
  validateSprintChanges,
} from "../../../../modules/sprint/index.ts";
import type { IDBPObjectStore } from "idb";
import { project, type Local, type Pending } from "./db.ts";

// Only read Sprint tables and domain IDs. The caller owns the IndexedDB
// transaction, so a second window cannot slip a write between review and save.
export async function sprintRows<N extends Array<"confirmed" | "pending" | "meta">>(
  store: IDBPObjectStore<Local, N, "confirmed", "readwrite">,
  pending: Pending[] = [],
) {
  const rows = new Map<string, AnyEntity>();
  const byType = store.index("type");
  const groups = await Promise.all([...sprintTypes, "domain"].map((type) => byType.getAll(type)));
  for (const group of groups) for (const row of group) rows.set(row.id, row);
  for (const op of pending.sort((a, b) => a.sequence - b.sequence)) {
    if (!op.entityType.startsWith("sprint") && op.entityType !== "domain") continue;
    const row = project(rows.get(op.entityId), [op]);
    if (row) rows.set(row.id, row);
  }
  return rows;
}

export function checkSprintQueue(
  before: Map<string, AnyEntity>,
  previous: Pending[],
  commands: Pending[],
  restore: boolean,
) {
  const changes = new Map<string, AnyEntity>();
  for (const op of commands) {
    if (!op.entityType.startsWith("sprint") && op.entityType !== "domain") continue;
    const row = project(changes.get(op.entityId) ?? before.get(op.entityId), [op]);
    if (row) changes.set(row.id, row);
  }
  const rows = [...before.values()];
  validateSprintChanges(rows, [...changes.values()], localDay(commands[0].occurredAt), restore);
  if (!commands.some((op) => op.entityType === "sprint")) return;
  const owners = sprintGraph(rows.map((row) => (row.deleted ? { ...row, deleted: false } : row))).owner;
  let lastClose = [...previous].reverse().find((op) => op.entityType === "sprint" && op.data?.closeBasis);
  for (const op of commands) {
    if (op.entityType !== "sprint") continue;
    // Long restores must seal each period before opening the next.
    if (
      op.action === "put" &&
      op.data?.status === "active" &&
      lastClose &&
      (!op.batchId || lastClose.batchId !== op.batchId)
    )
      op.sprintWaitFor = [lastClose.entityId];
    if (!op.data?.closeBasis) continue;
    lastClose = op;
    const earlier = previous.filter((child) => owners.get(child.entityId)?.root.id === op.entityId);
    if (earlier.some((child) => child.state === "error" || child.state === "conflict"))
      throw Error("请先处理本期的同步异常，再结束或换期。");
    // Removed records are intentionally absent from the proof of live rows.
    const removed = earlier.filter((child) => child.action === "delete").map((child) => child.entityId);
    if (removed.length) op.sprintWaitFor = removed;
  }
}

// Replaying a failed close on top of a newer root would approve a plan
// that the user has never seen. A fresh close must come from its review.
export const isSprintClose = (op: Pick<Pending, "entityType" | "data">) =>
  op.entityType === "sprint" && typeof op.data?.closeBasis === "string";

export const reviewAgain = "本期记录有冲突。请先留存复盘草稿，再取消这次结束或换期，核对后重新提交。";

export function waitingForSprint(op: Pending, blocked: ReadonlySet<string>) {
  if (!blocked.size || !op.entityType.startsWith("sprint")) return false;
  if (op.sprintWaitFor?.some((id) => blocked.has(id))) return true;
  const parent = op.data?.sprintId ?? op.data?.stageId ?? op.data?.lineId;
  if (typeof parent === "string" && blocked.has(parent)) return true;
  const proof = op.data?.closeBasis;
  return (
    typeof proof === "string" &&
    proof
      .split("|")
      .slice(1)
      .some((item) => blocked.has(item.split("@")[0]))
  );
}

// Two devices can both project version 2 with different quantities. Resolving
// that conflict can never make an earlier, unconfirmed review valid again.
export async function invalidateSprintReviews<N extends Array<"confirmed" | "pending" | "meta">>(
  pending: IDBPObjectStore<Local, N, "pending", "readwrite">,
  resolved: Pending[],
) {
  const children = resolved.filter((op) => op.entityType.startsWith("sprint") && op.entityType !== "sprint");
  if (!children.length) return;
  const ids = new Set(children.map((op) => op.entityId));
  const all = await pending.getAll();
  const after = Math.min(...children.map((op) => op.sequence));
  for (const close of all) {
    if (close.sequence <= after || !close.data?.closeBasis || !waitingForSprint(close, ids)) continue;
    for (const op of close.batchId ? all.filter((op) => op.batchId === close.batchId) : [close]) {
      if (op.state === "queued") await pending.put({ ...op, state: "error", error: reviewAgain });
    }
  }
}
