import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { compose } from "../../services/api/compose.ts";
import { buildApp, deviceAuth, sessionCookie } from "../../services/api/app.ts";
import type { Changes, Command } from "../../packages/contracts/entities.ts";
import { weChatPayStatusPath } from "../../packages/contracts/wechat-pay-status.ts";
import {
  migrate,
  purgeOwner,
  rotateRestoredGeneration,
  storageModel,
} from "../../modules/kernel/server.ts";
import { trashTarget } from "../../packages/contracts/trash-order.ts";
import { client } from "../support.ts";

// Real PostgreSQL (infra/compose.yaml). Each test uses its own owner and removes it afterwards.
const { pool, sync, identity, weChatPayStatus } = await compose(process.env.DATABASE_URL);
const owners: string[] = [];
function owner(label: string) {
  const id = label + "-" + randomUUID();
  owners.push(id);
  return id;
}
after(async () => {
  for (const id of owners) await purgeOwner(pool, id);
  await pool.end();
});

test("migrations are recorded once and the live database matches the entity schema", async () => {
  assert.deepEqual(await migrate(pool), []);
  const columns = (
    await pool.query(
      "SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='council'",
    )
  ).rows;
  for (const [table, model] of Object.entries(storageModel()))
    for (const [quoted, definition] of Object.entries(model.columns)) {
      const column = columns.find(
        (c) => c.table_name === table && c.column_name === quoted.slice(1, -1),
      );
      assert.ok(column, `${table}.${quoted} is missing`);
      assert.equal(
        column.is_nullable === "NO",
        definition.includes("NOT NULL"),
        `${table}.${quoted} nullability`,
      );
      const type = definition.split(" NOT NULL")[0].split(" CHECK")[0];
      assert.equal(
        column.data_type,
        type === "timestamptz" ? "timestamp with time zone" : type,
      );
    }
});

test("one Pomodoro follows paired Web, Mac, iPhone and Android clients", async (t) => {
  const account = owner("pomodoro");
  const app = buildApp(sync, deviceAuth(identity), { identity });
  t.after(() => app.close());
  async function headers(name: string, kind: "web" | "phone") {
    const { code } = await identity.createPairing({ owner: account, name, kind });
    const paired = await identity.pair(code);
    assert.ok(paired);
    return kind === "web"
      ? { cookie: sessionCookie + "=" + paired.credential, "x-council-request": "1" }
      : { authorization: "Bearer " + paired.credential };
  }
  const web = await headers("Web", "web");
  const mac = await headers("Mac", "web");
  const phone = await headers("iPhone", "phone");
  const android = await headers("Android", "web");
  const domain = await client(sync, account).create("domain", { name: "Pomodoro fixture" });
  const id = randomUUID();
  const start = "2026-12-05T12:00:00.000Z";
  const end = "2026-12-05T12:25:00.000Z";
  const command: Command = {
    operationId: randomUUID(), entityType: "session", entityId: id, action: "put", baseVersion: 0,
    occurredAt: start, data: {
      title: "Same session", day: "2026-12-05", domainId: domain.id, timerMode: "pomodoro",
      startedAt: start, runningSince: start, elapsedSeconds: 0, segments: [], manual: false, status: "running",
    },
  };
  const post = (headers: Record<string, string | undefined>, payload: Command) =>
    app.inject({ method: "POST", url: "/v1/commands", headers, payload });
  async function read(headers: Record<string, string | undefined>) {
    const response = await app.inject({ url: "/v1/changes?cursor=0", headers });
    assert.equal(response.statusCode, 200);
    return response.json<Changes>().changes.filter(({ entity }) => entity.type === "session").map(({ entity }) => entity);
  }
  const created = await post(web, command);
  assert.equal(created.statusCode, 200);
  assert.equal(created.json().outcome, "accepted");
  const original = (await read(phone))[0];
  assert.equal(original?.data.timerMode, "pomodoro");
  assert.equal(original?.data.runningSince, start);
  const finish: Command = {
    ...command, operationId: randomUUID(), baseVersion: original.version, action: "patch", occurredAt: end,
    data: { status: "finished", endedAt: end, runningSince: null, elapsedSeconds: 1500, segments: [start + "/" + end] },
  };
  const finished = await post(phone, finish);
  assert.equal(finished.json().outcome, "accepted");
  assert.equal((await post(phone, finish)).json().revision, finished.json().revision);
  for (const device of [web, mac, phone, android]) {
    const sessions = await read(device);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, id);
    assert.equal(sessions[0].data.timerMode, "pomodoro");
    assert.equal(sessions[0].data.elapsedSeconds, 1500);
    assert.equal(sessions[0].data.endedAt, end);
  }
});

