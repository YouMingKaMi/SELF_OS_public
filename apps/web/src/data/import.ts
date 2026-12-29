import { localDay, sprintBasis, sprintGraph, sprintUnit, validateSprintChanges } from "../../../../modules/sprint/index.ts";
import { parseDecimal, validSettlement } from "../../../../modules/treasury/index.ts";
import { entityTypes, spec, type EntityType } from "../../../../packages/contracts/schema.ts";
import type { FieldSpec } from "../../../../packages/contracts/fields.ts";
import type { AnyEntity, Data, Value } from "../../../../packages/contracts/entities.ts";
import { fieldPatch, treasurySyncFields } from "../../../../packages/contracts/edit.ts";
import { isCalendarOccurrence, type CalendarEventData } from "../../../../modules/calendar/index.ts";
import { database, type Pending } from "./db.ts";
import { isLocalMode } from "./local-mode.ts";
import { readAll, replaceConfirmed } from "./store.ts";
import { synchronize } from "./sync.ts";
import { queueImport, type LocalWrite } from "./command-batch.ts";

export type ParsedWorkspaceBackup = {
  exportedAt: string;
  entities: AnyEntity[];
  liveCount: number;
  deletedCount: number;
  byType: Record<string, number>;
  skippedInvalid: number;
};
export type ImportStrategy = "merge" | "replace";
export type ImportResult = { imported: number; updated: number; skipped: number; mode: "local" | "remote";
  outcome?: { confirmed: number; failed: number; waiting: number } };

const maxBackupBytes = 64 * 1024 * 1024;
const knownTypes = new Set<string>(entityTypes);

function exceedsBackupSize(text: string): boolean {
  if (text.length > maxBackupBytes) return true;
  if (text.length * 3 <= maxBackupBytes) return false;
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0)!;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes > maxBackupBytes) return true;
  }
  return false;
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
    return undefined;
  return value as Record<string, unknown>;
}

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    validDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

function id(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && !!value.trim();
}

function validField(field: FieldSpec, value: unknown): value is Value {
  switch (field.kind) {
    case "string": return typeof value === "string" && (!field.required || !!value.trim()) && value.length <= field.max;
    case "enum": return typeof value === "string" && field.values.includes(value);
    case "day": return typeof value === "string" && validDay(value);
    case "month": return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
    case "timestamp": return timestamp(value);
    case "money":
      return typeof value === "string" && (field.signed ? /^-?\d{1,18}$/ : /^\d{1,18}$/).test(value);
    case "decimal":
      return typeof value === "string" &&
        (field.signed ? /^-?\d{1,18}(\.\d{1,12})?$/ : /^\d{1,18}(\.\d{1,12})?$/).test(value);
    case "integer":
    case "number":
      return typeof value === "number" && Number.isFinite(value) && value >= field.min && value <= field.max &&
        (field.kind === "number" || Number.isInteger(value));
    case "boolean": return typeof value === "boolean";
    case "ref": return id(value);
    case "strings": return Array.isArray(value) && value.every((item) => typeof item === "string");
  }
}

function parseEntity(value: unknown): AnyEntity | undefined {
  const row = object(value);
  if (!row || !id(row.id) || typeof row.type !== "string" || !knownTypes.has(row.type) ||
      typeof row.deleted !== "boolean" || typeof row.version !== "number" ||
      !Number.isSafeInteger(row.version) || row.version < 0 || !timestamp(row.updatedAt))
    return undefined;
  const raw = object(row.data);
  if (!raw) return undefined;
  const type = row.type as EntityType;
  const data: Data = {};
  for (const [key, field] of Object.entries(spec(type).fields)) {
    const value = Object.hasOwn(raw, key) ? raw[key] : undefined;
    if (value == null || (value === "" && field.kind !== "string")) {
      if (!row.deleted && field.required) return undefined;
    } else {
      if (!validField(field, value)) return undefined;
      data[key] = value;
    }
  }
  return { id: row.id, type, deleted: row.deleted, version: row.version, updatedAt: row.updatedAt, data };
}

function newer(incoming: AnyEntity, existing: AnyEntity): boolean {
  const difference = Date.parse(incoming.updatedAt) - Date.parse(existing.updatedAt);
  return difference > 0 || difference === 0 && incoming.version > existing.version;
}

