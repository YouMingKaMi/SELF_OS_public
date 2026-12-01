import { schema, type AnyEntity, type EntityType } from "./entities.ts";
import type { EntitySpec } from "./fields.ts";
import { maxPurgeTrashItems, type PurgeTrashRequest, type PurgeTrashResponse, type PurgeTrashTarget } from "./trash.ts";

export const trashKey = ({ entityType, entityId }: PurgeTrashTarget) =>
  entityType + ":" + entityId.toLowerCase();
export const trashTarget = ({ type, id }: Pick<AnyEntity, "type" | "id">): PurgeTrashTarget =>
  ({ entityType: type, entityId: id });

export function trashSelection({ all, items }: PurgeTrashRequest): PurgeTrashTarget[] | undefined {
  if (all === true && items === undefined) return undefined;
  if (all === true || !items?.length || items.length > maxPurgeTrashItems)
    throw new Error("INVALID_TRASH_SELECTION");
  return [...new Map(items.map((item) => [trashKey(item), {
    ...item, entityId: item.entityId.toLowerCase(),
  }])).values()];
}

export const referenceFields = (Object.entries(schema) as [EntityType, EntitySpec][]).flatMap(
  ([source, spec]) => Object.entries(spec.fields).flatMap(([field, metadata]) =>
    metadata.kind === "ref" ? [{ source, field, target: metadata.target as EntityType }] : []),
);
type TrashRow = PurgeTrashTarget & { deleted: boolean };
export type TrashReference = { source: TrashRow; target: PurgeTrashTarget };

const refsByType = new Map<EntityType, typeof referenceFields>();
for (const ref of referenceFields) {
  const fields = refsByType.get(ref.source) ?? [];
  fields.push(ref);
  refsByType.set(ref.source, fields);
}
export function* trashReferences(rows: Iterable<AnyEntity>): Iterable<TrashReference> {
  for (const row of rows)
    for (const { field, target } of refsByType.get(row.type) ?? []) {
      const entityId = row.data[field];
      if (typeof entityId === "string")
        yield { source: { ...trashTarget(row), deleted: row.deleted }, target: { entityType: target, entityId } };
    }
}

/** Order children before parents. Unselected rows, live rows and cycles keep their targets intact. */
export function planTrashPurge(
  selection: PurgeTrashTarget[] | undefined,
  rows: Iterable<TrashRow>,
  references: Iterable<TrashReference>,
): PurgeTrashResponse {
  const existing = new Map([...rows].map((row) => [trashKey(row), row]));
  const candidates = new Map<string, { target: PurgeTrashTarget; incoming: number; reason?: string }>();
  const skipped: PurgeTrashResponse["skipped"] = [];
  for (const target of selection ?? [...existing.values()].filter((row) => row.deleted === true)) {
    const key = trashKey(target);
    const row = existing.get(key);
    const item = { entityType: target.entityType, entityId: target.entityId };
    if (row?.deleted === true) candidates.set(key, {
      target: { entityType: row.entityType, entityId: row.entityId }, incoming: 0,
    });
    else skipped.push({ ...item, reason: row ? "NOT_DELETED" : "NOT_FOUND" });
  }

  const outgoing = new Map<string, string[]>();
  for (const { source, target } of references) {
    const targetKey = trashKey(target);
    const candidate = candidates.get(targetKey);
    if (!candidate) continue;
    const sourceKey = trashKey(source);
    if (source.deleted !== true) candidate.reason = "REFERENCED_BY_LIVE_RECORD";
    else if (!candidates.has(sourceKey)) candidate.reason ??= "REFERENCED_BY_TRASHED_RECORD";
    else {
      candidate.incoming++;
      const edges = outgoing.get(sourceKey) ?? [];
      edges.push(targetKey);
      outgoing.set(sourceKey, edges);
    }
  }

  const ready = [...candidates].filter(([, item]) => !item.reason && !item.incoming).map(([key]) => key);
  const purgedItems: PurgeTrashTarget[] = [];
  for (let i = 0; i < ready.length; i++) {
    const key = ready[i];
    purgedItems.push(candidates.get(key)!.target);
    candidates.delete(key);
    for (const target of outgoing.get(key) ?? []) {
      const next = candidates.get(target)!;
      if (--next.incoming === 0 && !next.reason) ready.push(target);
    }
  }
  for (const { target, reason } of candidates.values())
    skipped.push({ ...target, reason: reason ?? "REFERENCED_BY_TRASHED_RECORD" });
  return { purged: purgedItems.length, skipped, purgedItems };
}
