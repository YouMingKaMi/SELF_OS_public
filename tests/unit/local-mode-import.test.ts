import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after, type TestContext } from "node:test";
import type { AnyEntity } from "../../packages/contracts/entities.ts";
import type { Pending } from "../../apps/web/src/data/db.ts";
import { MemoryStore, SyncService } from "../../modules/kernel/server.ts";
import { buildApp, developmentAuth } from "../../services/api/app.ts";
import { client } from "../support.ts";
import { trashTarget } from "../../packages/contracts/trash-order.ts";
import { composeRules } from "../../services/api/compose.ts";

type StoreName = "confirmed" | "pending" | "meta" | "snapshot";
type Row = AnyEntity | Pending | string;
const stores = {
  confirmed: new Map<string, Row>(),
  pending: new Map<string, Row>(),
  meta: new Map<string, Row>(),
  snapshot: new Map<string, Row>(),
};
let rejectedPut: string | undefined;
const dbFixture = {
  async get(name: StoreName, key: string) {
    return structuredClone(stores[name].get(key));
  },
  async getAll(name: StoreName) {
    return structuredClone([...stores[name].values()]);
  },
  async count(name: StoreName) { return stores[name].size; },
  async put(name: StoreName, value: Row, key: string) { stores[name].set(key, structuredClone(value)); },
  async clear(name: StoreName) { stores[name].clear(); },
  async getAllFromIndex(name: "confirmed" | "pending", index: "type" | "entityId", value: string) {
    assert.equal(index, name === "confirmed" ? "type" : "entityId");
    return (await this.getAll(name)).filter((row) =>
      (name === "confirmed" ? (row as AnyEntity).type : (row as Pending).entityId) === value);
  },
  transaction(names: StoreName | StoreName[], mode: "readonly" | "readwrite") {
    const scope = typeof names === "string" ? [names] : names;
    const staged = new Map(scope.map((name) => [name, new Map(stores[name])]));
    let aborted = false;
    function objectStore(name: StoreName) {
      const rows = staged.get(name);
      if (!rows) throw new Error("store is outside the transaction scope");
      function canWrite() {
        assert.equal(mode, "readwrite");
        assert.equal(aborted, false);
      }
      function openRows(values: Row[]) {
        const at = (index: number): unknown => index < values.length
          ? { value: structuredClone(values[index]), continue: async () => at(index + 1) } : null;
        return at(0);
      }
      return {
        async get(key: string) { return structuredClone(rows.get(key)); },
        async getKey(key: string) { return rows.has(key) ? key : undefined; },
        async getAll(range?: { lower:string }, count?: number) {
          if (!count) return structuredClone([...rows.values()]);
          const keys = [...rows.keys()].sort().filter(id => !range || id > range.lower);
          return structuredClone(keys.slice(0, count).map(key => rows.get(key)));
        },
        async count() { return rows.size; },
        async openCursor() { return openRows([...rows.values()]); },
        async put(row: Row, key?: string) {
          canWrite();
          const id = key ?? (name !== "pending" ? (row as AnyEntity).id : (row as Pending).operationId);
          if (id === rejectedPut) throw new Error("fixture write failed");
          rows.set(id, structuredClone(row));
        },
        async delete(key: string) { canWrite(); rows.delete(key); },
        async clear() { canWrite(); rows.clear(); },
        index(index: string) {
          if (name === "confirmed") {
            assert.equal(index, "type");
            return {
              async getAll(type:string) {
                return structuredClone([...rows.values()].filter((row) => (row as AnyEntity).type === type));
              },
              async openCursor(type: string) {
              return openRows([...rows.values()].filter((row) => (row as AnyEntity).type === type));
            } };
          }
          assert.equal(name, "pending");
          assert.ok(index === "entityId" || index === "sequence" || index === "batchId");
          return {
            async getAll(id: string) {
              assert.ok(index === "entityId" || index === "batchId");
              return structuredClone([...rows.values()].filter((row) => (row as Pending)[index] === id));
            },
            async openCursor() {
              assert.equal(index, "sequence");
              return openRows([...rows.values()].sort((a, b) => (a as Pending).sequence - (b as Pending).sequence));
            },
          };
        },
      };
    }
    return {
      objectStore,
      store: scope.length === 1 ? objectStore(scope[0]) : undefined,
      get done() {
        if (aborted) return Promise.reject(new Error("fixture transaction aborted"));
        if (mode === "readwrite") for (const [name, rows] of staged) stores[name] = rows;
        return Promise.resolve();
      },
      abort() { aborted = true; },
    };
  },
};

// Supply an isolated transaction adapter for Node, which has no IndexedDB.
const nativeChannel = globalThis.BroadcastChannel;
let storeChannel: BroadcastChannel | undefined;
after(() => storeChannel?.close());
class TestBroadcastChannel extends nativeChannel {
  constructor() {
    super(crypto.randomUUID());
    storeChannel = this;
  }
}
globalThis.BroadcastChannel = TestBroadcastChannel;
const fixtureKey = Symbol.for("selfos.test.local-mode.database");
Object.defineProperty(globalThis, fixtureKey, { value: dbFixture, configurable: true });
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "idb" && context.parentURL?.endsWith("apps/web/src/data/db.ts")
      ? { shortCircuit: true, url: "data:text/javascript,export const openDB=async()=>globalThis[Symbol.for('selfos.test.local-mode.database')]" }
      : next(specifier, context);
  },
});
const { isLocalMode, setLocalModeOverrideForTest } = await import("../../apps/web/src/data/local-mode.ts");
const { importWorkspaceBackup, parseWorkspaceImport, reviewImport, importOutcome } = await import("../../apps/web/src/data/import.ts");
const { enqueue, enqueueTogether, pairDevice, startSync, statusSnapshot, synchronize } = await import("../../apps/web/src/data/sync.ts");
const { enqueue: enqueueTask, toTask } = await import("../../apps/web/src/data/tasks.ts");
const { fetchQuotes, searchQuotes } = await import("../../apps/web/src/data/quotes.ts");
const { ensure, pendingSnapshot, ready, readAll, snapshot, subscribe } = await import("../../apps/web/src/data/store.ts");
const { isAndroidLocalMode } = await import("../../apps/web/src/ui/android-bridge.ts");
const { purgeTrash } = await import("../../apps/web/src/data/entities.ts");
const { writeWorkspaceExport } = await import("../../apps/web/src/data/export.ts");
await ready;
hooks.deregister();
Reflect.deleteProperty(globalThis, fixtureKey);
globalThis.BroadcastChannel = nativeChannel;

const earlier = "2026-01-01T00:00:00.000Z";
const later = "2026-02-01T00:00:00.000Z";
const record = (type: AnyEntity["type"], id: string, data: AnyEntity["data"]): AnyEntity => ({
  type, id, data, version: 1, updatedAt: earlier, deleted: false,
});
const task = (id: string, version = 1, updatedAt = earlier): AnyEntity => ({
  id, version, updatedAt, type: "task", deleted: false,
  data: { title: "备份事项", status: "pending", scheduleKind: "unscheduled" },
});
const format = (entities: unknown[]) => ({ format: "personal-council-next", version: 1, exportedAt: later, entities });
const backupOf = (...entities: AnyEntity[]) => parseWorkspaceImport(JSON.stringify(format(entities)));

async function approvedMerge(backup: ReturnType<typeof backupOf>) {
  const review = await reviewImport(backup);
  for (const change of review.changes) review.approved.add(change.before.id);
  return importWorkspaceBackup(backup, "merge", review);
}

function local(t: TestContext) {
  for (const table of Object.values(stores)) table.clear();
  setLocalModeOverrideForTest(true);
  t.after(() => { setLocalModeOverrideForTest(null); rejectedPut = undefined; });
}

