import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MemoryStore, SyncService } from "../../modules/kernel/server.ts";
import { buildApp, ChangeHub, developmentAuth } from "../../services/api/app.ts";
import { composeRules } from "../../services/api/compose.ts";

const token = "t".repeat(32);
function app() {
  return buildApp(
    new SyncService(new MemoryStore(), composeRules()),
    developmentAuth(token, "owner"),
  );
}
const headers = { authorization: "Bearer " + token, "x-device-id": "d1" };
const command = (data: object, more: object = {}) => ({
  operationId: randomUUID(),
  entityId: randomUUID(),
  entityType: "task",
  baseVersion: 0,
  action: "put",
  occurredAt: "2026-11-07T00:00:00Z",
  data,
  ...more,
});

test("HTTP: requests without the credential are refused before any work", async () => {
  const server = app();
  for (const authorization of [
    undefined,
    "Bearer wrong",
    "Bearer " + token + "x",
  ]) {
    const response = await server.inject({
      method: "GET",
      url: "/v1/changes",
      headers: authorization ? { authorization } : {},
    });
    assert.equal(response.statusCode, 401);
  }
  await server.close();
});
test("HTTP: scoped sync and snapshot endpoints validate identity and page positions", async () => {
  const server = app();
  try {
    const state = await server.inject({ method: "GET", url: "/v1/sync-state", headers });
    assert.equal(state.statusCode, 200);
    const { datasetId, generation, watermark, restoreGeneration } = state.json();
    assert.equal(watermark, "0");
    assert.match(restoreGeneration, /^[0-9a-f-]{36}$/);
    const missingPair = await server.inject({
      url: "/v1/changes?datasetId=" + datasetId, headers,
    });
    assert.equal(missingPair.statusCode, 400);
    const commandScope = { datasetId, generation };
    const extended = { ...commandScope, restoreGeneration };
    for (const invalid of [
      { method: "POST", url: "/v1/snapshots", payload: extended },
      { method: "POST", url: "/v1/commands", payload: command({ title: "Task", status: "pending" }, { scope: extended }) },
      { method: "GET", url: "/v1/changes?" + new URLSearchParams(extended) },
    ] as const) {
      assert.equal((await server.inject({ ...invalid, headers })).statusCode, 400);
    }
    const start = await server.inject({
      method: "POST", url: "/v1/snapshots", headers, payload: commandScope,
    });
    assert.equal(start.statusCode, 200);
    const { snapshotId } = start.json();
    const page = await server.inject({ url: "/v1/snapshots/" + snapshotId, headers });
    assert.deepEqual(page.json().records, []);
    assert.equal(page.json().nextPosition, null);
    assert.ok(!Object.hasOwn(start.json(), "restoreGeneration") && !Object.hasOwn(page.json(), "restoreGeneration"));
    const wrong = await server.inject({
      method: "POST", url: "/v1/commands", headers,
      payload: command({ title: "旧代际", status: "pending" }, {
        scope: { ...commandScope, generation: randomUUID() },
      }),
    });
    assert.equal(wrong.statusCode, 409);
    assert.equal(wrong.json().error, "GENERATION_MISMATCH");
  } finally {
    await server.close();
  }
});
test("HTTP: every schedule variant round-trips; rule failures are 400 with a code", async () => {
  const server = app();
  for (const schedule of [
    { scheduleKind: "unscheduled" },
    { scheduleKind: "recent" },
    { scheduleKind: "day", scheduleDate: "2026-11-07" },
    { scheduleKind: "deadline", scheduleDate: "2026-11-08" },
    {
      scheduleKind: "range",
      scheduleStart: "2026-11-07",
      scheduleEnd: "2026-12-07",
    },
  ]) {
    const response = await server.inject({
      method: "POST",
      url: "/v1/commands",
      headers,
      payload: command({ title: "t", status: "pending", ...schedule }),
    });
    assert.equal(response.statusCode, 200);
    const { entity } = response.json();
    for (const [key, value] of Object.entries(schedule))
      assert.equal(entity.data[key], value);
  }
  const invalid = await server.inject({
    method: "POST",
    url: "/v1/commands",
    headers,
    payload: command({
      title: "t",
      status: "pending",
      scheduleKind: "day",
      scheduleDate: "2026-02-30",
    }),
  });
  assert.deepEqual(
    [invalid.statusCode, invalid.json()],
    [400, { error: "INVALID_DATE:scheduleDate" }],
  );
  await server.close();
});
test("HTTP: malformed envelopes are 400, reused operation ids are 409, cursors page", async () => {
  const server = app();
  const post = (payload: object, h: Record<string, string> = headers) =>
    server.inject({ method: "POST", url: "/v1/commands", headers: h, payload });
  assert.equal(
    (await post(command({}, { operationId: "nope" }))).statusCode,
    400,
  );
  assert.equal((await post(command({}, { extra: true }))).statusCode, 400);
  assert.equal(
    (await post(command({}), { authorization: headers.authorization }))
      .statusCode,
    400, // without a device header the development identity uses a default device; the empty body is still invalid
  );
  assert.equal(
    (await post(command({ title: "t" }, { entityType: "unknown" }))).statusCode,
    400,
  );
  const first = command({
    title: "t",
    status: "pending",
    scheduleKind: "recent",
  });
  assert.equal((await post(first)).statusCode, 200);
  const reused = await post({
    ...first,
    data: { ...first.data, title: "other" },
  });
  assert.deepEqual(
    [reused.statusCode, reused.json()],
    [409, { error: "OPERATION_REUSED" }],
  );
  const page = await server.inject({
    method: "GET",
    url: "/v1/changes?cursor=0&limit=1",
    headers,
  });
  assert.deepEqual(
    [page.json().changes.length, page.json().hasMore],
    [1, false],
  );
  assert.equal(
    (
      await server.inject({
        method: "GET",
        url: "/v1/changes?cursor=abc",
        headers,
      })
    ).statusCode,
    400,
  );
  await server.close();
});