test("a stale desktop pause cannot hide a Pomodoro completed on phone", async () => {
  const account = owner("pomodoro-cross-device-complete");
  const domain = await client(sync, account).create("domain", { name: "Cross-device fixture" });
  const id = randomUUID();
  const start = "2026-12-05T12:00:00.000Z";
  const end = "2026-12-05T12:25:00.000Z";
  const create: Command = {
    operationId: randomUUID(), entityType: "session", entityId: id, action: "put", baseVersion: 0,
    occurredAt: start, data: { title: "Cross-device", day: "2026-12-05", domainId: domain.id,
      timerMode: "pomodoro", startedAt: start, runningSince: start, elapsedSeconds: 0,
      segments: [], manual: false, status: "running", pomodoroPauseLimit: "enabled" },
  };
  const created = await sync.execute(account, "desktop", create);
  assert.equal(created.outcome, "accepted");
  const paused: Command = { ...create, operationId: randomUUID(), action: "patch", baseVersion: 1,
    occurredAt: "2026-12-05T12:01:00.000Z", data: { ...create.data, status: "paused",
      runningSince: null, elapsedSeconds: 60, segments: [start + "/2026-12-05T12:01:00.000Z"] } };
  const finished: Command = { ...create, operationId: randomUUID(), action: "patch", baseVersion: 1,
    occurredAt: end, data: { ...create.data, status: "finished", runningSince: null,
      endedAt: end, elapsedSeconds: 1500, segments: [start + "/" + end] } };
  assert.equal((await sync.execute(account, "phone", finished)).outcome, "accepted");
  const stale = await sync.execute(account, "desktop", paused);
  assert.equal(stale.outcome, "conflict");
  assert.equal(stale.current?.data.status, "finished");
  assert.equal(stale.current?.data.endedAt, end);
});

test("WeChat Pay health follows the reporting CLI through revocation and re-pairing", async (t) => {
  const account = owner("wechat-health");
  const app = buildApp(sync, deviceAuth(identity), { identity, weChatPayStatus });
  t.after(() => app.close());
  const pair = async (kind: "cli" | "phone") => {
    const { code } = await identity.createPairing({ owner: account, name: "Fixture", kind });
    const result = await identity.pair(code);
    assert.ok(result);
    return { id: result.device.id, headers: { authorization: "Bearer " + result.credential } };
  };
  const first = await pair("cli");
  const phone = await pair("phone");
  const read = () => app.inject({ url: weChatPayStatusPath, headers: phone.headers });
  const write = (device: typeof first, payload: object) =>
    app.inject({ method: "PUT", url: weChatPayStatusPath, headers: device.headers, payload });
  assert.deepEqual((await read()).json(), { status: "unconfigured" });
  const lastOkAt = "2026-12-04T08:30:00.000Z";
  assert.equal((await write(first, { status: "active", lastOkAt })).statusCode, 200);
  assert.equal((await read()).json().lastOkAt, lastOkAt);
  assert.equal(await identity.revoke(first.id), true);
  const revokedAt = (await identity.devices(account)).find(({ id }) => id === first.id)?.revokedAt;
  assert.ok(revokedAt);
  const { updatedAt, ...revoked } = (await read()).json();
  assert.ok(updatedAt);
  assert.deepEqual(revoked, {
    status: "error", reasonCode: "connection_expired", reason: "Mac 微信记账连接已失效，请重新配对。",
    incidentId: `revoked:${first.id}:${revokedAt}`, occurredAt: revokedAt, lastOkAt,
  });
  assert.equal((await read()).json().incidentId, revoked.incidentId);
  const replacement = await pair("cli");
  assert.equal((await write(replacement, { status: "disabled" })).statusCode, 200);
  assert.equal((await read()).json().status, "disabled");
  assert.equal(await identity.revoke(replacement.id), true);
  assert.equal((await read()).json().status, "disabled");
});