function remote(t: TestContext) {
  local(t);
  setLocalModeOverrideForTest(false);
  t.mock.method(globalThis, "fetch", () => assert.fail("offline remote import must only enqueue"));
}

function queuedWrites(): Pending[] {
  return (Array.from(stores.pending.values()) as Pending[]).sort((a, b) => a.sequence - b.sequence);
}

test("local mode is detected by the bundled origin, native bridge or explicit override", (t) => {
  const origin = Object.getOwnPropertyDescriptor(globalThis, "location");
  const window = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    if (origin) Object.defineProperty(globalThis, "location", origin);
    else Reflect.deleteProperty(globalThis, "location");
    if (window) Object.defineProperty(globalThis, "window", window);
    else Reflect.deleteProperty(globalThis, "window");
    setLocalModeOverrideForTest(null);
  });
  assert.equal(isLocalMode(), false);
  Object.defineProperty(globalThis, "location", { configurable: true, value: { hostname: "appassets.androidplatform.net" } });
  assert.equal(isLocalMode(), true);
  setLocalModeOverrideForTest(false);
  assert.equal(isLocalMode(), false);
  setLocalModeOverrideForTest(null);
  Reflect.deleteProperty(globalThis, "location");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { SelfOSAndroid: { isLocalMode: () => true } } });
  assert.equal(isLocalMode(), true);
  assert.equal(isAndroidLocalMode(), true);
});

test("v1 parser keeps the newest valid record per ID and strips unknown fields", () => {
  const tombstone = { ...task("deleted"), deleted: true, data: {} };
  const clean = { ...task("duplicate", 2, later), data: { ...task("x").data, title: "最新" } };
  const parsed = parseWorkspaceImport(JSON.stringify(format([
    task("duplicate", 99, earlier), task("duplicate", 1, later),
    { ...clean, updatedAt: "2026-02-01T08:00:00+08:00", data: { ...clean.data, unknown: {} } },
    tombstone,
    { ...task("unknown"), type: "madeUp" },
    task("bad-date", 1, "2026-02-30T00:00:00Z"),
    { ...task("bad-version"), version: undefined },
    { ...task("missing-title"), data: { status: "pending", scheduleKind: "unscheduled" } },
    { ...task("bad-field"), data: { ...clean.data, prerequisiteIds: [42] } },
    { ...task("bad-data"), data: [] },
    { ...task("bad-deleted"), deleted: "false" },
  ])));
  assert.equal(parsed.exportedAt, later);
  assert.equal(parsed.liveCount, 1);
  assert.equal(parsed.deletedCount, 1);
  assert.equal(parsed.skippedInvalid, 7);
  assert.deepEqual(parsed.byType, { task: 2 });
  assert.deepEqual(parsed.entities, [{ ...clean, updatedAt: "2026-02-01T08:00:00+08:00" }, tombstone]);
});

test("v1 parser rejects malformed envelopes, nonempty invalid backups, and oversize UTF-8 text", () => {
  for (const envelope of [
    { ...format([]), format: "other" }, { ...format([]), version: 2 },
    { ...format([]), exportedAt: "yesterday" }, { ...format([]), entities: {} },
  ]) {
    assert.throws(() => parseWorkspaceImport(JSON.stringify(envelope)), /备份格式无效/);
  }
  assert.throws(() => parseWorkspaceImport("{"), /有效的 JSON/);
  for (const invalid of [
    { ...task("a"), data: { ...task("a").data, title: " " } },
    { ...task("a"), data: { ...task("a").data, status: "unknown" } },
    { ...task("a"), id: "x".repeat(129) },
    { ...task("a"), version: -1 },
  ]) {
    assert.throws(() => parseWorkspaceImport(JSON.stringify(format([invalid]))), /没有可导入的有效记录/);
  }
  assert.deepEqual(backupOf().entities, []);
  assert.throws(() => parseWorkspaceImport("界".repeat(Math.floor(64 * 1024 * 1024 / 3) + 1)), /超过 64 MiB/);
});

test("local replace clears outbox and sync metadata atomically and refreshes loaded records", async (t) => {
  local(t);
  const original = task("original");
  stores.confirmed.set(original.id, original);
  stores.pending.set("pending", {
    operationId: "pending", entityId: original.id, entityType: "task", action: "delete",
    state: "queued", baseVersion: 1, occurredAt: earlier, sequence: 1,
  });
  stores.meta.set("cursor", "42");
  stores.meta.set("scope", "old");
  stores.meta.set("device", "test-device");
  await ensure("task");
  assert.deepEqual(snapshot("task"), [original]);

  const next = task("new", 0);
  const tombstone = { ...task("trash"), deleted: true };
  rejectedPut = tombstone.id;
  await assert.rejects(importWorkspaceBackup(backupOf(next, tombstone), "replace"), /fixture write failed/);
  assert.deepEqual([...stores.confirmed.keys()], [original.id]);
  assert.equal(stores.pending.size, 1);
  assert.equal(stores.meta.get("cursor"), "42");
  rejectedPut = undefined;
  assert.deepEqual(await importWorkspaceBackup(backupOf(next, tombstone), "replace"),
    { imported: 2, updated: 0, skipped: 0, mode: "local" });
  assert.deepEqual([...stores.confirmed.values()], [{ ...next, version: 1 }, tombstone]);
  assert.deepEqual(snapshot("task"), [{ ...next, version: 1 }]);
  assert.deepEqual(pendingSnapshot(), []);
  assert.equal(stores.pending.size, 0);
  assert.deepEqual([...stores.meta], [["device", "test-device"]]);

  const chunks: string[] = [];
  await writeWorkspaceExport((chunk) => { chunks.push(chunk); });
  assert.deepEqual(parseWorkspaceImport(chunks.join("")).entities, [{ ...next, version: 1 }, tombstone]);
});

test("local merge is additive even when a tombstone or version looks newer", async (t) => {
  local(t);
  await importWorkspaceBackup(backupOf(task("later-date", 7), task("same-date", 2), task("older-date", 1, later)), "replace");
  const added = task("added", 0);
  const deleted = { ...task("later-date", 1, later), deleted: true };
  const tie = task("same-date", 5, "2026-01-01T08:00:00+08:00");
  const imported = backupOf(added, deleted, tie, task("older-date", 99));
  assert.deepEqual(await importWorkspaceBackup(imported, "merge"),
    { imported: 1, updated: 0, skipped: 3, mode: "local" });
  assert.deepEqual(stores.confirmed.get(added.id), added);
  assert.deepEqual(stores.confirmed.get(deleted.id), task("later-date", 7));
  assert.deepEqual(stores.confirmed.get(tie.id), task("same-date", 2));
  assert.equal(stores.pending.size, 0);
  assert.deepEqual(await importWorkspaceBackup(imported, "merge"),
    { imported: 0, updated: 0, skipped: 4, mode: "local" });
});

test("remote import rejects replacement and merges through the regular queue", async (t) => {
  remote(t);
  const existing = task("same");
  const change = task("change");
  const deleted = { ...task("tombstone"), deleted: true };
  stores.confirmed.set(existing.id, existing);
  stores.confirmed.set(change.id, change);
  stores.confirmed.set(deleted.id, deleted);
  const currentPending = { ...task("already-queued"), data: { ...task("x").data, title: "队列里" } };
  await enqueue("task", currentPending.id, "put", currentPending.data);
  const changed = { ...change, deleted: true };
  const input = backupOf(task("new"), { ...existing, updatedAt: later, version: 6 },
    changed, deleted, { ...task("missing-tombstone"), deleted: true }, currentPending);
  await assert.rejects(importWorkspaceBackup(input, "replace"), /连接服务器模式下仅支持合并导入/);
  assert.deepEqual(await approvedMerge(input),
    { imported: 1, updated: 1, skipped: 4, mode: "remote" });
  assert.deepEqual([...stores.confirmed.values()], [existing, change, deleted]);
  assert.deepEqual(queuedWrites().map(({ entityId, action }) => [entityId, action]),
    [["already-queued", "put"], ["new", "put"], ["change", "delete"]]);
  assert.deepEqual(await importWorkspaceBackup(input, "merge"),
    { imported: 0, updated: 0, skipped: 6, mode: "remote" });
  await synchronize();
});