test("HTTP: purge validates the selection, requires auth and publishes only after deletion", async (t) => {
  const store = new MemoryStore();
  const sync = new SyncService(store, composeRules());
  const hub = new ChangeHub();
  const server = buildApp(sync, developmentAuth(token, "owner"), { hub });
  t.after(() => server.close());
  const payload = { all: true };
  const request = { method: "POST", url: "/v1/trash/purge" } as const;
  assert.equal((await server.inject({ ...request, payload })).statusCode, 401);
  const target = { entityId: randomUUID(), entityType: "department" };
  for (const bad of [{}, { all: false }, { all: "true" }, { all: 1 }, { all: [true] }, { items: [] },
    { items: [target], all: true }, { all: true, ownerId: "someone" },
    { items: [{ ...target, entityType: "fake" }] }, { items: [{ ...target, entityId: "not a UUID" }] },
    { items: [{ ...target, reason: "x" }] }, { items: Array(501).fill(target) }]) {
    assert.equal((await server.inject({ ...request, headers, payload: bad })).statusCode, 400, JSON.stringify(bad).slice(0, 130));
  }
  const create = command({ name: "Trash" }, target);
  const send = (payload: object) => server.inject({ method: "POST", url: "/v1/commands", headers, payload });
  assert.equal((await send(create)).statusCode, 200);
  assert.equal((await send({ ...create, data: undefined, operationId: randomUUID(), action: "delete", baseVersion: 1 })).statusCode, 200);
  const notices: string[] = [];
  t.after(hub.subscribe("owner", (watermark) => notices.push(watermark)));
  const before = await sync.state("owner");
  const response = await server.inject({ ...request, headers, payload: { items: [target] } });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().purgedItems, [target]);
  assert.ok(!Object.hasOwn(response.json().state, "restoreGeneration"));
  const purged = await sync.state("owner");
  assert.notEqual(purged.generation, before.generation);
  assert.equal(purged.restoreGeneration, before.restoreGeneration);
  await store.rotateRestoredGeneration();
  const restored = await sync.state("owner");
  assert.notEqual(restored.generation, purged.generation);
  assert.notEqual(restored.restoreGeneration, purged.restoreGeneration);
  assert.deepEqual(notices, [response.json().state.watermark]);
  const empty = await server.inject({ ...request, headers, payload });
  assert.deepEqual(empty.json(), { purged: 0, purgedItems: [], skipped: [] });
  assert.equal(notices.length, 1);
});
