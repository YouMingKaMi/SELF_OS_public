import { openDB, type DBSchema } from "idb";
import type {
  AnyEntity,
  Command,
} from "../../../../packages/contracts/entities.ts";
import type { PurgeTrashResponse, PurgeTrashTarget } from "../../../../packages/contracts/trash.ts";
import { planTrashPurge, referenceFields, trashKey, trashReferences, trashTarget, type TrashReference } from "../../../../packages/contracts/trash-order.ts";
import { applyPatch, legacyPut } from "../../../../packages/contracts/edit.ts";

/** A local write waiting for the server. `sequence` is the device-local order. */
export type Pending = Command & {
  sequence: number;
  batchId?: string;
  /** Device-only dependency on an earlier close or a locally removed child. */
  sprintWaitFor?: string[];
  state: "queued" | "sending" | "conflict" | "error";
  /** Server copy returned with a conflict. */
  server?: AnyEntity | null;
  error?: string;
  /** Local draft saved before the confirmed database was replaced. */
  recoveryDraft?: AnyEntity;
};

export interface Local extends DBSchema {
  /** Server-confirmed copies only. Local edits never touch this store. */
  confirmed: { key: string; value: AnyEntity; indexes: { type: string; typeDay: [string, string] } };
  pending: { key: string; value: Pending; indexes: { entityId: string; batchId: string; sequence: number } };
  meta: { key: string; value: string };
  snapshot: { key: string; value: AnyEntity };
}

// v2: one stream for every entity type (tasks included). v1 databases are left untouched.
export const database = openDB<Local>("council-next-v2", 5, {
  blocking(_current, _next, event) {
    (event.target as IDBDatabase).close();
  },
  upgrade(db, oldVersion, _newVersion, transaction) {
    if (oldVersion === 0) {
      db.createObjectStore("confirmed", { keyPath: "id" }).createIndex("type", "type");
      db.createObjectStore("pending", { keyPath: "operationId" }).createIndex("entityId", "entityId");
      db.createObjectStore("meta");
    }
    if (oldVersion < 2) db.createObjectStore("snapshot", { keyPath: "id" });
    if (oldVersion < 3) {
      transaction.objectStore("confirmed").createIndex("typeDay", ["type", "data.day"]);
    }
    if (oldVersion < 4) transaction.objectStore("pending").createIndex("batchId", "batchId");
    if (oldVersion < 5) transaction.objectStore("pending").createIndex("sequence", "sequence");
  },
});

/** What the user sees for one entity: its confirmed copy with its own pending edits on top. */
export function project(
  confirmed: AnyEntity | undefined,
  operations: Pending[],
): AnyEntity | undefined {
  let entity = confirmed;
  if (operations.some((op) => op.recoveryDraft)) return confirmed;
  for (const op of operations)
    entity = {
      id: op.entityId,
      type: op.entityType,
      version: (entity?.version ?? 0) + 1,
      data: op.action === "patch"
        ? applyPatch(entity?.data ?? {}, op.data ?? {})
        : op.data ? legacyPut(op.entityType, entity?.data, op.data) : entity?.data ?? {},
      deleted: op.action === "delete",
      updatedAt: op.occurredAt,
    };
  return entity;
}

/** Remove confirmed tombstones and redundant standalone deletes in one IndexedDB transaction. */
export async function purgeConfirmedTrash(
  mode: { local: true; selection?: PurgeTrashTarget[] } | { local: false; purgedItems: PurgeTrashTarget[]; review: string },
) {
  const db = await database;
  const tx = db.transaction(["confirmed", "pending"], "readwrite");
  const confirmed = tx.objectStore("confirmed");
  const pending = tx.objectStore("pending");
  const redundantDeletes = (ops: Pending[]) => ops.every((op) => !op.batchId && op.action === "delete");

  let result: PurgeTrashResponse;
  if (mode.local) {
    const rows: AnyEntity[] = [];
    if (mode.selection) {
      for (const item of mode.selection) {
        const row = await confirmed.get(item.entityId);
        if (row?.type === item.entityType) rows.push(row);
      }
    } else {
      for (let cursor = await confirmed.openCursor(); cursor; cursor = await cursor.continue())
        if (cursor.value.deleted === true) rows.push(cursor.value);
    }
    const groups = new Map<string, Pending[]>();
    for (const op of await pending.getAll()) {
      const ops = groups.get(op.entityId) ?? [];
      ops.push(op);
      groups.set(op.entityId, ops);
    }
    const tombstones = rows.filter((row) => row.deleted === true);
    const protectedRows = new Set(tombstones.filter((row) =>
      !redundantDeletes(groups.get(row.id) ?? [])).map((row) => trashKey(trashTarget(row))));
    const targets = new Set(tombstones.map((row) => trashKey(trashTarget(row))));
    const types = new Set(tombstones.map((row) => row.type));
    const sources = new Set(referenceFields.filter(({ target }) => types.has(target)).map(({ source }) => source));
    const references: TrashReference[] = [];
    const collect = (row: AnyEntity) => {
      for (const ref of trashReferences([row]))
        if (targets.has(trashKey(ref.target))) references.push(ref);
    };
    for (const type of sources)
      for (let cursor = await confirmed.index("type").openCursor(type); cursor; cursor = await cursor.continue())
        collect(cursor.value);
    for (const [id, ops] of groups) {
      if (!sources.has(ops[0].entityType)) continue;
      const entity = project(await confirmed.get(id), ops.sort((a, b) => a.sequence - b.sequence));
      if (entity) collect(entity);
    }
    result = planTrashPurge(
      mode.selection ?? tombstones.map(trashTarget),
      rows.map((row) => {
        const target = trashTarget(row);
        return { ...target, peerId: row.type === "walletEntry" && typeof row.data.transferPeerId === "string" ? row.data.transferPeerId : undefined, deleted: row.deleted === true && !protectedRows.has(trashKey(target)) };
      }),
      references,
    );
    for (const item of result.skipped)
      if (item.reason === "NOT_DELETED" && protectedRows.has(trashKey(item))) item.reason = "PENDING_EDITS";
  } else {
    result = { purged: mode.purgedItems.length, purgedItems: mode.purgedItems, skipped: [] };
  }

  const dropped: { type: AnyEntity["type"]; id: string }[] = [];
  const removed: string[] = [];
  const entries: Pending[] = [];
  for (const { entityType, entityId } of result.purgedItems) {
    const row = await confirmed.get(entityId);
    const ops = (await pending.index("entityId").getAll(entityId))
      .filter((op) => op.entityType === entityType)
      .sort((a, b) => a.sequence - b.sequence);
    if (row?.type === entityType && row.deleted === true) {
      // A later edit may need the purged row's fields for recovery.
      if (!mode.local && !redundantDeletes(ops) && !ops.some((op) => op.recoveryDraft)) {
        let draft: AnyEntity | undefined = row;
        const batch = ops.some((op) => op.batchId);
        const drafts = ops.map((op) => (draft = project(draft, [op])));
        for (const [index, op] of ops.entries()) {
          const entry: Pending = {
            ...op, state: "error", error: mode.review, server: undefined,
            recoveryDraft: batch ? drafts[index] : index === 0 ? draft : undefined,
          };
          await pending.put(entry);
          entries.push(entry);
        }
      }
      await confirmed.delete(entityId);
      dropped.push({ type: entityType, id: entityId });
    }
    if (redundantDeletes(ops))
      for (const op of ops) {
        await pending.delete(op.operationId);
        removed.push(op.operationId);
      }
  }
  await tx.done;
  return { result, dropped, removed, entries };
}