test("an owner-scoped ID binds to one type and a rejected collision leaves no row or revision", async () => {
  const c = client(sync, owner("entity-binding"));
  const domain = await c.create("domain", { name: "领域" });
  await assert.rejects(
    c.send(c.command("taskList", domain.id, 0, { name: "同 ID 清单" })),
    /ENTITY_TYPE_COLLISION/,
  );
  const changed = await sync.changes(c.owner);
  assert.equal(changed.nextCursor, "1");
  assert.deepEqual(changed.changes.map(({ entity }) => entity), [domain]);
  const row = await pool.query("SELECT 1 FROM task_lists WHERE owner_id=$1 AND id=$2", [c.owner, domain.id]);
  assert.equal(row.rows.length, 0);
});

test("snapshots are private fixed-watermark pages and a recovery rejects old scoped writes", async () => {
  const c = client(sync, owner("snapshot"));
  const first = await c.create("expense", {
    title: "合成账单", day: "2026-11-18", amountMinor: "999999999999999989", mode: "immediate",
  });
  const another = await c.create("domain", { name: "已删除的领域" });
  const tombstone = await c.remove(another);
  const { watermark, datasetId, generation, restoreGeneration } = await sync.state(c.owner);
  const scope = { datasetId, generation };
  const snapshot = await sync.snapshot(c.owner, scope);
  assert.equal(snapshot.watermark, watermark);
  assert.equal(snapshot.total, 2);
  assert.equal((await sync.snapshot(c.owner, scope)).snapshotId, snapshot.snapshotId);
  await c.update(first, { title: "快照创建后的修改" });
  const page = await sync.snapshotPage(c.owner, snapshot.snapshotId, "0", 1);
  assert.equal(page.nextPosition, "1");
  const rest = await sync.snapshotPage(c.owner, snapshot.snapshotId, page.nextPosition!, 1);
  assert.equal(rest.nextPosition, null);
  const taken = [...page.records, ...rest.records];
  assert.deepEqual(taken.find((record) => record.id === first.id), first);
  assert.deepEqual(taken.find((record) => record.id === tombstone.id), tombstone);
  assert.equal((await sync.changes(c.owner, watermark, 10, scope)).changes[0]?.entity.data.title, "快照创建后的修改");
  await assert.rejects(sync.snapshotPage(owner("other"), snapshot.snapshotId), /SNAPSHOT_EXPIRED/);
  await assert.rejects(sync.changes(c.owner, "9999", 10, scope), /CURSOR_AHEAD/);

  assert.equal((await sync.state(c.owner)).scopeRequired, false);
  const inFlight = c.command("expense", first.id, 2, { ...first.data, title: "升级前已提交" });
  assert.equal((await c.send(inFlight)).outcome, "accepted");
  assert.equal((await c.send({ ...inFlight, scope })).outcome, "accepted");
  await rotateRestoredGeneration(pool);
  const recovered = await sync.state(c.owner);
  assert.equal(recovered.datasetId, scope.datasetId);
  assert.notEqual(recovered.generation, scope.generation);
  assert.notEqual(recovered.restoreGeneration, restoreGeneration);
  assert.equal(recovered.scopeRequired, true);
  await assert.rejects(sync.snapshotPage(c.owner, snapshot.snapshotId), /SNAPSHOT_EXPIRED/);
  await assert.rejects(sync.changes(c.owner, watermark, 10, scope), /GENERATION_MISMATCH/);
  const offline = c.command("expense", first.id, 2, { ...first.data, title: "旧代际的离线稿" });
  await assert.rejects(c.send({ ...offline, scope }), /GENERATION_MISMATCH/);
  await assert.rejects(c.send(offline), /SYNC_UPGRADE_REQUIRED/);
  await assert.rejects(sync.changes(c.owner, watermark), /SYNC_UPGRADE_REQUIRED/);
  const newScope = { datasetId: recovered.datasetId, generation: recovered.generation };
  const restored = await sync.snapshot(c.owner, newScope);
  assert.equal(restored.generation, recovered.generation);
  assert.equal((await c.send({ ...offline, baseVersion: 3, scope: newScope })).outcome, "accepted");
});

