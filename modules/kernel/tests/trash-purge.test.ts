import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AnyEntity } from "../../../packages/contracts/entities.ts";
import { trashTarget } from "../../../packages/contracts/trash-order.ts";
import { client } from "../../../tests/support.ts";
import { MemoryStore, SyncService } from "../server.ts";

const owner = "trash-owner";
const stamp = "2026-12-01T00:00:00.000Z";

test("selective purge protects live and missing rows, invalidates snapshots and rejects stale writes", async () => {
  const store = new MemoryStore();
  const sync = new SyncService(store, {});
  const c = client(sync, owner);
  const live = await c.create("department", { name: "Live" });
  const trashed = await c.remove(await c.create("department", { name: "Trash" }));
  const old = await sync.state(owner);
  const { datasetId, generation } = old;
  const scope = { datasetId, generation };
  const snapshot = await sync.snapshot(owner, scope);
  const missing = { entityType: "department" as const, entityId: randomUUID() };

  const result = await sync.purgeTrash(owner, {
    items: [trashTarget(live), missing, trashTarget(trashed),
      { ...trashTarget(trashed), entityId: trashed.id.toUpperCase() }],
  });
  assert.equal(result.purged, 1);
  assert.deepEqual(result.purgedItems, [trashTarget(trashed)]);
  assert.deepEqual(result.skipped, [
    { ...trashTarget(live), reason: "NOT_DELETED" },
    { ...missing, reason: "NOT_FOUND" },
  ]);
  assert.ok(result.state);
  assert.equal(result.state.datasetId, datasetId);
  assert.equal(result.state.watermark, old.watermark);
  assert.equal(result.state.scopeRequired, true);
  assert.notEqual(result.state.generation, generation);
  await assert.rejects(sync.snapshotPage(owner, snapshot.snapshotId), /SNAPSHOT_EXPIRED/);
  await assert.rejects(sync.changes(owner, "0", 200, scope), /GENERATION_MISMATCH/);
  const stale = c.command("department", trashed.id, 0, { name: "Stale create" });
  await assert.rejects(c.send({ ...stale, scope }), /GENERATION_MISMATCH/);
  await assert.rejects(c.send(stale), /SYNC_UPGRADE_REQUIRED/);
  assert.equal(await store.transaction(owner, (tx) => tx.get("department", trashed.id)), null);
  assert.deepEqual((await sync.changes(owner, "0", 200, result.state)).changes.map(({ entity }) => entity), [live]);

  assert.deepEqual(await sync.purgeTrash(owner, { all: true }), { purged: 0, skipped: [], purgedItems: [] });
  const { restoreGeneration, ...current } = await sync.state(owner);
  assert.equal(restoreGeneration, old.restoreGeneration);
  assert.deepEqual(current, result.state);
});

test("purge follows reference order, protects unselected children and leaves cycles and their ancestors", async () => {
  const store = new MemoryStore();
  const sync = new SyncService(store, {});
  const c = client(sync, owner);
  const domain = await c.create("domain", { name: "Domain" });
  const activity = await c.create("activity", { name: "Activity", domainId: domain.id });
  await c.remove(domain); // No injected business delete rule, so legacy live refs can be tested.
  const target = trashTarget(domain);
  const blocked = await sync.purgeTrash(owner, { all: true });
  assert.deepEqual(blocked, {
    purged: 0, skipped: [{ ...target, reason: "REFERENCED_BY_LIVE_RECORD" }], purgedItems: [],
  });
  const child = await c.remove(activity);
  assert.deepEqual((await sync.purgeTrash(owner, { items: [target] })).skipped,
    [{ ...target, reason: "REFERENCED_BY_TRASHED_RECORD" }]);

  const cycleA = randomUUID(), cycleB = randomUUID(), ancestor = randomUUID();
  await store.transaction(owner, async (tx) => {
    const put = (id: string, data: AnyEntity["data"]) =>
      tx.save({ id, type: "category", data, deleted: true, version: 1, updatedAt: stamp });
    await put(cycleA, { name: "A", parentId: cycleB, defaultChildId: ancestor });
    await put(cycleB, { name: "B", parentId: cycleA });
    await put(ancestor, { name: "Ancestor" });
  });
  const result = await sync.purgeTrash(owner, { all: true });
  assert.deepEqual(result.purgedItems, [trashTarget(child), target]);
  assert.deepEqual(result.skipped.map(({ entityId, reason }) => [entityId, reason]),
    [cycleA, cycleB, ancestor].map((id) => [id, "REFERENCED_BY_TRASHED_RECORD"]));
});

test("a concurrent restore commits before purge and replaying a previously accepted batch stays read-only", async () => {
  const sync = new SyncService(new MemoryStore(), {});
  const c = client(sync, owner);
  const a = await c.remove(await c.create("department", { name: "A" }));
  const restore = c.send(c.command("department", a.id, a.version, { name: "Restored" }));
  const purge = sync.purgeTrash(owner, { items: [trashTarget(a)] });
  assert.equal((await restore).outcome, "accepted");
  assert.equal((await purge).skipped[0].reason, "NOT_DELETED");

  const b = await c.create("department", { name: "B" });
  const batch = {
    operationId: randomUUID(),
    commands: [
      { entityType: a.type, entityId: a.id, baseVersion: a.version + 1, action: "delete" as const, occurredAt: stamp },
      { entityType: b.type, entityId: b.id, baseVersion: b.version, action: "delete" as const, occurredAt: stamp },
    ],
  };
  assert.equal((await sync.executeBatch(owner, "device", batch)).outcome, "accepted");
  const result = await sync.purgeTrash(owner, { items: [trashTarget(a)] });
  assert.ok(result.state);
  assert.deepEqual(await sync.executeBatch(owner, "device", { ...batch, scope: result.state }),
    { outcome: "conflict", entityId: a.id, current: null });
  assert.equal((await sync.state(owner)).watermark, result.state.watermark);
});
