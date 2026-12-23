import assert from "node:assert/strict";
import { test } from "node:test";
import { IdentityService, MemoryIdentityStore, MemoryStore, nodeSecrets, SyncService } from "../../modules/kernel/server.ts";
import { weChatPayStatusPath, type WeChatPayStatus } from "../../packages/contracts/wechat-pay-status.ts";
import { buildApp, deviceAuth } from "../../services/api/app.ts";

test("WeChat Pay status is owner-scoped and accepts strict reports from paired CLI devices", async (t) => {
  const identity = new IdentityService(new MemoryIdentityStore(), nodeSecrets, () => new Date());
  const saved = new Map<string, { device: string; report: WeChatPayStatus }>();
  const app = buildApp(new SyncService(new MemoryStore(), {}), deviceAuth(identity), {
    identity,
    weChatPayStatus: {
      async read(owner) { return saved.get(owner)?.report ?? { status: "unconfigured" }; },
      async write({ owner, device }, report) {
        saved.set(owner, { device, report });
        return report;
      },
    },
  });
  t.after(() => app.close());
  const pair = async (owner: string, kind: "cli" | "phone") => {
    const { code } = await identity.createPairing({ owner, kind, name: "Fixture" });
    const result = await identity.pair(code);
    assert.ok(result);
    return { authorization: "Bearer " + result.credential, device: result.device.id };
  };
  const cli = await pair("owner", "cli");
  const phone = await pair("owner", "phone");
  const other = await pair("other", "cli");
  const get = (headers?: { authorization: string }) => app.inject({ url: weChatPayStatusPath, headers });
  const put = (payload: object, headers: Record<string, string> = { authorization: cli.authorization }) =>
    app.inject({ method: "PUT", url: weChatPayStatusPath, headers, payload });
  assert.equal((await get()).statusCode, 401);
  assert.deepEqual((await get(phone)).json(), { status: "unconfigured" });
  assert.equal((await put({ status: "disabled" }, phone)).statusCode, 403);
  const paused = {
    status: "paused", reasonCode: "restore_paused", reason: "核对最近支付",
    incidentId: "fixture-incident", occurredAt: "2026-12-04T08:10:00Z",
  };
  for (const invalid of [
    { status: "unconfigured" }, { status: ["active"] }, { status: "paused" },
    { ...paused, reasonCode: "unknown" }, { ...paused, reason: 42 },
    { ...paused, reason: "长".repeat(201) }, { ...paused, incidentId: "x".repeat(129) },
    { ...paused, occurredAt: "2026-12-04" }, { ...paused, deviceId: "spoofed" },
    { ...paused, updatedAt: "2026-12-04T08:10:00Z" },
  ]) assert.equal((await put(invalid)).statusCode, 400, JSON.stringify(invalid));
  const written = await put(paused, { ...cli, "x-device-id": "spoofed" });
  assert.equal(written.statusCode, 200);
  assert.equal(saved.get("owner")?.device, cli.device);
  assert.deepEqual((await get(phone)).json(), paused);
  assert.deepEqual((await get(other)).json(), { status: "unconfigured" });
  await identity.revoke(cli.device);
  assert.equal((await put({ status: "active" })).statusCode, 401);
});

test("an inactive Mac cannot leave a permanently healthy WeChat Pay badge", async () => {
  const { PostgresWeChatPayStatusStore } = await import("../../services/api/wechat-pay-status.ts");
  const previous = new Date(Date.now() - 25 * 3600_000);
  const row = { status: "active", updated_at: previous, last_ok_at: previous, revoked_at: null as Date | null };
  const store = new PostgresWeChatPayStatusStore({
    query: async () => ({ rows: [row] }),
  } as unknown as import("pg").Pool);
  const stale = await store.read("demo");
  assert.equal(stale.status, "error");
  assert.equal(stale.reasonCode, "sync_error");
  assert.equal(stale.occurredAt, new Date(+previous + 86400_000).toISOString());
  assert.equal(stale.lastOkAt, previous.toISOString());
  assert.equal((await store.read("demo")).incidentId, stale.incidentId);
  row.revoked_at = new Date();
  assert.equal((await store.read("demo")).reasonCode, "connection_expired");
  row.revoked_at = null;
  for (row.status of ["disabled", "paused", "error"]) assert.equal((await store.read("demo")).status, row.status);
  row.status = "active";
  row.updated_at = new Date();
  assert.equal((await store.read("demo")).status, "active");
});