test("typed storage round-trips every kind of field exactly", async () => {
  const c = client(sync, owner("types"));
  const wallet = await c.create("wallet", {
    name: "冷钱包",
    category: "crypto",
    currency: "USD",
    unitPrice: "64000.10",
  });
  const entry = await c.create("walletEntry", {
    walletId: wallet.id,
    mode: "delta",
    quantity: "-0.000000000001",
    at: "2026-11-07T08:00:00+08:00",
  });
  assert.deepEqual(entry.data, {
    walletId: wallet.id,
    mode: "delta",
    quantity: "-0.000000000001",
    at: "2026-11-07T00:00:00.000Z",
  });
  const expense = await c.create("expense", {
    title: "年费",
    day: "2026-11-07",
    amountMinor: "999999999999999999",
    mode: "fixed",
    startDay: "2026-11-07",
    endDay: "2027-11-06",
    necessary: true,
  });
  const lunar = await c.create("importantDay", {
    name: "生日",
    calendar: "lunar",
    lunarYear: 2025,
    lunarMonth: 6,
    lunarDay: 29,
    leap: true,
    repeat: "yearly",
    intervalUnit: "year",
    remindDays: 3,
  });
  const list = await c.create("checklist", {
    name: "出门",
    items: ["钥匙", "手机"],
  });
  const excerptData = {
    text: "走过的路会留下线索。", source: "合成读本", author: "测试作者", location: "第 12 页",
    thought: "记下读后想法。", tags: ["阅读", "实践"], starred: false, day: "2026-11-07",
  };
  const excerpt = await c.create("excerpt", excerptData);
  const minimalExcerpt = await c.create("excerpt", { text: "一行书摘。" });
  assert.deepEqual(excerpt.data, excerptData);
  assert.deepEqual(minimalExcerpt.data, { text: "一行书摘。" });
  const stored = new Map(
    (await sync.changes(c.owner)).changes.map((row) => [
      row.entity.id,
      row.entity,
    ]),
  );
  for (const entity of [wallet, entry, expense, lunar, list, excerpt, minimalExcerpt])
    assert.deepEqual(stored.get(entity.id), entity);
  const row = (
    await pool.query(
      "SELECT amount_minor, day, pg_typeof(amount_minor)::text AS t FROM expense_entries WHERE id=$1",
      [expense.id],
    )
  ).rows[0];
  assert.deepEqual(
    [row.amount_minor, row.day, row.t],
    ["999999999999999999", "2026-11-07", "bigint"],
  );
});

test("two devices editing the same version: exactly one wins, the other gets a conflict", async () => {
  const id = owner("race"),
    a = client(sync, id, "a"),
    b = client(sync, id, "b");
  const task = await a.create("task", {
    title: "模拟任务",
    status: "pending",
    scheduleKind: "recent",
  });
  const results = await Promise.all(
    [a, b].map((device, i) =>
      device.send(
        device.command("task", task.id, 1, { ...task.data, title: "by-" + i }),
      ),
    ),
  );
  assert.deepEqual(results.map((r) => r.outcome).sort(), [
    "accepted",
    "conflict",
  ]);
  const feed = await sync.changes(id);
  assert.deepEqual(
    feed.changes.map((row) => [row.revision, row.entity.version]),
    [["2", 2]],
  );
});