test("remote import queues references before their dependents from a child-first backup", async (t) => {
  remote(t);
  const rows = [
    record("domain", "practice-4", { name: "领域" }),
    record("activity", "practice-3", { name: "子领域", domainId: "practice-4" }),
    record("problem", "practice-2", { title: "主问题", status: "pending", domainId: "practice-4", activityId: "practice-3" }),
    record("solution", "practice-1", { title: "方案", status: "pending", problemId: "practice-2" }),
    record("category", "money-3", { name: "父科目" }),
    record("category", "money-2", { name: "子科目", parentId: "money-3" }),
    record("expense", "money-1", {
      title: "花销", mode: "immediate", amountMinor: "100", day: "2026-01-01", categoryId: "money-3", subcategoryId: "money-2",
    }),
    record("storageBox", "storage-3", { name: "父箱", zone: "家" }),
    record("storageBox", "storage-2", { name: "子箱", zone: "家", parentId: "storage-3" }),
    record("storageItem", "storage-1", { name: "物品", status: "in_box", boxId: "storage-2", homeBoxId: "storage-2" }),
    record("habit", "habit-3", { name: "习惯", kind: "binary", status: "active" }),
    record("habitRule", "habit-2", { habitId: "habit-3", effectiveFrom: "2026-01-01" }),
    record("habitLog", "habit-1", { habitId: "habit-3", ruleId: "habit-2", day: "2026-01-01" }),
    record("wallet", "wallet-3", { name: "钱包", category: "stock", currency: "CNY" }),
    record("asset", "wallet-2", { name: "股票", kind: "stock" }),
    record("walletEntry", "wallet-1", { walletId: "wallet-3", assetId: "wallet-2", mode: "set", quantity: "1", at: earlier }),
    record("checklist", "checklist-2", { name: "清单" }),
    record("checklistRun", "checklist-1", { checklistId: "checklist-2", day: "2026-01-01" }),
    record("metric", "metric-2", { name: "指标" }),
    record("metricLog", "metric-1", { metricId: "metric-2", day: "2026-01-01", value: 1 }),
    task("task-2"),
    { ...task("task-1"), data: { ...task("task-1").data, prerequisiteIds: ["task-2"] } },
    record("achievement", "achievement-2", { title: "前置成就", scope: "lifetime" }),
    record("achievement", "achievement-1", { title: "后续成就", scope: "lifetime", prevIds: ["achievement-2"] }),
  ];
  const input = backupOf(...rows.toReversed());
  assert.deepEqual(await importWorkspaceBackup(input, "merge"),
    { imported: rows.length, updated: 0, skipped: 0, mode: "remote" });
  const queue = queuedWrites();
  assert.equal(queue.length, rows.length);
  assert.ok(queue.every(({ action }) => action === "put"));
  const position = new Map(queue.map(({ entityId, sequence }) => [entityId, sequence]));
  for (const chain of [
    ["practice-4", "practice-3", "practice-2", "practice-1"],
    ["money-3", "money-2", "money-1"],
    ["storage-3", "storage-2", "storage-1"],
    ["habit-3", "habit-2", "habit-1"],
    ["wallet-3", "wallet-1"],
    ["wallet-2", "wallet-1"],
    ["checklist-2", "checklist-1"],
    ["metric-2", "metric-1"],
    ["task-2", "task-1"],
    ["achievement-2", "achievement-1"],
  ]) {
    for (let index = 1; index < chain.length; index++) {
      const parent = chain[index - 1];
      const child = chain[index];
      assert.ok(position.get(parent)! < position.get(child)!, `${parent} must precede ${child}`);
    }
  }
  await synchronize();
});

test("remote Focus backup replay resolves plain and reciprocal references and tombstones", async (t) => {
  remote(t);
  const ids = Array.from({ length: 10 }, (_, index) => "00000000-0000-4000-8000-" + String(index).padStart(12, "0"));
  const [taskId, progressId, sessionId, focusId, automaticId, manualId, habitId, habitAwardId, domainId, followUpId] = ids;
  const rows = [
    { ...task(taskId), data: { ...task(taskId).data, focusId } },
    record("progress", progressId, { body: "阶段记录", day: "2026-01-01", domainId, focusId }),
    record("session", sessionId, { title: "推进", status: "finished", day: "2026-01-01", domainId, focusId }),
    record("focus", focusId, {
      title: "焦点", kind: "long", status: "active", domainId,
      habitIds: [habitId], achievementIds: [automaticId, manualId, habitAwardId, followUpId],
    }),
    record("achievement", automaticId, { title: "自动成就", scope: "annual", autoSource: "focus_hours", sourceFocusId: focusId }),
    record("achievement", manualId, { title: "手动成就", scope: "lifetime" }),
    record("habit", habitId, { name: "习惯", kind: "binary", status: "active" }),
    record("achievement", habitAwardId, { title: "习惯成就", scope: "annual", autoSource: "habit_days", sourceHabitId: habitId }),
    record("domain", domainId, { name: "领域" }),
    record("achievement", followUpId, { title: "后续成就", scope: "lifetime", prevIds: [automaticId] }),
  ];
  const input = backupOf(...rows.toReversed());
  assert.deepEqual(await importWorkspaceBackup(input, "merge"),
    { imported: rows.length, updated: 0, skipped: 0, mode: "remote" });
  const first = queuedWrites();
  const position = new Map(first.filter(({ action }) => action === "put").map(({ entityId, sequence }) => [entityId, sequence]));
  for (const [parent, dependent] of [
    [focusId, taskId], [focusId, progressId], [focusId, sessionId], [focusId, automaticId],
    [habitId, focusId], [habitId, habitAwardId], [habitAwardId, focusId], [manualId, focusId], [domainId, focusId],
    [automaticId, followUpId],
  ]) assert.ok(position.get(parent)! < position.get(dependent)!, `${parent} precedes ${dependent}`);
  assert.deepEqual(first.at(-1)?.data, { achievementIds: [automaticId, manualId, habitAwardId, followUpId] });
  assert.deepEqual([first.at(-1)?.action, first.at(-1)?.entityId], ["patch", focusId]);

  const sync = new SyncService(new MemoryStore(), composeRules());
  for (const operation of first) {
    const receipt = await sync.execute("fixture-owner", "fixture-device", operation);
    assert.equal(receipt.outcome, "accepted");
    stores.confirmed.set(receipt.entity.id, receipt.entity);
  }
  assert.deepEqual((stores.confirmed.get(focusId) as AnyEntity).data.achievementIds,
    [automaticId, manualId, habitAwardId, followUpId]);
  stores.pending.clear();
  const tombstones = rows.map((row) => ({ ...row, data: {}, deleted: true }));
  assert.deepEqual(await approvedMerge(backupOf(...tombstones)),
    { imported: 0, updated: rows.length, skipped: 0, mode: "remote" });
  for (const operation of queuedWrites()) {
    const receipt = await sync.execute("fixture-owner", "fixture-device", operation);
    assert.equal(receipt.outcome, "accepted");
    assert.equal(receipt.entity.deleted, true);
  }
});

