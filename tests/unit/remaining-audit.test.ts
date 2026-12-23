import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { MemoryStore, SyncService } from "../../modules/kernel/server.ts";
import { composeRules } from "../../services/api/compose.ts";
import { client } from "../support.ts";
import { captureChildren, defaultCaptureChild } from "../../apps/web/src/features/finance-model.ts";

function setup() {
  const service = new SyncService(new MemoryStore(), composeRules(), () => new Date("2026-06-01T00:00:00Z"));
  return { service, c: client(service, "owner") };
}

async function transfer() {
  const { service, c } = setup();
  const wallet = (name: string) => c.create("wallet", { name, currency: "CNY", category: "stock" });
  const a = await wallet("A"), b = await wallet("B");
  const asset = await c.create("asset", { name: "模拟", symbol: "ABC", kind: "stock", currency: "CNY" });
  const at = "2026-01-02T00:00:00.000Z";
  const initial = { walletId: a.id, assetId: asset.id, mode: "set" as const, at: "2026-01-01T00:00:00.000Z", quantity: "10" };
  await c.create("walletEntry", initial);
  const x = randomUUID(), y = randomUUID();
  const out = { ...initial, mode: "delta", at, quantity: "-3", transferPeerId: y };
  const into = { ...out, walletId: b.id, quantity: "3", transferPeerId: x };
  const batch = (version: number, amount = "3", remove = false) =>
    service.executeBatch("owner", "device", { operationId: randomUUID(), commands: [
      c.command("walletEntry", x, version, remove ? undefined : out),
      c.command("walletEntry", y, version, remove ? undefined : { ...into, quantity: amount }),
    ] });
  return { c, service, asset, initial, x, y, batch, out };
}

test("transfer integrity covers write, undo, restore and permanent removal", async () => {
  const { c, service, asset, x, y, batch, out } = await transfer();
  await assert.rejects(c.send(c.command("walletEntry", x, 0, out)), /TRANSFER_PAIR_REQUIRED/);
  await assert.rejects(batch(0, "4"), /TRANSFER_PAIR_REQUIRED/);
  assert.equal((await batch(0)).outcome, "accepted");
  await assert.rejects(c.update(asset, { currency: "USD" }), /ASSET_HISTORY_LOCKED/);
  await assert.rejects(c.update(asset, { symbol: "OTHER" }), /ASSET_HISTORY_LOCKED/);
  await assert.rejects(c.send(c.command("walletEntry", y, 1)), /TRANSFER_PAIR_REQUIRED/);
  assert.equal((await batch(1, "3", true)).outcome, "accepted");
  const items = [x, y].map(entityId => ({ entityType: "walletEntry" as const, entityId }));
  assert.equal((await service.purgeTrash("owner", { items: items.slice(0, 1) })).purged, 0);
  assert.equal((await batch(2)).outcome, "accepted");
  assert.equal((await batch(3, "3", true)).outcome, "accepted");
  assert.equal((await service.purgeTrash("owner", { items })).purged, 2);
});

test("a later one-sided set prevents backdating and unbalanced undo", async () => {
  for (const before of [true, false]) {
    const { batch, initial, c } = await transfer();
    if (before) await batch(0);
    await c.create("walletEntry", { ...initial, at: "2026-02-01T00:00:00.000Z" });
    await assert.rejects(batch(before ? 1 : 0, "3", before), /TRANSFER_BEFORE_BALANCE/);
  }
});

test("prerequisites and checklist history survive accidental deletion", async () => {
  const { c } = setup();
  const data = { title: "准备", status: "pending", scheduleKind: "recent" } as const;
  const prerequisite = await c.create("task", data);
  const next = await c.create("task", { ...data, title: "提交", prerequisiteIds: [prerequisite.id] });
  await assert.rejects(c.remove(prerequisite), /TASK_HAS_DEPENDENTS/);
  await c.remove(next);
  await c.remove(prerequisite);
  const list = await c.create("checklist", { name: "出门", items: ["钥匙"] });
  await c.create("checklistRun", { checklistId: list.id, day: "2026-01-01", checked: ["钥匙"] });
  await assert.rejects(c.remove(list));
  assert.equal((await c.update(list, { archived: true })).data.archived, true);
});

test("personal capture defaults and optional meal types survive category ordering", async () => {
  const { c } = setup();
  const parent = await c.create("category", { name: "饮食" });
  const child = (name: string) => c.create("category", { name, parentId: parent.id });
  const rows = [await child("正餐"), await child("水果"), await child("早餐")];
  const edited = await c.update(parent, { defaultChildId: rows[1].id });
  assert.equal(defaultCaptureChild(rows, edited)?.id, rows[1].id);
  assert.equal(captureChildren(rows, edited).length, 2);
  assert.equal(captureChildren(rows, await c.update(edited, { showMealTypes: true })).length, 3);
});