test("parallel writers get gap-free revisions in commit order; receipts survive retries", async () => {
  const id = owner("order"),
    c = client(sync, id);
  const commands = Array.from({ length: 12 }, (_, i) =>
    c.command("idea", randomUUID(), 0, {
      body: "想法 " + i,
      day: "2026-11-07",
      status: "pending",
    }),
  );
  const receipts = await Promise.all(
    commands.map((command) => c.send(command)),
  );
  assert.deepEqual(
    receipts
      .map((r) => (r.outcome === "accepted" ? Number(r.revision) : -1))
      .sort((x, y) => x - y),
    Array.from({ length: 12 }, (_, i) => i + 1),
  );
  assert.deepEqual(
    await Promise.all(commands.map((command) => c.send(command))),
    receipts,
  );
  await assert.rejects(
    c.send({ ...commands[0], data: { ...commands[0].data, body: "changed" } }),
    /OPERATION_REUSED/,
  );
  const pages = [];
  let cursor = "0";
  for (;;) {
    const page = await sync.changes(id, cursor, 5);
    pages.push(page.changes.length);
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }
  assert.deepEqual([pages, cursor], [[5, 5, 2], "12"]);
});

test("the change feed stays one row per entity however often a long document is saved", async () => {
  const id = owner("compact"),
    c = client(sync, id);
  let doc = await c.create("document", {
    title: "长文",
    kind: "thought",
    body: "x".repeat(200000),
  });
  for (let i = 0; i < 5; i++)
    doc = await c.update(doc, { body: String(doc.data.body) + i });
  const heads = (
    await pool.query(
      "SELECT count(*)::int AS n FROM sync_heads WHERE owner_id=$1",
      [id],
    )
  ).rows[0].n;
  const receiptBytes = (
    await pool.query(
      "SELECT coalesce(sum(pg_column_size(r.*)),0)::int AS n FROM sync_receipts r WHERE owner_id=$1",
      [id],
    )
  ).rows[0].n;
  assert.equal(heads, 1);
  assert.ok(
    receiptBytes < 6 * 400,
    "receipts must not copy document bodies: " + receiptBytes,
  );
  const feed = await sync.changes(id);
  assert.deepEqual(
    [feed.changes.length, feed.changes[0].entity.version, feed.nextCursor],
    [1, 6, "6"],
  );
});

test("owners are isolated at every layer, including the database constraints", async () => {
  const mine = owner("mine"),
    theirs = owner("theirs");
  const a = client(sync, mine),
    b = client(sync, theirs);
  const domain = await a.create("domain", { name: "私有" });
  await assert.rejects(
    b.create("activity", { domainId: domain.id, name: "越权" }),
    /MISSING_REFERENCE:domainId/,
  );
  assert.equal((await sync.changes(theirs)).changes.length, 0);
  await assert.rejects(
    pool.query(
      "INSERT INTO practice_activities(owner_id,id,version,updated_at,domain_id,name) VALUES($1,$2,1,now(),$3,'x')",
      [theirs, randomUUID(), domain.id],
    ),
    /practice_activities_domain_id_fk/,
  );
  await assert.rejects(
    pool.query(
      "INSERT INTO idea_entries(owner_id,id,version,updated_at,body,day,status) VALUES($1,$2,1,now(),'x','2026-11-07','bogus')",
      [mine, randomUUID()],
    ),
    /check/,
  );
});

test("a failed rule rolls the whole write back", async () => {
  const id = owner("rollback"),
    c = client(sync, id);
  const habit = await c.create("habit", {
    name: "阅读",
    kind: "binary",
    status: "active",
  });
  const rule = await c.create("habitRule", {
    habitId: habit.id,
    effectiveFrom: "2026-11-01",
  });
  await c.create("habitLog", {
    habitId: habit.id,
    ruleId: rule.id,
    day: "2026-11-07",
    value: 1,
  });
  const before = await sync.changes(id);
  await assert.rejects(
    c.update(rule, { target: 2 }),
    /INVALID_RULE_RECORDED_DATES/,
  );
  assert.deepEqual(await sync.changes(id), before);
});