test("Web task details attach, preserve and clear focus links in local mode", async (t) => {
  local(t);
  const focusId = "00000000-0000-4000-8000-000000000001";
  const row = () => stores.confirmed.get("focus-task") as AnyEntity;
  await enqueueTask("create", "focus-task", "原名", { kind: "day", date: "2026-02-02" }, { focusId });
  assert.equal(toTask(row()).focusId, focusId);
  await enqueueTask("edit", "focus-task", "新名");
  assert.equal(toTask(row()).focusId, focusId);
  assert.deepEqual(toTask(row()).schedule, { kind: "day", date: "2026-02-02" });
  for (const clear of ["", null] as const) {
    await enqueueTask("edit", "focus-task", undefined, undefined, { focusId });
    await enqueueTask("edit", "focus-task", undefined, undefined, { focusId: clear });
    assert.equal(toTask(row()).focusId, undefined);
    assert.ok(!Object.hasOwn(row().data, "focusId"));
    assert.equal(toTask(row()).title, "新名");
  }
});

test("remote import queues deletes after puts and uses current links to delete children first", async (t) => {
  remote(t);
  const parent = record("storageBox", "box-a", { name: "父箱", zone: "家" });
  const child = record("storageBox", "box-b", { name: "子箱", zone: "家", parentId: parent.id });
  const item = record("storageItem", "box-c", { name: "物品", status: "in_box", boxId: child.id });
  for (const entity of [parent, child, item]) stores.confirmed.set(entity.id, entity);
  const tombstones = [parent, child, item].map((entity) => ({ ...entity, deleted: true, data: {} }));
  assert.deepEqual(await approvedMerge(backupOf(...tombstones, task("new-task"))),
    { imported: 1, updated: 3, skipped: 0, mode: "remote" });
  assert.deepEqual(queuedWrites().map(({ entityId, action }) => [entityId, action]), [
    ["new-task", "put"], [item.id, "delete"], [child.id, "delete"], [parent.id, "delete"],
  ]);
  await synchronize();
});

test("remote import breaks a cyclic ordering constraint deterministically and preserves all payloads", async (t) => {
  remote(t);
  const parent = record("category", "cycle-b", { name: "父科目", defaultChildId: "cycle-a" });
  const child = record("category", "cycle-a", { name: "子科目", parentId: parent.id });
  const expense = record("expense", "cycle-c", {
    title: "花销", mode: "immediate", amountMinor: "100", day: "2026-01-01", categoryId: parent.id, subcategoryId: child.id,
  });
  for (const input of [[expense, child, parent], [parent, child, expense]]) {
    stores.pending.clear();
    assert.deepEqual(await importWorkspaceBackup(backupOf(...input), "merge"),
      { imported: 3, updated: 0, skipped: 0, mode: "remote" });
    assert.deepEqual(queuedWrites().map(({ entityId, data }) => [entityId, data]),
      [[parent.id, { name: "父科目" }], [child.id, child.data], [expense.id, expense.data],
       [parent.id, { defaultChildId: child.id }]]);
    await synchronize();
  }
});

test("local single and batch writes publish confirmed records only after commit", async (t) => {
  local(t);
  await importWorkspaceBackup(backupOf(), "replace");
  await ensure("task");
  const snapshots: AnyEntity[][] = [];
  t.after(subscribe(["task"], () => { snapshots.push(snapshot("task")); }));
  const first = task("first");
  const second = task("second");

  assert.equal(await enqueue(first.type, first.id, "put", first.data), first.id);
  await enqueue("task", first.id, "patch", { title: "编辑", note: "暂存" }, first.data);
  await assert.rejects(enqueue("task", first.id, "patch", { title: "冲突" }, first.data), /相同字段/);
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots.at(-1)?.[0].version, 2);

  const firstWrite = { type: first.type, id: first.id, action: "patch" as const, data: { note: null }, baseVersion: 2 };
  const secondWrite = { type: second.type, id: second.id, action: "put" as const, data: second.data };
  await assert.rejects(enqueueTogether([firstWrite]), /记录数超限/);
  await assert.rejects(enqueueTogether([firstWrite, { ...secondWrite, id: "FIRST" }]), /重复记录/);
  await assert.rejects(enqueueTogether([secondWrite, { ...firstWrite, baseVersion: 1 }]), /记录已更新/);
  await assert.rejects(enqueueTogether([secondWrite, { ...firstWrite, editBase: first.data }]), /记录已经变更/);
  assert.equal(stores.confirmed.has(second.id), false);
  assert.equal(snapshots.length, 2);

  await enqueueTogether([firstWrite, secondWrite]);
  assert.deepEqual(snapshots.at(-1)?.map(({ id, version }) => [id, version]), [["first", 3], ["second", 1]]);
  assert.equal((stores.confirmed.get(first.id) as AnyEntity).data.note, undefined);
  await enqueue("task", first.id, "delete");
  assert.equal((stores.confirmed.get(first.id) as AnyEntity).deleted, true);
  await assert.rejects(enqueue("task", first.id, "patch", { title: "已删除" }), /已被移除/);
  assert.deepEqual(snapshots.at(-1)?.map(({ id }) => id), ["second"]);
  assert.equal(stores.pending.size, 0);
  assert.equal(stores.meta.has("sequence"), false);
  assert.deepEqual(pendingSnapshot(), []);
});

test("local sync and quotes do not start any network or polling", async (t) => {
  local(t);
  t.mock.method(globalThis, "fetch", () => assert.fail("local mode requested the network"));
  t.mock.method(globalThis, "setInterval", () => assert.fail("local mode started polling"));
  t.mock.method(navigator.locks, "request", () => assert.fail("local mode started server sync"));
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true, value: class { constructor() { assert.fail("local mode started SSE"); } },
  });
  t.after(() => { Reflect.deleteProperty(globalThis, "EventSource"); });
  startSync();
  assert.deepEqual(statusSnapshot(), { state: "local", message: "仅本机" });
  await synchronize();
  assert.deepEqual(statusSnapshot(), { state: "local", message: "仅本机" });
  assert.match(await pairDevice("synthetic-code") ?? "", /无需配对/);
  assert.deepEqual(await fetchQuotes(["asset-a", "asset-b", "asset-a"]), { quotes: {}, missing: ["asset-a", "asset-b"] });
  await assert.rejects(searchQuotes("A", "crypto"), /仅本机模式暂不支持在线搜索行情/);
});