export function parseWorkspaceImport(rawText: string): ParsedWorkspaceBackup {
  if (exceedsBackupSize(rawText)) throw new Error("备份文件超过 64 MiB");
  let parsed: unknown;
  try { parsed = JSON.parse(rawText); }
  catch { throw new Error("备份文件不是有效的 JSON"); }
  const backup = object(parsed);
  if (!backup || backup.format !== "personal-council-next" || backup.version !== 1 ||
      !timestamp(backup.exportedAt) || !Array.isArray(backup.entities))
    throw new Error("备份格式无效，仅支持 SELF OS v1 工作区备份");

  const records = new Map<string, AnyEntity>();
  let skippedInvalid = 0;
  for (const value of backup.entities) {
    const entity = parseEntity(value);
    if (!entity) {
      if (String(object(value)?.type ?? "").startsWith("sprint"))
        throw Error("备份含不完整的 Sprint 记录，无法安全恢复，请核对原备份。");
      skippedInvalid++;
      continue;
    }
    const prior = records.get(entity.id);
    // A backup is a snapshot. Picking a winner here would conceal a conflicting
    // day total or even change the type of a record before the graph check.
    if (prior && (entity.type.startsWith("sprint") || prior.type.startsWith("sprint")) &&
        !identical(prior, entity)) {
      throw new Error("备份中同一条 Sprint 记录有不同内容，请核对原备份后再恢复。");
    }
    if (!prior || newer(entity, prior)) records.set(entity.id, entity);
  }
  if (!records.size && backup.entities.length) throw new Error("备份中没有可导入的有效记录");

  const byType: Record<string, number> = {};
  let deletedCount = 0;
  for (const entity of records.values()) {
    byType[entity.type] = (byType[entity.type] ?? 0) + 1;
    if (entity.deleted) deletedCount++;
  }
  return {
    exportedAt: backup.exportedAt,
    entities: [...records.values()],
    liveCount: records.size - deletedCount,
    deletedCount,
    byType,
    skippedInvalid,
  };
}

// Missing context in old backups may be interpreted only against the
// original parent, never against a different plan or unit on this device.
function checkSprintImport(
  current: Map<string, AnyEntity>,
  incoming: AnyEntity[],
  backup: ParsedWorkspaceBackup,
) {
  if (!incoming.some((r) => r.type.startsWith("sprint"))) return;
  const prior = [...current.values()];
  const graph = validateSprintChanges(prior, incoming, localDay(new Date().toISOString()), true);
  const source = sprintGraph(backup.entities);
  for (const row of incoming) {
    if (row.deleted) continue;
    const p = graph.owner.get(row.id);
    if (!p) continue;
    if (
      row.type === "sprintNode" &&
      row.data.completedDay != null &&
      !row.data.completedOn &&
      source.owner.get(row.id)?.root.data.startDay !== p.root.data.startDay
    )
      throw Error("SPRINT_DATE_REVIEW_REQUIRED");
    if (row.type === "sprintEntry" && !row.data.recordedUnit) {
      const from = source.owner.get(row.id)?.lines.find((l) => l.id === row.data.lineId);
      const target = p.lines.find((l) => l.id === row.data.lineId);
      if (!from || !target || sprintUnit(from.data.unit) !== sprintUnit(target.data.unit))
        throw Error("SPRINT_UNIT_REVIEW_REQUIRED");
    }
  }
}

