import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  IdentityService, MemoryIdentityStore, MemoryStore, nodeSecrets, SyncService,
} from "../../modules/kernel/server.ts";
import type { Command } from "../../packages/contracts/entities.ts";
import { treasurySyncPath, type TreasurySyncResponse } from "../../packages/contracts/treasury-sync.ts";
import { buildApp, ChangeHub, developmentAuth, deviceAuth } from "../../services/api/app.ts";
import { QuoteService } from "../../services/api/quotes.ts";

const owner = "treasury-synthetic";
const token = "synthetic-treasury-token";
const headers = { authorization: "Bearer " + token };
const first = "2026-11-08T12:00:00Z";
const second = "2026-11-09T12:00:00Z";
const sample = { walletName: "交易所", at: first, holdings: [{ symbol: "btc", quantity: "0.1" }] };
const put = (entityType: Command["entityType"], data: Command["data"]): Command => ({
  entityType, data, entityId: randomUUID(), operationId: randomUUID(),
  baseVersion: 0, action: "put", occurredAt: first,
});
function setup(quotes?: QuoteService, sync = new SyncService(new MemoryStore(), {})) {
  const hub = new ChangeHub();
  const changes: string[] = [];
  const otherOwnerChanges: string[] = [];
  hub.subscribe(owner, (revision) => { changes.push(revision); });
  hub.subscribe("other", (revision) => { otherOwnerChanges.push(revision); });
  const app = buildApp(sync, developmentAuth(token, owner), { hub, quotes });
  const post = (payload: object, auth = headers) => app.inject({
    method: "POST", url: treasurySyncPath, headers: auth, payload,
  });
  return { app, post, sync, changes, otherOwnerChanges };
}

test("treasury API authenticates and rejects malformed or coerced payloads before writing", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  assert.equal((await app.inject({ method: "POST", url: treasurySyncPath, payload: sample })).statusCode, 401);
  for (const payload of [
    { holdings: [] }, { walletName: " ", holdings: [] }, { ...sample, ownerId: "other" },
    { ...sample, dryRun: "false" }, { ...sample, category: "cny" },
    { ...sample, balance: "3" }, { walletName: "W", balance: "3" },
    { ...sample, holdings: [{ symbol: "BTC", quantity: 0.1 }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1e-4" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "-1" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1", quoteId: "https://bad.invalid" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1", kind: "stock" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1", unknown: "field" }] },
    { ...sample, at: "yesterday" },
    { ...sample, at: "9999-01-01T00:00:00Z" },
    { ...sample, holdings: Array.from({ length: 201 }, () => sample.holdings[0]) },
  ]) {
    const response = await post(payload);
    assert.equal(response.statusCode, 400, JSON.stringify(payload).slice(0, 200) + " " + response.body);
  }
  assert.deepEqual(await sync.readLive(owner, ["wallet", "asset", "walletEntry"]), { rows: [] });
});

test("treasury API previews quote-enriched writes, commits and notifies the owner once, then repeats as a no-op", async (t) => {
  const upstream: string[] = [];
  const quoteService = new QuoteService(async (input) => {
    upstream.push(String(input));
    return Response.json({ bitcoin: { cny: 100000 }, "shiba-inu": { cny: 0.00001 } });
  });
  const { app, post, changes, otherOwnerChanges, sync } = setup(quoteService);
  t.after(() => app.close());
  const payload = { ...sample, reason: "", holdings: [...sample.holdings, { symbol: "shib", quantity: "1" }] };
  const preview = (await post({ ...payload, dryRun: true })).json<TreasurySyncResponse>();
  assert.deepEqual(preview.createdAssets.map(({ symbol, name, quoteId }) => [symbol, name, quoteId]),
    [["BTC", "BTC", "coingecko:bitcoin"]]);
  assert.equal(preview.applied[0].priceCny, "100000");
  assert.equal(preview.skipped[0].reason, "DUST_NEW_ASSET");
  assert.equal(preview.applied[0].entryId, undefined);
  assert.equal(preview.revision, undefined);
  assert.deepEqual(await sync.readLive(owner, ["wallet"]), { rows: [] });
  assert.deepEqual(changes, []);
  const written = await post(payload);
  assert.equal(written.statusCode, 200, written.body);
  const result = written.json<TreasurySyncResponse>();
  assert.equal(result.revision, "3");
  assert.deepEqual(changes, ["3"]);
  assert.deepEqual(otherOwnerChanges, []);
  const changed = await sync.changes(owner);
  assert.deepEqual(changed.changes.map(({ entity }) => entity.type), ["wallet", "asset", "walletEntry"]);
  assert.equal(changed.changes[1].entity.data.name, "BTC");
  assert.equal(changed.changes[2].entity.id, result.applied[0].entryId);
  assert.equal(changed.changes[2].entity.data.reason, "");
  assert.equal(changed.changes[2].entity.data.unitPrice, "100000");
  const again = (await post(payload)).json<TreasurySyncResponse>();
  assert.equal(again.wallet.id, result.wallet.id);
  assert.equal(again.revision, undefined);
  assert.equal(again.skipped[0].reason, "UNCHANGED");
  assert.deepEqual(changes, ["3"]);
  assert.equal(upstream.length, 1);
  assert.match(upstream[0], /ids=bitcoin,shiba-inu/);
  assert.doesNotMatch(upstream[0], /0\.1|交易所|treasury-synthetic/);

  const closed = await post({ walletId: result.wallet.id, at: second, holdings: [] });
  assert.equal(closed.statusCode, 200, closed.body);
  const zeroed = closed.json<TreasurySyncResponse>().applied[0];
  assert.equal(zeroed.zeroed, true);
  const entries = await sync.readLive(owner, ["walletEntry"]);
  assert.equal(entries.rows.find(({ id }) => id === zeroed.entryId)?.data.reason, "自动同步");
  assert.deepEqual(changes, ["3", "4"]);
  const stale = await post(payload);
  assert.deepEqual([stale.statusCode, stale.json()], [409, { error: "STALE_TREASURY_SNAPSHOT" }]);
  assert.deepEqual(changes, ["3", "4"]);
});