test("remote Schedule import replays focus, series and overrides in dependency order", async (t) => {
  remote(t);
  const fixtureId = (suffix: number) => "00000000-0000-4000-8000-" + String(suffix).padStart(12, "0");
  const [movedId, removedId, rootId, replacementId, otherId, newRootId, focusId] = Array.from({ length: 7 }, (_, i) => fixtureId(i));
  const base = { title: "Schedule", startDay: "2026-01-01", allDay: true, focusId };
  const focus = record("focus", focusId, { title: "Focus", kind: "short", status: "active" });
  const root = record("calendarEvent", rootId, { ...base, repeat: "daily" });
  const moved = record("calendarEvent", movedId, { ...base, seriesId: rootId, occurrenceDay: "2026-01-04" });
  const removed = record("calendarEvent", removedId, { ...base, seriesId: rootId, occurrenceDay: "2026-01-03" });
  const other = record("calendarEvent", otherId, { ...base, seriesId: rootId, occurrenceDay: "2026-01-02" });
  const sync = new SyncService(new MemoryStore(), composeRules());
  async function replay(rows: AnyEntity[]) {
    await approvedMerge(backupOf(...rows));
    const queue = queuedWrites();
    for (const operation of queue) {
      const receipt = await sync.execute("fixture-owner", "fixture-device", operation);
      assert.equal(receipt.outcome, "accepted");
      stores.confirmed.set(receipt.entity.id, receipt.entity);
    }
    stores.pending.clear();
    return queue.map(({ entityId, action }) => [entityId, action]);
  }

  assert.deepEqual(await replay([moved, removed, other, root, focus]), [
    [focusId, "put"], [rootId, "put"], [movedId, "put"], [removedId, "put"], [otherId, "put"],
  ]);
  const tombstone = (row: AnyEntity): AnyEntity => ({ ...row, data: {}, deleted: true });
  const newRoot = record("calendarEvent", newRootId, { ...base, startDay: "2026-01-04", repeat: "daily" });
  const replacement = record("calendarEvent", replacementId, { ...other.data, title: "Different override" });
  const edits = [
    { ...moved, data: { ...moved.data, seriesId: newRootId } },
    tombstone(removed), { ...root, data: { ...root.data, repeatUntil: "2026-01-02" } },
    newRoot, replacement, tombstone(other),
  ];
  const order = await replay(edits);
  assert.ok(order.findIndex(([id]) => id === newRootId) < order.findIndex(([id]) => id === movedId));
  assert.ok(order.findIndex(([id]) => id === movedId) < order.findIndex(([id]) => id === rootId));
  assert.ok(order.findIndex(([id]) => id === removedId) < order.findIndex(([id]) => id === rootId));
  assert.ok(order.findIndex(([id]) => id === otherId) < order.findIndex(([id]) => id === replacementId));

  const deletes = await replay([focus, root, newRoot, replacement, moved].map(tombstone));
  const position = new Map(deletes.map(([id], index) => [id, index]));
  assert.ok(position.get(replacementId)! < position.get(rootId)!);
  assert.ok(position.get(movedId)! < position.get(newRootId)!);
  assert.ok(position.get(rootId)! < position.get(focusId)!);
  assert.ok(position.get(newRootId)! < position.get(focusId)!);
  await synchronize();
});

test("Web task duration can be set and cleared independently using patches", async (t) => {
  remote(t);
  const before = task("duration-task");
  stores.confirmed.set(before.id, before);
  await enqueueTask("edit", before.id, undefined, undefined, { scheduleDuration: 90 });
  await enqueueTask("edit", before.id, undefined, undefined, { scheduleDuration: null });
  assert.deepEqual(queuedWrites().map(({ action, data }) => ({ action, data })), [
    { action: "patch", data: { scheduleDuration: 90 } },
    { action: "patch", data: { scheduleDuration: null } },
  ]);
  assert.equal(toTask({ ...before, data: { ...before.data, scheduleDuration: 90 } }).scheduleDuration, 90);
  await synchronize();
});

test("Web local purge removes only confirmed tombstones, honors references and notifies subscribers", async (t) => {
  local(t);
  t.mock.method(globalThis, "fetch", () => assert.fail("local purge must not use the network"));
  const parent = { ...record("storageBox", "box-parent", { name: "Parent" }), deleted: true };
  const child = record("storageBox", "box-child", { name: "Child", parentId: parent.id });
  const trash = { ...task("trash"), deleted: true };
  for (const row of [parent, child, trash]) stores.confirmed.set(row.id, row);
  const pending: Pending = {
    ...trashTarget(trash), operationId: "redundant", action: "delete",
    baseVersion: 1, occurredAt: later, sequence: 1, state: "queued",
  };
  stores.pending.set(pending.operationId, pending);
  let events = 0;
  t.after(subscribe(["entities"], () => { events++; }));

  const result = await purgeTrash([parent, child, trash].map(trashTarget));
  assert.deepEqual(result.purgedItems, [trashTarget(trash)]);
  assert.deepEqual(result.skipped, [
    { ...trashTarget(child), reason: "NOT_DELETED" },
    { ...trashTarget(parent), reason: "REFERENCED_BY_LIVE_RECORD" },
  ]);
  assert.ok(!stores.pending.has(pending.operationId));
  assert.deepEqual(await readAll(), [parent, child]);
  assert.equal(events, 1);
  stores.confirmed.set(child.id, { ...child, deleted: true });
  assert.deepEqual((await purgeTrash()).purgedItems, [child, parent].map(trashTarget));
  assert.deepEqual(await readAll(), []);
  assert.equal(events, 2);
});

test("Web synced purge adopts the rotated snapshot and preserves unrelated and same-record drafts", async (t) => {
  local(t);
  setLocalModeOverrideForTest(false);
  const originalOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  t.after(() => {
    if (originalOnLine) Object.defineProperty(navigator, "onLine", originalOnLine);
    else Reflect.deleteProperty(navigator, "onLine");
  });
  const sync = new SyncService(new MemoryStore(), composeRules());
  const c = client(sync, "web-purge");
  const token = "web-fixture";
  const app = buildApp(sync, developmentAuth(token, c.owner));
  t.after(() => app.close());
  const gone = await c.remove(await c.create("department", { name: "Gone" }));
  const edited = await c.remove(await c.create("department", { name: "Old name", features: ["notes"] }));
  const kept = await c.create("department", { name: "Kept" });
  const old = await sync.state(c.owner);
  stores.meta.set("scope", JSON.stringify({ datasetId: old.datasetId, generation: old.generation }));
  stores.meta.set("cursor", old.watermark);
  stores.meta.set("device", "web-device");
  for (const row of [gone, edited, kept]) stores.confirmed.set(row.id, row);
  for (const [index, row] of [gone, edited, kept].entries()) {
    const op: Pending = {
      ...trashTarget(row), operationId: crypto.randomUUID(), action: index === 0 ? "delete" : "patch",
      data: index === 0 ? undefined : { name: "Draft" }, baseVersion: row.version,
      occurredAt: later, sequence: index + 1, state: "queued",
    };
    stores.pending.set(op.operationId, op);
  }
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    seen.push(path.split("?")[0]);
    if (path === "/v1/trash/purge") {
      assert.equal(new Headers(init.headers).get("x-device-id"), "web-device");
      assert.equal(new Headers(init.headers).get("x-council-request"), "1");
      assert.deepEqual(JSON.parse(String(init.body)), { items: [gone, edited].map(trashTarget) });
    }
    if (path === "/v1/sync-state") assert.equal(stores.confirmed.has(gone.id), false);
    const headers = new Headers(init.headers);
    headers.set("authorization", "Bearer " + token);
    const answer = await app.inject({
      method: init.method as "GET" | "POST",
      url: path, headers: Object.fromEntries(headers), payload: init.body as string | undefined,
    });
    return new Response(answer.body, { status: answer.statusCode });
  });
  let events = 0;
  t.after(subscribe(["entities"], () => { events++; }));
  const result = await purgeTrash([gone, edited].map(trashTarget));
  assert.equal(result.purged, 2);
  assert.equal(JSON.parse(String(stores.meta.get("scope"))).generation, result.state?.generation);
  assert.deepEqual(await readAll(), [kept]);
  assert.deepEqual(queuedWrites().map(({ entityId, state, recoveryDraft }) => [entityId, state, recoveryDraft?.data]), [
    [edited.id, "error", { name: "Draft", features: ["notes"] }],
    [kept.id, "error", { name: "Draft" }],
  ]);
  assert.ok(seen.includes("/v1/snapshots") && seen.includes("/v1/changes"));
  assert.ok(events >= 1);
});