async function importLocal(backup: ParsedWorkspaceBackup, strategy: ImportStrategy): Promise<ImportResult> {
  const db = await database;
  const tx = db.transaction(["confirmed", "pending", "meta"], "readwrite");
  const confirmed = tx.objectStore("confirmed");
  const result: ImportResult = { imported: 0, updated: 0, skipped: 0, mode: "local" };
  try {
    if (backup.entities.some(r=>r.type.startsWith("sprint"))) {
      const current = new Map<string,AnyEntity>(strategy==="replace"?[]:(await confirmed.getAll()).map(r=>[r.id,r]));
      const incoming=strategy==="replace"?backup.entities:backup.entities.filter(r=>!r.deleted && !current.has(r.id));
      checkSprintImport(current,incoming,backup);
    }
    if (strategy === "replace") {
      if (backup.skippedInvalid) throw new Error("备份含无效记录，不能覆盖本机数据。请先检查备份。");
      await confirmed.clear();
      await tx.objectStore("pending").clear();
      const meta = tx.objectStore("meta");
      await meta.delete("cursor");
      await meta.delete("scope");
    }
    for (const entity of backup.entities) {
      if (strategy === "replace") {
        await confirmed.put({ ...entity, version: Math.max(1, entity.version) });
        result.imported++;
        continue;
      }
      const existing = await confirmed.get(entity.id);
      if (!existing && !entity.deleted) {
        await confirmed.put(entity);
        result.imported++;
      } else {
        result.skipped++;
      }
    }
    for (const entry of backup.entities) {
      if (entry.type !== "walletEntry" || !entry.data.transferPeerId) continue;
      const row = await confirmed.get(entry.id);
      if (row?.type !== "walletEntry" || !row.data.transferPeerId) continue;
      const peer = await confirmed.get(String(row.data.transferPeerId));
      const quantity = parseDecimal(String(row.data.quantity));
      const invalid = new Error("备份中的划转或交易结算不完整，未写入本机。");
      if (!quantity || !row.data.assetId || peer?.type !== "walletEntry" || peer.deleted !== row.deleted ||
          peer.data.transferPeerId !== row.id || peer.data.at !== row.data.at ||
          peer.data.mode !== "delta" || row.data.mode !== "delta") throw invalid;
      if (row.data.costKind || peer.data.costKind) {
        const [trade, cash] = row.data.costKind ? [row.data,peer.data] : [peer.data,row.data];
        const asset = await confirmed.get(String(trade.assetId));
        const funds = await confirmed.get(String(cash.assetId));
        if (asset?.type !== "asset" || funds?.type !== "asset" ||
            !validSettlement(trade,cash,asset.data,funds.data)) throw invalid;
      } else if (peer.data.assetId !== row.data.assetId || peer.data.walletId === row.data.walletId ||
                 parseDecimal(String(peer.data.quantity)) !== -quantity) throw invalid;
    }
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* IndexedDB may have aborted the transaction itself. */ }
    await tx.done.catch(() => {});
    throw error;
  }
  await replaceConfirmed(true);
  return result;
}

/** Includes achievements that reach a focus indirectly through prerequisites. */
function achievementsDependingOnFocus(byId: ReadonlyMap<string, AnyEntity>): Set<string> {
  const affected = new Set<string>();
  const dependents = new Map<string, string[]>();
  for (const [id, { type, data }] of byId) {
    if (type !== "achievement") continue;
    if (typeof data.sourceFocusId === "string" && byId.get(data.sourceFocusId)?.type === "focus")
      affected.add(id);
    if (!Array.isArray(data.prevIds)) continue;
    for (const prerequisite of data.prevIds) {
      const list = dependents.get(prerequisite) ?? [];
      list.push(id);
      dependents.set(prerequisite, list);
    }
  }
  // Set iteration visits new entries appended during the walk.
  for (const id of affected) {
    for (const dependent of dependents.get(id) ?? []) affected.add(dependent);
  }
  return affected;
}

function* dependencies(
  entity: AnyEntity,
  byId: ReadonlyMap<string, AnyEntity>,
  deferred: ReadonlySet<string>,
  deleting: boolean,
): Generator<AnyEntity, void> {
  // Schema refs include the calendar's same-type series link and its focus link.
  for (const [key, field] of Object.entries(spec(entity.type).fields)) {
    if (field.kind !== "ref") continue;
    // On creation the parent must exist before its child can become the default.
    if (!deleting && entity.type === "category" && key === "defaultChildId") continue;
    const id = entity.data[key];
    const target = typeof id === "string" ? byId.get(id) : undefined;
    if (target?.type === field.target) yield target;
  }
  const list = entity.type === "taskList" ? entity.data.parentId : entity.type === "task" ? entity.data.listId : undefined;
  const folder = typeof list === "string" && list ? byId.get(list) : undefined;
  if (folder?.type === "taskList") yield folder;
  const links = entity.type === "task" ? [["task", entity.data.prerequisiteIds]] as const
    : entity.type === "achievement" ? [["achievement", entity.data.prevIds]] as const
    : entity.type === "focus" ? [
        ["habit", entity.data.habitIds], ["achievement", entity.data.achievementIds],
      ] as const : [];
  for (const [type, ids] of links) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids) {
      const target = byId.get(id);
      if (target?.type !== type) continue;
      // The source focus is a hard reference; defer possible back-links in the focus list.
      if (entity.type === "focus" && type === "achievement" && (deleting || deferred.has(id))) continue;
      yield target;
    }
  }
}

