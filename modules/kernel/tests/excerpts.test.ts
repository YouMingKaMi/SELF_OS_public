import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { schema } from "../../../packages/contracts/schema.ts";
import { client } from "../../../tests/support.ts";
import { normalize } from "../domain/normalize.ts";
import { MemoryStore, SyncService } from "../server.ts";

test("excerpts require nonblank text and validate dates and field lengths", () => {
  const limits = { text: 10000, source: 200, author: 120, location: 120, thought: 10000 };
  const data = Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, "字".repeat(max)]));
  assert.deepEqual(normalize(schema.excerpt, data), data);
  for (const key of Object.keys(data)) {
    assert.throws(() => normalize(schema.excerpt, { ...data, [key]: data[key] + "字" }),
      { message: "TOO_LONG:" + key });
  }
  assert.throws(() => normalize(schema.excerpt, {}), { message: "REQUIRED:text" });
  assert.throws(() => normalize(schema.excerpt, { text: " \n" }), { message: "REQUIRED:text" });
  assert.throws(() => normalize(schema.excerpt, { text: "书摘", day: "2026-02-30" }),
    { message: "INVALID_DATE:day" });
});

test("excerpt commands create, patch and delete through the owner change feed", async () => {
  const sync = new SyncService(new MemoryStore(), {});
  const c = client(sync, "excerpt-owner");
  const created = await c.create("excerpt", { text: "合成书摘", source: "合成读本", tags: ["阅读"] });
  assert.deepEqual((await sync.changes(c.owner)).changes, [{ revision: "1", entity: created }]);
  const patch = {
    ...c.command("excerpt", created.id, created.version, { starred: true, source: null }),
    action: "patch" as const,
  };
  const receipt = await c.send(patch);
  assert.equal(receipt.outcome, "accepted");
  assert.deepEqual(receipt.entity.data, { text: "合成书摘", tags: ["阅读"], starred: true });
  assert.deepEqual((await sync.changes(c.owner, "1")).changes, [{ revision: "2", entity: receipt.entity }]);
  assert.deepEqual(await c.send(patch), receipt);
  const stale = await c.send({ ...patch, operationId: randomUUID(), data: { starred: false } });
  assert.deepEqual(stale, { outcome: "conflict", current: receipt.entity });
  const deleted = await c.remove(receipt.entity);
  assert.equal(deleted.deleted, true);
  assert.deepEqual((await sync.changes(c.owner, "2")).changes, [{ revision: "3", entity: deleted }]);
  assert.deepEqual((await sync.changes("other-owner")).changes, []);
});