test("an older remote backup never deletes or overwrites without an unchanged reviewed target", async t => {
  remote(t);
  const old = task("old"), gone = task("gone");
  for (const row of [old, gone]) stores.confirmed.set(row.id, { ...task(row.id, 5, later), data: { ...row.data, title: "新版" } });
  const backup = backupOf(old, { ...gone, deleted: true }, record("walletEntry", "auto",
    { walletId: "w", assetId: "a", quantity: "0", mode: "delta", at: earlier, costSourceId: "okx:earn:demo:USDT:1" }));
  const review = await reviewImport(backup);
  assert.equal(review.protectedRows, 1);
  assert.equal(review.changes.length, 2);
  assert.equal((await importWorkspaceBackup(backup, "merge")).skipped, 3);
  assert.deepEqual(queuedWrites(), []);
  review.approved.add(old.id);
  stores.confirmed.set(old.id, task(old.id, 6, later));
  await assert.rejects(importWorkspaceBackup(backup, "merge", review), /已变化/);
  assert.deepEqual(queuedWrites(), []);
});

test("empty server accepts restored default categories, nested folders and completed prerequisites", async t => {
  remote(t);
  const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const rows = [
    record("category", id(1), {name:"父", defaultChildId:id(2)}),
    record("category", id(2), {name:"子", parentId:id(1)}),
    record("taskList", id(9), {name:"根"}),
    record("taskList", id(8), {name:"子",parentId:id(9)}),
    record("task", id(3), {...task("").data, listId:id(8), status:"completed", completedAt:earlier}),
    record("task", id(4), {...task("").data, prerequisiteIds:[id(3)], status:"completed", completedAt:later}),
    record("task", id(5), {...task("").data, prerequisiteIds:[id(4)]}),
  ];
  const sync = new SyncService(new MemoryStore(),composeRules());
  await importWorkspaceBackup(backupOf(...rows), "merge");
  for (const op of queuedWrites()) assert.equal((await sync.execute("fixture","test",op)).outcome, "accepted");
  const restored = (await sync.readLive("fixture",["task","taskList","category"])).rows;
  for (const item of rows) {
    const saved = restored.find(r => r.id === item.id)!;
    for (const key of Object.keys(item.data)) assert.deepEqual(saved.data[key], item.data[key]);
  }
});

test("guarded parents cannot disappear under notes, expenses or balances", async () => {
  const c = client(new SyncService(new MemoryStore(),composeRules()),"test");
  const domain = await c.create("domain",{name:"部门"});
  const note = await c.create("document",{title:"标题",kind:"note",domainId:domain.id});
  const cat = await c.create("category",{name:"分类"});
  const expense = await c.create("expense",{title:"消费",amountMinor:"100",mode:"immediate",day:"2026-01-01",categoryId:cat.id});
  const wallet = await c.create("wallet",{name:"W",category:"crypto",currency:"CNY"});
  const asset = await c.create("asset",{name:"A",kind:"crypto"});
  const row = await c.create("walletEntry",{walletId:wallet.id,assetId:asset.id,quantity:"1",at:earlier,mode:"set"});
  const parents = [domain,cat,wallet,asset];
  for (const parent of parents) await assert.rejects(c.remove(parent),/REFERENCED_BY_LIVE_RECORD/);
  for (const child of [note,expense,row]) await c.remove(child);
  for (const parent of parents) await c.remove(parent);
});

test("restore distinguishes queued records from confirmed ones and cannot bind a connector", async t => {
  remote(t);
  const wallet = record("wallet", "w", { category: "crypto", currency: "CNY", name: "测试",
    syncAccount: "okx:demo", syncObservedAt: earlier, syncUnverified: ["BTC"] });
  const backup = backupOf(wallet, task("a"));
  const result = await importWorkspaceBackup(backup, "merge", await reviewImport(backup), () => {});
  assert.deepEqual(result.outcome, { confirmed: 0, failed: 0, waiting: 2 });
  const entries = queuedWrites();
  const w = entries.find(entry => entry.entityId === "w")!;
  assert.deepEqual(w.data, { category: "crypto", currency: "CNY", name: "测试" });
  stores.pending.delete(w.operationId);
  stores.confirmed.set("w", wallet);
  const a = entries.find(entry => entry.entityId === "a")!;
  stores.pending.set(a.operationId, { ...a, state: "conflict" });
  assert.deepEqual(await importOutcome(entries), { confirmed: 1, failed: 1, waiting: 0 });
});

test("local backup rejects a missing or unbalanced transfer peer atomically", async (t) => {
  local(t);
  const line = { at: earlier, assetId: "asset", quantity: "-3", walletId: "a", mode: "delta", transferPeerId: "y" };
  const x = record("walletEntry", "x", line);
  const y = record("walletEntry", "y", { ...line, walletId: "b", transferPeerId: "x", quantity: "3" });
  await importWorkspaceBackup(backupOf(task("keep")), "replace");
  await assert.rejects(importWorkspaceBackup(backupOf(x), "replace"), /划转/);
  await assert.rejects(importWorkspaceBackup(backupOf(x, { ...y, data: { ...y.data, quantity: "4" } }), "replace"), /划转/);
  assert.ok(stores.confirmed.has("keep"));
  assert.equal((await importWorkspaceBackup(backupOf(x, y), "replace")).imported, 2);
});

test("restoring a linked transfer replays after both wallets and before subsequent resets", async t => {
  remote(t);
  const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const sale = { walletId: id(6), assetId: id(5), at: earlier, quantity: "-3", mode: "delta", transferPeerId: id(4) };
  const rows = [
    record("walletEntry", id(1), { walletId: id(6), assetId: id(5), mode: "set", at: later, quantity: "7" }),
    record("walletEntry", id(2), sale),
    record("walletEntry", id(4), { ...sale, walletId: id(7), quantity: "3", transferPeerId: id(2) }),
    record("asset", id(5), { name: "ABC", kind: "stock" }),
    record("wallet", id(6), { name: "A", category: "stock", currency: "CNY" }),
    record("wallet", id(7), { name: "B", category: "stock", currency: "CNY" }),
    record("walletEntry", id(8), { walletId: id(6), assetId: id(5), mode: "set", at: "2025-12-31T00:00:00.000Z", quantity: "10" }),
  ];
  const sync = new SyncService(new MemoryStore(), composeRules());
  await importWorkspaceBackup(backupOf(...rows), "merge");
  const writes = queuedWrites();
  const pair = writes.filter(w => w.batchId);
  assert.equal(pair.length, 2);
  assert.equal(pair[0].batchId, pair[1].batchId);
  for (const op of writes) {
    if (!op.batchId) assert.equal((await sync.execute("fixture", "test", op)).outcome, "accepted");
    else if (op === pair[0]) assert.equal((await sync.executeBatch("fixture", "test",
      { operationId: op.batchId, commands: pair })).outcome, "accepted");
  }
  assert.equal((await sync.readLive("fixture", ["walletEntry"])).rows.length, 4);
});

test("local backup restores both sides of a settled trade or neither", async t => {
  local(t);
  const asset = record("asset","a",{name:"BTC",kind:"crypto",symbol:"BTC"});
  const cash = record("asset","b",{name:"USDT",kind:"crypto",symbol:"USDT"});
  const base = {at:earlier,walletId:"w",mode:"delta"};
  const buy = record("walletEntry","x",{...base,assetId:"a",transferPeerId:"y",costKind:"buy",quantity:"1",costAmount:"600"});
  const payment = record("walletEntry","y",{...base,assetId:"b",transferPeerId:"x",quantity:"-600"});
  assert.equal((await importWorkspaceBackup(backupOf(asset,cash,buy,payment),"replace")).imported,4);
  await assert.rejects(importWorkspaceBackup(backupOf(asset,cash,buy,{...payment,data:{...payment.data,quantity:"600"}}),"replace"),/结算/);
});