function dependencyOrder(
  entities: AnyEntity[],
  deleting = false,
  extra: ReadonlyMap<string, AnyEntity[]> = new Map(),
): AnyEntity[] {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const unvisited = new Set(byId.keys());
  const deferred = deleting ? new Set<string>() : achievementsDependingOnFocus(byId);
  const ordered: AnyEntity[] = [];
  function* before(entity: AnyEntity) {
    // A calendar exception tombstone brought forward only releases a link.
    if (deleting || !entity.deleted) yield* dependencies(entity, byId, deferred, deleting);
    yield* (extra.get(entity.id) ?? []);
  }
  // Visit IDs in lexical order so unrelated records and cycles have a repeatable order.
  for (const id of [...byId.keys()].sort()) {
    if (!unvisited.delete(id)) continue;
    const entity = byId.get(id)!;
    const stack = [{ entity, refs: before(entity) }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const next = frame.refs.next();
      if (next.done) {
        ordered.push(frame.entity);
        stack.pop();
      } else if (unvisited.delete(next.value.id)) {
        // Marking on entry skips an edge back into the active path, preserving the payload.
        stack.push({ entity: next.value, refs: before(next.value) });
      }
    }
  }
  return ordered;
}

/** Some puts need to release the destination's old exception links before claiming new ones. */
function calendarImportOrder(writes: AnyEntity[], deletions: AnyEntity[], current: ReadonlyMap<string, AnyEntity>) {
  const nextById = new Map([...writes, ...deletions].map((entity) => [entity.id, entity]));
  const writesById = new Map(writes.map((entity) => [entity.id, entity]));
  const calendarWrites = writes.filter(({ type }) => type === "calendarEvent");
  const incomingOverrides = new Map(calendarWrites
    .filter(({ data }) => data.seriesId && data.occurrenceDay)
    .map((entity) => [JSON.stringify([entity.data.seriesId, entity.data.occurrenceDay]), entity]));
  const earlyDeletes = new Set<AnyEntity>();
  const extra = new Map<string, AnyEntity[]>();
  for (const before of current.values()) {
    const { seriesId, occurrenceDay } = before.data;
    if (before.deleted || before.type !== "calendarEvent" || typeof seriesId !== "string" || typeof occurrenceDay !== "string")
      continue;
    const after = nextById.get(before.id);
    if (!after || (!after.deleted && after.data.seriesId === seriesId && after.data.occurrenceDay === occurrenceDay))
      continue;
    const parent = writesById.get(seriesId);
    const changesParent = parent?.type === "calendarEvent" &&
      !isCalendarOccurrence(parent.data as CalendarEventData, occurrenceDay);
    const replacement = incomingOverrides.get(JSON.stringify([seriesId, occurrenceDay]));
    for (const dependent of [changesParent ? parent : undefined, replacement]) {
      if (!dependent || dependent.id === after.id ||
          (dependent === parent && after.data.seriesId === seriesId && !after.deleted)) continue;
      const prior = extra.get(dependent.id) ?? [];
      prior.push(after);
      extra.set(dependent.id, prior);
      if (after.deleted) earlyDeletes.add(after);
    }
  }
  return {
    writes: dependencyOrder([...writes, ...earlyDeletes], false, extra),
    deletions: dependencyOrder(deletions.filter((entity) => !earlyDeletes.has(entity)), true).reverse(),
  };
}


export type ImportReview = {
  backup: ParsedWorkspaceBackup;
  additions: number;
  missingIds: Set<string>;
  protectedRows: number;
  changes: { before: AnyEntity; after: AnyEntity }[];
  approved: Set<string>;
};

// A backup is not authority to bind a live connector or advance a snapshot clock.
function importable(row: AnyEntity, current?: AnyEntity): AnyEntity {
  if (row.type !== "wallet" || isLocalMode()) return row;
  const data = { ...row.data };
  for (const key of treasurySyncFields) {
    delete data[key];
    if (current?.data[key] !== undefined) data[key] = current.data[key];
  }
  return { ...row, data };
}

function identical(a: AnyEntity, b: AnyEntity) {
  return a.type === b.type && a.deleted === b.deleted &&
    (a.deleted || Object.keys(fieldPatch(a.data, b.data)).length === 0);
}

export async function reviewImport(backup: ParsedWorkspaceBackup): Promise<ImportReview> {
  const current = new Map((await readAll()).map((row) => [row.id, row]));
  const review: ImportReview = { backup, additions: 0, missingIds: new Set(), protectedRows: 0, changes: [], approved: new Set() };
  for (const row of backup.entities) {
    const before = current.get(row.id);
    const after = importable(row, before);
    if (before && identical(before, after)) continue;
    if (!before && after.deleted) continue;
    if (!isLocalMode() && (after.data.costSourceId !== undefined || before?.data.costSourceId !== undefined))
      review.protectedRows++;
    else if (!before) { review.additions++; review.missingIds.add(after.id); }
    else if (!isLocalMode() && before.type === after.type) review.changes.push({ before, after });
  }
  return review;
}