test("research events retain their sessions and notes and enforce their placement", async () => {
  const id = owner("research");
  const c = client(sync, id);
  const domain = await c.create("domain", { name: "计算机" });
  const activity = await c.create("activity", {
    domainId: domain.id,
    name: "数据结构",
  });
  const reading = await c.create("readingItem", {
    title: "外部资料",
    note: "https://example.com",
    tags: ["计算机"],
    status: "read",
  });
  const event = await c.create("practiceEvent", {
    domainId: domain.id,
    activityId: activity.id,
    readingItemId: reading.id,
    title: reading.data.title,
    status: "active",
  });
  const placement = {
    domainId: domain.id,
    activityId: activity.id,
    eventId: event.id,
  };
  const session = await c.create("session", {
    ...placement,
    title: event.data.title,
    day: "2026-11-13",
    status: "finished",
    elapsedSeconds: 900,
    manual: true,
  });
  const note = await c.create("progress", {
    ...placement,
    day: "2026-11-13",
    body: "研究笔记",
  });
  await assert.rejects(
    c.create("progress", {
      domainId: domain.id,
      eventId: event.id,
      day: "2026-11-13",
      body: "漏掉子领域",
    }),
    /INVALID_EVENT_PLACEMENT/,
  );
  await assert.rejects(
    c.update(event, { activityId: null }),
    /EVENT_PLACEMENT_LOCKED/,
  );
  await c.remove(reading);
  await c.update(event, { title: "已研究", status: "resolved" });
  const rows = (await sync.changes(id)).changes.map(({ entity }) => entity);
  assert.equal(
    rows.find((row) => row.id === session.id)?.data.eventId,
    event.id,
  );
  assert.equal(rows.find((row) => row.id === note.id)?.data.eventId, event.id);
  assert.equal(
    rows.find((row) => row.id === event.id)?.data.status,
    "resolved",
  );
});