test("Sprint backup restores closed children before sealing history and opening the next period", async t => {
  remote(t);
  const id = (n:number) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
  const period = {name:"一期",goal:"学习",startDay:"2026-03-01",endDay:"2026-03-21"};
  const rows = [
    record("sprint",id(1),{...period,status:"active",name:"下一期"}),
    record("sprintEntry",id(2),{lineId:id(3),amount:2,day:"2026-03-02"}),
    record("sprintLine",id(3),{sprintId:id(4),kind:"quantity",title:"读",daily:1,total:21,weight:1}),
    record("sprint",id(4),{...period,status:"archived",closedDay:"2026-03-03"}),
  ];
  const sync = new SyncService(new MemoryStore(),composeRules(),()=>new Date("2026-04-01T00:00:00Z"));
  await importWorkspaceBackup(backupOf(...rows),"merge");
  for (const op of queuedWrites()) assert.equal((await sync.execute("fixture","test",op)).outcome,"accepted");
  const restored = (await sync.readLive("fixture",["sprint","sprintLine","sprintEntry"])).rows;
  assert.equal(restored.length,4);
  assert.equal(restored.find(r=>r.id===id(4))?.data.closedDay,"2026-03-03");
  assert.equal(restored.find(r=>r.id===id(4))?.data.status,"archived");
});

const sprintKey = (n: number) => "12340000-0000-4000-8000-" + String(n).padStart(12, "0");
function sprintHistory(size: number) {
  const root = record("sprint", sprintKey(1), {
    name: "上期",
    goal: "阅读",
    startDay: "2024-02-01",
    endDay: "2024-03-13",
    status: "archived",
    closedDay: "2024-03-13",
  });
  const line = record("sprintLine", sprintKey(2), {
    sprintId: root.id,
    kind: "quantity",
    title: "阅读",
    unit: "页",
    weight: 1,
    total: 42,
    daily: 1,
  });
  const entries = Array.from({ length: size }, (_, i) =>
    record("sprintEntry", sprintKey(i + 3), {
      lineId: line.id,
      day: new Date(Date.UTC(2024, 1, 1 + i)).toISOString().slice(0, 10),
      recordedUnit: "页",
      amount: 1,
    }),
  );
  return { root, line, entries };
}

test("Sprint restore validates the final graph before replacing local records or enqueuing any remote change", async (t) => {
  local(t);
  const original = task("keep");
  stores.confirmed.set(original.id, original);
  const { root, line, entries } = sprintHistory(1);
  const bad = [
    [[{ ...root, data: { ...root.data, endDay: "2024-02-19" } }], /INVALID_SPRINT_DURATION/],
    [[root, line, ...entries, { ...entries[0], id: sprintKey(66) }], /DUPLICATE_SPRINT_ENTRY/],
    [
      [root, line, ...entries, { ...entries[0], data: { ...entries[0].data, amount: 7 } }],
      /同一条 Sprint 记录/,
    ],
    [
      [root, line, { ...entries[0], data: { ...entries[0].data, recordedUnit: "小时" } }],
      /SPRINT_UNIT_CHANGED/,
    ],
    [[root, ...entries], /SPRINT_ORPHAN/],
    [
      [root, line, { ...entries[0], data: { ...entries[0].data, amount: -1 } }],
      /INVALID_SPRINT_AMOUNT|不完整/,
    ],
  ] as const;
  for (const [items, error] of bad) {
    setLocalModeOverrideForTest(true);
    await assert.rejects(async () => importWorkspaceBackup(backupOf(...items), "replace"), error);
    setLocalModeOverrideForTest(false);
    await assert.rejects(async () => importWorkspaceBackup(backupOf(...items), "merge"), error);
    assert.deepEqual([...stores.confirmed.values()], [original]);
    assert.equal(stores.pending.size, 0);
  }
});

test("a 42-day restore survives interrupted replay and waits for a failed child without blocking unrelated records", async (t) => {
  remote(t);
  const { claimWrite } = await import("../../apps/web/src/data/command-batch.ts");
  const { sprintBasis, projectSprints } = await import("../../modules/sprint/index.ts");
  const { root, line, entries } = sprintHistory(42);
  const original = [line, ...entries].map((r, i) => ({ ...r, version: 5 + i }));
  root.data.closeBasis = sprintBasis(original);
  await importWorkspaceBackup(backupOf(...original.reverse(), root), "merge");
  const ops = queuedWrites();
  assert.equal(ops.length, 45);
  const close = ops.at(-1)!;
  const child = ops.at(-2)!;
  assert.notEqual(close.data?.closeBasis, root.data.closeBasis);
  const sync = new SyncService(new MemoryStore(), composeRules(), () => new Date("2026-04-01T00:00:00Z"));
  const read = async () =>
    projectSprints(
      (await sync.readLive("fixture", ["sprint", "sprintLine", "sprintEntry"])).rows,
      "2026-03-01",
    );
  for (const op of ops.slice(0, -2)) {
    assert.equal((await sync.execute("fixture", "web", op)).outcome, "accepted");
    stores.pending.delete(op.operationId);
  }
  const replay = ops[18];
  assert.equal((await sync.execute("fixture", "web", replay)).outcome, "accepted");
  await assert.rejects(sync.execute("fixture", "web", close), /SPRINT_REVIEW_REQUIRED/);
  assert.equal((await read()).active.length, 1);
  stores.pending.set(child.operationId, { ...child, state: "error" });
  const other: Pending = {
    ...child,
    operationId: "other",
    entityType: "task",
    entityId: "task",
    sequence: 999,
  };
  stores.pending.set("other", other);
  const claim = () => claimWrite(dbFixture.transaction("pending", "readwrite").store as never);
  assert.deepEqual(
    (await claim()).group.map((o) => o.operationId),
    ["other"],
  );
  stores.pending.delete("other");
  assert.deepEqual((await claim()).group, []);
  assert.equal((await sync.execute("fixture", "web", child)).outcome, "accepted");
  stores.pending.delete(child.operationId);
  assert.equal((await claim()).group[0].operationId, close.operationId);
  assert.equal((await sync.execute("fixture", "web", close)).outcome, "accepted");
  const result = await read();
  assert.equal(result.history[0].pct, 100);
  assert.equal(result.history[0].sides[0].done, 42);
  assert.equal(result.issues.length, 0);
});

test("resolving a competing version cannot let a stale offline rollover pass, even when the version numbers coincide", async (t) => {
  remote(t);
  const { settle } = await import("../../apps/web/src/data/sync.ts");
  const { queueSprintWrite, queueBatch, claimWrite } =
    await import("../../apps/web/src/data/command-batch.ts");
  const { sprintBasis } = await import("../../modules/sprint/index.ts");
  const {
    root,
    line,
    entries: [entry],
  } = sprintHistory(1);
  root.data.status = "active";
  delete root.data.closedDay;
  for (const item of [root, line, entry]) stores.confirmed.set(item.id, item);
  await queueSprintWrite({ type: "sprintEntry", id: entry.id, action: "patch", data: { amount: 3 } });
  const finish = {
    type: "sprint",
    id: root.id,
    action: "patch",
    baseVersion: 1,
    data: {
      status: "completed",
      closedDay: "2024-02-04",
      result: "复盘草稿",
      closeBasis: sprintBasis([line, { ...entry, version: 2 }]),
    },
  } as const;
  const open = {
    type: "sprint",
    id: sprintKey(66),
    action: "put",
    data: { ...root.data, name: "下一期" },
  } as const;
  await queueBatch([finish, open]);
  const edit = queuedWrites()[0];
  const winner = { ...entry, data: { ...entry.data, amount: 4 }, version: 2 };
  stores.pending.set(edit.operationId, { ...edit, server: winner, state: "conflict" });
  const claim = () => claimWrite(dbFixture.transaction("pending", "readwrite").store as never);
  assert.deepEqual((await claim()).group, []);
  await settle(entry.id, false);
  assert.equal((stores.confirmed.get(entry.id) as AnyEntity).data.amount, 4);
  assert.deepEqual(
    queuedWrites().map((op) => op.state),
    ["error", "error"],
  );
  assert.equal(queuedWrites()[0].data?.result, "复盘草稿");
  assert.deepEqual((await claim()).group, []);
  await assert.rejects(settle(root.id, true), /核对/);
  await assert.rejects(settle(open.id, true), /核对/);
  assert.equal(queuedWrites().length, 2);
  await settle(root.id, false);
  assert.equal(stores.pending.size, 0);
  assert.equal(stores.confirmed.has(open.id), false);
  await queueBatch([finish, open]);
  assert.equal((await claim()).group.length, 2);
});