// Count logical records, including two-stage restores, after the outbox has had a chance to drain.
export async function importOutcome(entries: Pending[]) {
  const db = await database;
  const tx = db.transaction(["pending", "confirmed"], "readonly");
  const [outbox, records] = await Promise.all([
    tx.objectStore("pending").getAll(), tx.objectStore("confirmed").getAll(),
  ]);
  await tx.done;
  const pending = new Map(outbox.map(op => [op.operationId, op]));
  const versions = new Map(records.map(row => [row.id, row.version]));
  const failed = new Set<string>(), waiting = new Set<string>(), all = new Set<string>();
  for (const op of entries) {
    all.add(op.entityId);
    const state = pending.get(op.operationId)?.state;
    if (state === "conflict" || state === "error") failed.add(op.entityId);
    else if (state || (versions.get(op.entityId) ?? 0) <= op.baseVersion) waiting.add(op.entityId);
  }
  for (const id of failed) waiting.delete(id);
  return { confirmed: all.size - waiting.size - failed.size, failed: failed.size, waiting: waiting.size };
}

export async function importWorkspaceBackup(
  backup: ParsedWorkspaceBackup,
  strategy: ImportStrategy,
  review?: ImportReview,
  onQueued?: () => void,
): Promise<ImportResult> {
  if (isLocalMode()) return importLocal(backup, strategy);
  if (strategy === "replace")
    throw new Error("连接服务器模式下仅支持合并导入，避免误覆盖其他设备数据");

  const result: ImportResult = { imported: 0, updated: 0, skipped: 0, mode: "remote" };
  const current = new Map((await readAll()).map((entity) => [entity.id, entity]));
  const allowed = new Map(review?.backup === backup ? review.changes
    .filter(({ before }) => review.approved.has(before.id)).map(change => [change.before.id, change]) : []);
  const writes: AnyEntity[] = [];
  const deletions: AnyEntity[] = [];
  for (const row of backup.entities) {
    const existing = current.get(row.id);
    const entity = importable(row, existing);
    const approval = allowed.get(entity.id);
    if (approval && (!existing || existing.version !== approval.before.version ||
      !identical(existing, approval.before) || !identical(entity, approval.after)))
      throw new Error("预览后记录已变化，请重新选择备份并核对。");
    if ((existing && (!approval || existing.type !== entity.type || identical(existing, entity))) ||
        (!existing && (entity.deleted || (review && !review.missingIds.has(entity.id)))) || entity.data.costSourceId !== undefined || existing?.data.costSourceId !== undefined) {
      result.skipped++;
      continue;
    }
    if (entity.deleted) deletions.push({ ...entity, data: existing!.data });
    else writes.push(entity);
  }
  checkSprintImport(current,[...writes,...deletions],backup);
  const unwrittenAchievements = new Set(writes.filter(({ type, id }) =>
    type === "achievement" && (!current.has(id) || current.get(id)?.deleted)
  ).map(({ id }) => id));
  const ordered = calendarImportOrder(writes, deletions, current);
  // Entries are leaves. Restore both wallets before their first leg, and later resets after transfers.
  const entries = ordered.writes.filter(row => row.type === "walletEntry")
    .sort((a, b) => Date.parse(String(a.data.at)) - Date.parse(String(b.data.at)));
  ordered.writes = [...ordered.writes.filter(row => row.type !== "walletEntry"), ...entries];
  const deferred: LocalWrite[] = [];
  const commands: LocalWrite[] = [];
  const prerequisites = new Set(writes.flatMap(({ type, data }) =>
    type === "task" && Array.isArray(data.prerequisiteIds) ? data.prerequisiteIds : []));
  const postpone = new Set<string>();
  for (const { id, type, data } of ordered.writes) {
    if (type !== "task" || current.has(id)) continue;
    // Attach historical edges while newly restored prerequisites are pending.
    // Complete the affected chain afterwards in topological order, preserving timestamps.
    if ((prerequisites.has(id) && data.status !== "pending") ||
        (data.status === "completed" && Array.isArray(data.prerequisiteIds) &&
         data.prerequisiteIds.some(key => postpone.has(key)))) postpone.add(id);
  }
  for (const entity of ordered.writes) {
    const { type, id } = entity;
    const baseVersion = current.get(id)?.version ?? 0;
    if (entity.deleted) {
      commands.push({ type, id, baseVersion, action: "delete" });
      result.updated++;
      continue;
    }
    const data = { ...entity.data };
    const later: Data = {};
    if (type === "focus" && Array.isArray(data.achievementIds)) {
      const ready = data.achievementIds.filter((key) => !unwrittenAchievements.has(key));
      if (ready.length !== data.achievementIds.length) {
        later.achievementIds = data.achievementIds;
        data.achievementIds = ready;
      }
    }
    if (type === "category" && data.defaultChildId) {
      later.defaultChildId = data.defaultChildId;
      delete data.defaultChildId;
    }
    if (postpone.has(id)) {
      later.status = data.status;
      if (data.completedAt) later.completedAt = data.completedAt;
      delete data.completedAt;
      data.status = "pending";
    }
    if (Object.keys(later).length) deferred.push({ type, id, action: "patch", data: later, baseVersion: baseVersion + 1 });
    commands.push({ type, id, action: "put", data, baseVersion });
    if (type === "achievement") unwrittenAchievements.delete(id);
    if (current.has(id)) result.updated++;
    else result.imported++;
  }
  commands.push(...deferred);
  for (const {type, id} of ordered.deletions) {
    commands.push({ type, id, action: "delete", baseVersion: current.get(id)!.version });
    result.updated++;
  }
  if (commands.length) {
    const byId = new Map(commands.filter(op => op.type === "walletEntry").map(op => [op.id, op]));
    const link = (op: LocalWrite) => (op.data ?? current.get(op.id)?.data)?.transferPeerId;
    for (const op of byId.values()) {
      const peer = link(op);
      if (!peer || op.importBatchId) continue;
      const other = byId.get(String(peer));
      if (!other || other.action !== op.action || link(other) !== op.id)
        throw new Error("划转必须同时恢复或删除对应的两条流水，请重新核对。");
      op.importBatchId = other.importBatchId = crypto.randomUUID();
    }
    const entries = await queueImport(orderSprintRestore(commands, current));
    if (onQueued) {
      onQueued();
      try {
        await synchronize();
        result.outcome = await importOutcome(entries);
      } catch {
        // The transaction has committed locally. A connectivity failure must not prompt a second import.
      }
    } else void synchronize();
  }
  return result;
}