test("paired devices only use their own live wallets, with the established cookie CSRF check", async (t) => {
  const identity = new IdentityService(new MemoryIdentityStore(), nodeSecrets, () => new Date());
  const sync = new SyncService(new MemoryStore(), {});
  const app = buildApp(sync, deviceAuth(identity), { identity, publicOrigin: "https://example.invalid" });
  t.after(() => app.close());
  const privateWallet = put("wallet", { name: "私有钱包", currency: "CNY", category: "crypto" });
  await sync.execute("different-owner", "device", privateWallet);
  const { code } = await identity.createPairing({ owner, name: "Treasury", kind: "cli", minutes: 10 });
  const pair = await app.inject({ method: "POST", url: "/v1/pair", headers: { "x-council-request": "1" }, payload: { code } });
  const { credential, device } = pair.json();
  const bearer = { authorization: "Bearer " + credential, "x-device-id": "spoofed-device" };
  const denied = await app.inject({ method: "POST", url: treasurySyncPath, headers: bearer,
    payload: { holdings: [], walletId: privateWallet.entityId } });
  assert.deepEqual([denied.statusCode, denied.json()], [409, { error: "WALLET_NOT_FOUND" }]);
  const cookie = await app.inject({ method: "POST", url: treasurySyncPath,
    headers: { cookie: "council_device=" + credential }, payload: sample });
  assert.equal(cookie.statusCode, 403);
  const own = await app.inject({ method: "POST", url: treasurySyncPath, headers: bearer, payload: sample });
  assert.equal(own.statusCode, 200, own.body);
  assert.equal((await sync.readLive(owner, ["wallet"])).rows.length, 1);
  await identity.revoke(device.id);
  const revoked = await app.inject({ method: "POST", url: treasurySyncPath, headers: bearer, payload: sample });
  assert.equal(revoked.statusCode, 401);
});

test("treasury API fails open on quote outage while storing exact holdings", async (t) => {
  const { app, post } = setup(new QuoteService(async () => { throw new Error("simulated upstream failure"); }));
  t.after(() => app.close());
  const result = await post(sample);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json<TreasurySyncResponse>().applied[0].priceCny, undefined);
  assert.equal(result.json<TreasurySyncResponse>().applied[0].after, "0.1");
});

test("a large treasury snapshot commits across batch boundaries or rolls back all changes", async (t) => {
  const payload = { ...sample, holdings: Array.from({ length: 45 }, (_, index) => ({
    symbol: "COIN" + index, quantity: String(1 + index), priceCny: "1",
  })) };
  const rejectedStore = new MemoryStore();
  const reject = setup(undefined, new SyncService(rejectedStore, {
    walletEntry: { validate(data) { if (data.quantity === "45") throw new Error("TEST_REJECTED"); } },
  }));
  t.after(() => reject.app.close());
  const failed = await reject.post(payload);
  assert.deepEqual([failed.statusCode, failed.json()], [400, { error: "TEST_REJECTED" }]);
  const rollback = await rejectedStore.readLive(owner, ["wallet", "asset", "walletEntry"]);
  assert.deepEqual(rollback.rows, []);
  assert.equal(rollback.state?.watermark ?? "0", "0");
  assert.deepEqual(reject.changes, []);

  const accepted = setup();
  t.after(() => accepted.app.close());
  const written = await accepted.post(payload);
  assert.equal(written.statusCode, 200, written.body);
  const result = written.json<TreasurySyncResponse>();
  assert.equal(result.applied.length, 45);
  assert.equal(result.revision, "91");
  assert.deepEqual(accepted.changes, ["91"]);
});

test("treasury API rejects a stale plan when another device writes during quote enrichment", async (t) => {
  let requested!: () => void;
  let finishQuote!: (response: Response) => void;
  const waiting = new Promise<void>((resolve) => { requested = resolve; });
  const quote = new Promise<Response>((resolve) => { finishQuote = resolve; });
  const { app, post, sync, changes } = setup(new QuoteService(async () => { requested(); return quote; }));
  t.after(() => app.close());
  const response = post(sample);
  await waiting;
  await sync.execute(owner, "native", put("wallet", { name: "其他设备", category: "cny", currency: "CNY" }));
  finishQuote(Response.json({ bitcoin: { cny: 100000 } }));
  const result = await response;
  assert.deepEqual([result.statusCode, result.json()], [409, { error: "STALE_SYNC_PLAN" }]);
  const view = await sync.readLive(owner, ["wallet", "asset", "walletEntry"]);
  assert.deepEqual(view.rows.map((row) => row.data.name), ["其他设备"]);
  assert.deepEqual(changes, []);
});