test("trash purge deletes actual PostgreSQL rows and heads in FK order without exposing another owner", async () => {
  const c = client(sync, owner("trash-purge"));
  const peer = client(sync, owner("trash-purge-peer"));
  const root = await c.create("storageBox", { name: "Root", zone: "Test" });
  const child = await c.create("storageBox", { name: "Child", zone: "Test", parentId: root.id });
  const item = await c.create("storageItem", { name: "Item", status: "in_box", boxId: child.id });
  const peerRow = await peer.send(peer.command("storageBox", root.id, 0, { name: "Peer", zone: "Test" }));
  assert.equal(peerRow.outcome, "accepted");
  await peer.remove(peerRow.entity);
  // Load a legacy tombstone that retains a live inbound FK.
  await pool.query("UPDATE storage_boxes SET deleted=true WHERE owner_id=$1 AND id=$2", [c.owner, root.id]);
  const first = await sync.purgeTrash(c.owner, { all: true });
  assert.deepEqual(first.skipped, [{ ...trashTarget(root), reason: "REFERENCED_BY_LIVE_RECORD" }]);
  assert.equal(first.state, undefined);
  await c.remove(item);
  await c.remove(child);
  const excluded = await sync.purgeTrash(c.owner, { items: [trashTarget(root), trashTarget(child)] });
  assert.equal(excluded.purged, 0);
  assert.deepEqual(excluded.skipped.map(({ reason }) => reason),
    ["REFERENCED_BY_TRASHED_RECORD", "REFERENCED_BY_TRASHED_RECORD"]);

  const before = await sync.state(c.owner);
  const peerBefore = await sync.state(peer.owner);
  const peerSnapshot = await sync.snapshot(peer.owner, peerBefore);
  const stale = await sync.snapshot(c.owner, before);
  const result = await sync.purgeTrash(c.owner, { all: true });
  assert.deepEqual(result.purgedItems, [item, child, root].map(trashTarget));
  assert.ok(result.state);
  assert.equal(result.state.watermark, before.watermark);
  assert.notEqual(result.state.generation, before.generation);
  assert.ok(!Object.hasOwn(result.state, "restoreGeneration"));
  assert.equal((await sync.state(c.owner)).restoreGeneration, before.restoreGeneration);
  for (const table of ["storage_boxes", "storage_items", "sync_heads", "sync_snapshots"])
    assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE owner_id=$1`, [c.owner])).rowCount, 0);
  assert.equal((await sync.snapshotPage(peer.owner, peerSnapshot.snapshotId)).total, 1);
  await assert.rejects(sync.snapshotPage(c.owner, stale.snapshotId), /SNAPSHOT_EXPIRED/);
  await assert.rejects(sync.changes(c.owner, "0", 200, before), /GENERATION_MISMATCH/);
  assert.deepEqual((await sync.changes(c.owner, "0", 200, result.state)).changes, []);
});

test("treasury grants survive PostgreSQL serialization, rotate on handover and revoke without deleting entries", async t => {
  const workspace = owner("collector");
  const app = buildApp(sync, deviceAuth(identity), { identity });
  t.after(() => app.close());
  async function pair(name: string) {
    const link = await identity.createPairing({ owner: workspace, name, kind: "web" });
    const paired = await identity.pair(link.code);
    assert.ok(paired);
    return { cookie: sessionCookie + "=" + paired.credential, "x-council-request": "1" };
  }
  const a = await pair("A"), b = await pair("B");
  const url = "/v1/treasury/connections";
  const status = async () => (await app.inject({ url, headers: a })).json().connections[0];
  const bind = async (headers: typeof a, walletId?: string) => {
    const body = {
      walletId, walletName: "Demo", connectorId: "okx:demo", identity: "d".repeat(64),
      at: new Date().toISOString(), holdings: [{ symbol: "BTC", quantity: "1" }],
      connection: { suffix: "0067", minutes: 15 }, tracking: ["cost:BTC"],
    };
    const post = (payload: object) => app.inject({ method: "POST", url: "/v1/treasury/sync-balances", headers, payload });
    const plan = await post({ ...body, dryRun: true });
    assert.equal(plan.statusCode, 200);
    const save = await post({ ...body, previewHash: plan.json().previewHash });
    assert.equal(save.statusCode, 200);
    return { authorization: "Bearer " + save.json().collectorCredential };
  };
  const old = await bind(a);
  const initial = await status();
  assert.equal(initial.suffix, "0067");
  assert.equal(initial.intervalMinutes, 15);
  assert.deepEqual(initial.scope, ["cost:BTC"]);
  const walletId = initial.walletId;
  const check = (headers: typeof old) => app.inject({ method:"POST", url, headers, payload:{action:"check",walletId} });
  assert.equal((await check(old)).statusCode, 200);
  const next = await bind(b, walletId);
  assert.equal((await check(old)).statusCode, 401);
  const current = await status();
  assert.equal(current.deviceName, "B");
  assert.equal((await check(next)).statusCode, 200);
  const removed = await app.inject({method:"POST",url,headers:a,payload:{action:"disconnect",walletId,version:current.version}});
  assert.equal(removed.statusCode, 200);
  assert.equal((await check(next)).statusCode, 401);
  assert.equal((await status()).state, "disconnected");
  assert.equal((await sync.readLive(workspace,["walletEntry"])).rows.length, 1);
});

test("a device returning after a leap year can replay every page and retry old writes without duplicates", async () => {
  const id = owner("offline-year");
  const c = client(sync, id);
  const queued = Array.from({ length: 366 }, (_, day) => {
    const date = new Date(Date.UTC(2028, 0, 1 + day, 4)).toISOString();
    return { ...c.command("idea", randomUUID(), 0, {
      body: "Daily " + day, day: date.slice(0, 10), status: "pending",
    }), occurredAt: date };
  });
  for (const command of queued) assert.equal((await c.send(command)).outcome, "accepted");
  for (const index of [0, 59, 365]) {
    const receipt = await c.send(queued[index]);
    assert.equal(receipt.outcome, "accepted");
    assert.equal(receipt.entity.id, queued[index].entityId);
    assert.equal(receipt.entity.version, 1);
  }

  const ids: string[] = [];
  let cursor = "0";
  for (let n = 0; n < 12; n++) {
    const page = await sync.changes(id, cursor, 37);
    ids.push(...page.changes.map(({ entity }) => entity.id));
    assert.notEqual(page.nextCursor, cursor);
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }
  assert.deepEqual(ids, queued.map((command) => command.entityId));
  assert.equal((await sync.changes(id, cursor, 37)).changes.length, 0);
});