// A closed period is immutable. Replay new histories one at a time, after
// their domains and before opening the current period. Never reopen live data.
function orderSprintRestore(commands: LocalWrite[], current: Map<string, AnyEntity>) {
  const periods = commands.filter((c) => c.type === "sprint" && c.action === "put" && !current.has(c.id));
  if (!periods.length) return commands;
  if (
    periods.filter((c) => c.data?.status === "active").length > 1 ||
    [...current.values()].some((r) => !r.deleted && r.type === "sprint" && r.data.status === "active")
  )
    throw Error("恢复新一期或历史 Sprint 前，请先结束当前 Sprint，确保备份里只有一期处于进行中。");
  const groups = new Map<string, LocalWrite[]>();
  const owners = new Map<string, string>();
  const other: LocalWrite[] = [];
  for (const c of commands) {
    if (c.type === "sprint" && c.action === "put" && !current.has(c.id)) {
      groups.set(c.id, [c]);
      owners.set(c.id, c.id);
      continue;
    }
    const parent =
      c.type === "sprintLine"
        ? c.data?.sprintId
        : c.type === "sprintNode"
          ? c.data?.stageId
          : c.type === "sprintEntry" || c.type === "sprintStage"
            ? c.data?.lineId
            : undefined;
    const owner = typeof parent === "string" ? owners.get(parent) : undefined;
    if (!owner) {
      other.push(c);
      continue;
    }
    owners.set(c.id, owner);
    groups.get(owner)!.push(c);
  }
  for (const [id, group] of groups) {
    const [root, ...children] = group;
    if (root.data?.status === "active") continue;
    // Versions belong to the destination account. Validate the source proof
    // before import, then seal against the versions actually being restored.
    const { closedDay, status, closeBasis: _proof, ...rest } = root.data!;
    const closeBasis = sprintBasis(
      children.map((c) => ({ id: c.id, version: (c.baseVersion ?? 0) + 1 })),
      !closedDay,
    );
    other.push({ ...root, data: { ...rest, status: "active" } }, ...children, {
      type: "sprint",
      id,
      action: "patch",
      baseVersion: 1,
      data: { status, closedDay, closeBasis },
    });
  }
  for (const group of groups.values()) if (group[0].data?.status === "active") other.push(...group);
  return other;
}