test("two years round trip through local export, merge, interrupted replay and the service with dates, units and totals intact", async (t) => {
  local(t);
  const { sprintBasis, projectSprint, projectSprints, shiftDay, sprintTypes } =
    await import("../../modules/sprint/index.ts");
  const domain = record("domain", sprintKey(9999), { name: "学习", focused: true, order: 0 });
  const backupRows = [domain];
  for (let n = 0; n < 27; n++) {
    const id = (offset: number) => sprintKey(100 * n + offset);
    const day = (offset: number) => shiftDay("2023-01-01", 28 * n + offset);
    const children = [
      record("sprintLine", id(1), { sprintId: id(0), kind: "main", weight: 60, title: "主线", total: 1 }),
      record("sprintStage", id(2), { lineId: id(1), title: "第一阶段" }),
      record("sprintNode", id(3), {
        stageId: id(2),
        title: "测试",
        planDay: 0,
        completedDay: 1,
        ...(n >= 3 ? { completedOn: day(1) } : {}),
      }),
      record("sprintLine", id(4), {
        sprintId: id(0),
        kind: "quantity",
        weight: 40,
        title: "阅读",
        unit: "页",
        total: 56,
        daily: 2,
        domainId: domain.id,
      }),
      ...Array.from({ length: 28 }, (_, i) =>
        record("sprintEntry", id(5 + i), {
          lineId: id(4),
          amount: 1.125,
          day: day(i),
          ...(n >= 3 ? { recordedUnit: "页" } : {}),
        }),
      ),
    ].map((r, i) => ({ ...r, version: 1 + (i % 3) }));
    const root = record("sprint", id(0), {
      name: "第" + (n + 1) + "期",
      goal: "读一章",
      domains: [domain.id],
      startDay: day(0),
      endDay: day(27),
      status: n === 26 ? "active" : "archived",
      ...(n === 26 || n === 0 ? {} : { closedDay: day(27) }),
      ...(n < 3 || n === 26 ? {} : { closeBasis: sprintBasis(children) }),
    });
    backupRows.push(root, ...children);
  }
  const asOf = "2025-03-01";
  const verify = (rows: AnyEntity[]) => {
    const list = projectSprints(rows, asOf);
    assert.deepEqual(list.issues, []);
    assert.equal(list.history.length, 26);
    assert.equal(list.active.length, 1);
    assert.equal(list.history.at(-1)?.closedDay, undefined);
    for (const plan of [...list.history, list.active[0].sprint]) {
      const view = projectSprint(rows, plan.id, asOf)!;
      const side = view.lines[1];
      assert.equal(side.stats.done, 31.5);
      assert.equal(side.entries.length, 28);
      assert.equal(side.unit, "页");
      assert.equal(view.days[1].completed, 1);
      assert.equal(view.days[0].completed, 0);
      assert.ok(Math.abs(view.overall.pct - 0.825) < 1e-12);
      if ("pct" in plan) assert.equal(plan.pct, Math.round(view.overall.pct * 100));
      for (const [i, item] of side.entries.entries()) {
        assert.equal(item.day, shiftDay(plan.startDay, i));
        assert.equal(item.amount, 1.125);
        assert.equal(item.recordedUnit ?? side.unit, "页");
      }
    }
  };
  await importWorkspaceBackup(backupOf(...backupRows.reverse()), "replace");
  if (!("IDBKeyRange" in globalThis)) {
    Object.defineProperty(globalThis, "IDBKeyRange", {
      configurable: true,
      value: { lowerBound: (lower: string) => ({ lower }) },
    });
    t.after(() => {
      Reflect.deleteProperty(globalThis, "IDBKeyRange");
    });
  }
  let json = "";
  await writeWorkspaceExport(async (chunk) => {
    json += chunk;
  });
  const backup = parseWorkspaceImport(json);
  assert.equal(backup.entities.length, 892);
  verify(backup.entities);
  remote(t);
  await importWorkspaceBackup(backup, "merge");
  const ops = queuedWrites();
  assert.equal(ops.length, 918);
  const service = new SyncService(new MemoryStore(), composeRules(), () => new Date("2025-03-01T00:00:00Z"));
  const { claimWrite } = await import("../../apps/web/src/data/command-batch.ts");
  const failed = ops.find((op) => op.entityType === "sprintEntry")!;
  for (const op of ops) {
    if (op === failed) {
      stores.pending.set(op.operationId, { ...op, state: "error" });
      const claimed = await claimWrite(dbFixture.transaction("pending", "readwrite").store as never);
      // The rest of this period may be sent. The next one must wait.
      assert.equal(claimed.group[0]?.entityType, "sprintEntry");
      const later = ops.filter((w) => w.sequence > op.sequence);
      const seal = later.find((w) => w.entityType === "sprint" && w.data?.closeBasis)!;
      for (const item of later.filter((w) => w.sequence < seal.sequence))
        stores.pending.delete(item.operationId);
      const blocked = await claimWrite(dbFixture.transaction("pending", "readwrite").store as never);
      assert.deepEqual(blocked.group, []);
      for (const item of later.filter((w) => w.sequence < seal.sequence))
        stores.pending.set(item.operationId, item);
    }
    const send = () => service.execute("restore-long", "browser", op);
    assert.equal((await send()).outcome, "accepted");
    if (op.sequence % 89 === 0) assert.equal((await send()).outcome, "accepted");
    stores.pending.delete(op.operationId);
  }
  const restored = (await service.readLive("restore-long", [...sprintTypes, "domain"])).rows;
  assert.equal(restored.length, backup.entities.length);
  verify(restored);
  assert.equal(restored.filter((r) => r.type === "sprintNode" && !!r.data.completedOn).length, 27);
  assert.equal(restored.filter((r) => r.type === "sprintEntry" && r.data.recordedUnit === "页").length, 756);
});

test("simultaneous new entries cannot blindly replace another window's same-day value", async (t) => {
  const { queueSprintWrite } = await import("../../apps/web/src/data/command-batch.ts");
  const {
    root,
    line,
    entries: [entry],
  } = sprintHistory(1);
  const { closedDay: _, ...active } = root.data;
  for (const localOnly of [true, false]) {
    local(t);
    setLocalModeOverrideForTest(localOnly);
    stores.confirmed.set(root.id, { ...root, data: { ...active, status: "active" } });
    stores.confirmed.set(line.id, line);
    const insert = (amount: number) =>
      queueSprintWrite({ type: "sprintEntry", id: entry.id, action: "put", data: { ...entry.data, amount } });
    await insert(5);
    await assert.rejects(insert(9), /DUPLICATE_SPRINT_ENTRY/);
    if (localOnly) assert.equal((stores.confirmed.get(entry.id) as AnyEntity).data.amount, 5);
    else
      assert.deepEqual(
        queuedWrites().map((w) => w.data?.amount),
        [5],
      );
  }
});
