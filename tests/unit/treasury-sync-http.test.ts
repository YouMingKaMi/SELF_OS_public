import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  IdentityService, MemoryIdentityStore, MemoryStore, nodeSecrets, SyncService,
} from "../../modules/kernel/server.ts";
import { treasuryRules, treasuryCosts, treasury } from "../../modules/treasury/index.ts";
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
function setup(quotes?: QuoteService, sync = new SyncService(new MemoryStore(), treasuryRules)) {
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
    { ...sample, category: "bank" },
    { ...sample, balance: "3" }, { walletName: "W", balance: "3" },
    { ...sample, holdings: [{ symbol: "BTC", quantity: 0.1 }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1e-4" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "-1" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1", quoteId: "https://bad.invalid" }] },
    { ...sample, holdings: [{ symbol: "BTC", quantity: "1", kind: "stock" }] },
    { ...sample, holdings: [{ symbol: "USD", quantity: "1", kind: "fiat" }] },
    { ...sample, holdings: [{ symbol: "USD", quantity: "1", quoteId: "fx:USD" }] },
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
  assert.deepEqual(changes, ["3", "5"]);
  const stale = await post(payload);
  assert.deepEqual([stale.statusCode, stale.json()], [409, { error: "STALE_TREASURY_SNAPSHOT" }]);
  assert.deepEqual(changes, ["3", "5"]);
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

test("OKX writes verified costs before the balance, reconciles across wallets and retries late orders", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const owned = (await post({ ...sample, holdings: [{ symbol: "BTC", quantity: "1", priceCny: "7" }] }))
    .json<TreasurySyncResponse>();
  await post({ ...sample, walletName: "冷钱包", holdings: [{ symbol: "BTC", quantity: "0.5", priceCny: "7" }] });
  const id = owned.createdAssets[0].id;
  const edit: Command = {
    ...put("asset", { costBasisAt: second, costBasisQuantity: "1.5", costBasisAmount: "150" }),
    entityId: id, action: "patch", baseVersion: 1,
  };
  await sync.execute(owner, "device", edit);
  const preview = (await post({
    walletId: owned.wallet.id, holdings: [], zeroMissing: false, dryRun: true, costTrackedSymbols: ["BTC"],
  })).json<TreasurySyncResponse>();
  assert.equal(preview.costReconciliation?.[0].costBasisAt, "2026-11-09T12:00:00.000Z");
  assert.equal(preview.revision, undefined);

  const cost = { symbol: "BTC", at: "2026-11-10T10:00:00.006Z", quantity: "0.0002", amount: "0.02",
    sourceId: "okx:recurring:demo:1:2" };
  const yieldEvent = { symbol: "BTC", at: "2026-11-10T11:00:00.007Z", quantity: "0.0001",
    sourceId: "okx:earn:demo:BTC:" + Date.parse("2026-11-10T11:00:00.007Z") };
  const payload = {
    walletId: owned.wallet.id, costTrackedSymbols: ["BTC"], at: "2026-11-10T12:00:00Z",
    holdings: [{ symbol: "BTC", quantity: "1.0007" }],
    costEvents: [{ ...cost, at: second, sourceId: "okx:recurring:demo:1:1" }, cost],
    earnYields: [yieldEvent, yieldEvent],
  };
  const written = await post(payload);
  assert.equal(written.statusCode, 200, written.body);
  const first = written.json<TreasurySyncResponse>();
  const checked = first.costReconciliation![0];
  assert.deepEqual([checked.status, checked.coveredQuantity, checked.actualQuantity, checked.walletQuantity, checked.unreconciledDelta],
    ["unreconciled", "1.5003", "1.5007", "1.0007", "0.0004"]);
  const changes = (await sync.changes(owner, String(BigInt(first.revision!) - 3n))).changes;
  assert.deepEqual(changes.map(({ entity }) => [entity.data.mode, entity.data.costKind, entity.data.quantity]),
    [["delta", "buy", "0"], ["delta", "yield", "0"], ["set", undefined, "1.0007"]]);
  assert.match(changes[0].entity.id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  await assert.rejects(sync.execute(owner, "device", {
    ...put("walletEntry", { costSourceId: null }), entityId: changes[0].entity.id, baseVersion: 1, action: "patch",
  }), /INVALID_FIELD:serverManaged/);
  const forged = await post({ ...payload, earnYields: [{ ...yieldEvent, sourceId: yieldEvent.sourceId + "0" }] });
  assert.deepEqual([forged.statusCode, forged.json().error], [400, "INVALID_FIELD:costSourceId"]);
  const retry = (await post(payload)).json<TreasurySyncResponse>();
  assert.equal(retry.revision, undefined);
  assert.deepEqual(retry.costReconciliation, first.costReconciliation);

  const late = { ...cost, at: "2026-11-10T10:30:00.000Z", sourceId: "okx:recurring:demo:1:3",
    quantity: "0.0004", amount: "0.04" };
  const completedPayload = { ...payload, costEvents: [...payload.costEvents, late] };
  const completed = (await post(completedPayload)).json<TreasurySyncResponse>();
  assert.equal(completed.costReconciliation![0].status, "reconciled");
  assert.equal(completed.costReconciliation![0].unreconciledDelta, "0");
  const inFlight = (await post({ ...completedPayload, costUnverifiedSymbols: ["BTC"] })).json<TreasurySyncResponse>();
  assert.equal(inFlight.costReconciliation![0].status, "unreconciled");
  assert.ok(inFlight.revision);
  const snapshot = await sync.readLive(owner, ["wallet"]);
  assert.deepEqual(snapshot.rows.find(row => row.id === owned.wallet.id)?.data.syncUnverified, ["BTC"]);
  const pending = (await post(completedPayload)).json<TreasurySyncResponse>();
  assert.equal(pending.costReconciliation![0].status, "unreconciled");
  const verified = (await post({ ...completedPayload, at: "2026-11-10T12:01:00Z", costUnverifiedSymbols: [] })).json<TreasurySyncResponse>();
  assert.equal(verified.costReconciliation![0].status, "reconciled");
});

test("ETH earn precision upgrades retain the first refined value and still flag manual changes", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const eth = { symbol: "ETH", quantity: "0.009053" };
  const opened = (await post({ ...sample, holdings: [eth] })).json<TreasurySyncResponse>();
  await sync.execute(owner, "device", {
    ...put("asset", { costBasisAt: first, costBasisQuantity: eth.quantity, costBasisAmount: "90" }),
    entityId: opened.createdAssets[0].id, action: "patch", baseVersion: 1,
  });
  const original = Array.from({ length: 3 }, (_, i) => {
    const time = Date.parse(first) + (i + 1) * 3_600_000;
    return { symbol: "ETH", at: new Date(time).toISOString(), sourceId: "okx:earn:demo:ETH:" + time,
      quantity: "0.00000005" };
  });
  const payload = { walletId: opened.wallet.id, at: second, costTrackedSymbols: ["ETH"],
    holdings: [{ ...eth, quantity: "0.00905318" }], earnYields: original };
  const prior = await post(payload);
  assert.equal(prior.statusCode, 200, prior.body);
  const oldResult = prior.json<TreasurySyncResponse>();
  assert.equal(oldResult.costReconciliation![0].status, "unreconciled");
  const oldRows = (await sync.readLive(owner, ["walletEntry"])).rows;
  const [firstEarn, secondEarn, multiTierEarn] = original;
  const multiTierReported = { ...multiTierEarn, truncation: { reported: multiTierEarn.quantity, tiers: 2 } };
  const refined = [
    { ...firstEarn, quantity: "0.000000059999" },
    { ...secondEarn, quantity: "0.000000059999" },
    { ...multiTierReported, quantity: "0.000000060001" },
  ];
  const preview = await post({ ...payload, earnYields: refined, dryRun: true });
  assert.equal(preview.statusCode, 200, preview.body);
  const result = preview.json<TreasurySyncResponse>();
  assert.deepEqual([result.costReconciliation![0].status, result.costReconciliation![0].unreconciledDelta,
    result.revision, result.applied], ["reconciled", "0.000000000001", undefined, []]);
  assert.deepEqual((await sync.readLive(owner, ["walletEntry"])).rows, oldRows);

  const stale = await post({ ...payload, at: "2026-11-09T11:59:59Z", earnYields: refined });
  assert.deepEqual([stale.statusCode, stale.json().error], [409, "STALE_TREASURY_SNAPSHOT"]);
  for (const quantity of ["0.00000004", "0.00000006"]) {
    const invalid = await post({ ...payload, earnYields: [{ ...original[0], quantity }] });
    assert.deepEqual([invalid.statusCode, invalid.json().error], [400, "CONFLICTING_HOLDING:costSourceId"]);
  }

  const written = await post({ ...payload, earnYields: refined });
  assert.equal(written.statusCode, 200, written.body);
  assert.equal(written.json<TreasurySyncResponse>().costReconciliation![0].status, "reconciled");
  const updates = (await sync.changes(owner, oldResult.revision!)).changes;
  assert.equal(updates.length, refined.length);
  const oldById = new Map(oldRows.map((row) => [row.id, row]));
  const refinedBySource = new Map(refined.map((event) => [event.sourceId, event.quantity]));
  for (const { entity } of updates) {
    const previous = oldById.get(entity.id)!;
    assert.equal(previous.type, "walletEntry");
    assert.equal(entity.version, previous.version + 1);
    assert.deepEqual(entity.data, { ...previous.data, costQuantity: refinedBySource.get(String(previous.data.costSourceId)) });
  }
  const jittered = [{ ...firstEarn, quantity: "0.000000059998" }, { ...multiTierReported, quantity: "0.000000059999" }];
  for (const earnYields of [[firstEarn, secondEarn, multiTierReported], refined, jittered]) {
    const retry = await post({ ...payload, earnYields });
    assert.equal(retry.statusCode, 200, retry.body);
    const result = retry.json<TreasurySyncResponse>();
    assert.equal(result.revision, undefined);
    assert.equal(result.costReconciliation![0].coveredQuantity, "0.009053179999");
  }
  const conflict = await post({ ...payload, earnYields: [{ ...multiTierReported, quantity: "0.00000007" }] });
  assert.deepEqual([conflict.statusCode, conflict.json().error], [400, "CONFLICTING_HOLDING:costSourceId"]);
  const manual = await post({ ...payload, at: "2026-11-10T12:00:00Z", earnYields: refined,
    holdings: [{ ...eth, quantity: "0.00905418" }] });
  assert.equal(manual.statusCode, 200, manual.body);
  assert.equal(manual.json<TreasurySyncResponse>().costReconciliation![0].status, "unreconciled");
});

test("server validates the basis group and cost quantities and protects external source rows", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const opened = (await post(sample)).json<TreasurySyncResponse>();
  const assetId = opened.createdAssets[0].id, walletId = opened.wallet.id;
  const asset = await sync.execute(owner, "device", {
    ...put("asset", { costBasisAt: first, costBasisQuantity: "0.1", costBasisAmount: "20" }),
    entityId: assetId, action: "patch", baseVersion: 1,
  });
  assert.equal(asset.outcome, "accepted");
  await assert.rejects(sync.execute(owner, "device", {
    ...put("asset", { costBasisAt: null }), entityId: assetId, action: "patch", baseVersion: 2,
  }), /INVALID_FIELD:costBasis/);
  const old = await sync.execute(owner, "device", {
    ...put("asset", { name: "Legacy", kind: "crypto", symbol: "BTC" }), entityId: assetId, baseVersion: 2,
  });
  assert.equal(old.outcome === "accepted" && old.entity.data.costBasisAmount, "20");
  assert.equal(old.outcome === "accepted" && old.entity.data.currency, "USD");
  assert.equal(old.outcome === "accepted" && old.entity.data.quoteId, "coingecko:bitcoin");
  const row = { walletId, assetId, mode: "delta", quantity: "0.1", at: second, costKind: "buy", costAmount: "10" };
  for (const bad of [{ mode: "set" }, { quantity: "-0.1" }, { costAmount: undefined }, { costQuantity: "0" }]) {
    await assert.rejects(sync.execute(owner, "device", put("walletEntry", { ...row, ...bad })), /INVALID_FIELD|REQUIRED/);
  }
  await assert.rejects(sync.execute(owner, "device", put("asset", {
    name: "Invalid basis", kind: "crypto", costBasisAt: first, costBasisQuantity: "0", costBasisAmount: "1",
  })), /INVALID_FIELD:costBasisAmount/);
  const yieldEntry = { ...row, at: "2026-11-09T11:59:58Z", costKind: "yield", costAmount: "0" };
  const sell = { ...row, at: "2026-11-09T11:59:59Z", costKind: "sell", quantity: "-0.1" };
  for (const fields of [yieldEntry, { ...sell, costAmount: undefined }, { ...sell, costAmount: "0" }]) {
    assert.equal((await sync.execute(owner, "device", put("walletEntry", fields))).outcome, "accepted");
  }
  for (const fields of [{ ...yieldEntry, quantity: "0", costQuantity: "0.1" }, { ...yieldEntry, quantity: "-0.1" },
    { ...yieldEntry, costAmount: "1" }, { ...yieldEntry, costAmount: undefined }, { ...sell, costAmount: "-1" }]) {
    await assert.rejects(sync.execute(owner, "device", put("walletEntry", fields)), /INVALID_FIELD|INVALID_DECIMAL/);
  }
  await assert.rejects(sync.execute(owner, "device", put("walletEntry", {
    ...row, quantity: "0", costQuantity: "0.1", costSourceId: "okx:recurring:demo:1:1",
  })), /INVALID_FIELD:serverManaged/);
  const manual = await sync.execute(owner, "device", put("walletEntry", row));
  assert.equal(manual.outcome, "accepted");
  const reset = await sync.execute(owner, "device", {
    ...put("asset", { costBasisAt: null, costBasisQuantity: null, costBasisAmount: null }),
    entityId: assetId, action: "patch", baseVersion: 3,
  });
  assert.equal(reset.outcome === "accepted" && reset.entity.data.costBasisAt, undefined);
});

test("manual bank and fiat entities persist through sync commands and stay outside connector balance sync", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const bank = put("wallet", { name: "Multi-currency", category: "bank", currency: "CNY" });
  const fiat = put("asset", { name: "US Dollar", kind: "fiat", symbol: "USD", currency: "USD", quoteId: "fx:USD" });
  const balance = put("walletEntry", {
    walletId: bank.entityId, assetId: fiat.entityId, mode: "set", quantity: "10", at: first,
  });
  for (const command of [bank, fiat, balance]) {
    assert.equal((await sync.execute(owner, "device", command)).outcome, "accepted");
  }
  const response = await post({ walletId: bank.entityId, balance: "10", at: second });
  assert.deepEqual([response.statusCode, response.json().error], [409, "WALLET_CATEGORY_MISMATCH"]);
});

test("a snapshot with unchanged holdings and new costs still advances balance time", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const opened = (await post(sample)).json<TreasurySyncResponse>();
  const assetId = opened.createdAssets[0].id;
  const basisAt = "2026-11-12T11:00:00Z";
  const basis = await sync.execute(owner, "device", {
    ...put("asset", { costBasisAt: basisAt, costBasisQuantity: "0", costBasisAmount: "0" }),
    entityId: assetId, action: "patch", baseVersion: 1,
  });
  assert.equal(basis.outcome, "accepted");
  const tracked = { ...sample, walletId: opened.wallet.id, costTrackedSymbols: ["BTC"] };
  const buy = { at: basisAt, symbol: "BTC", quantity: "0.05", amount: "1", sourceId: "okx:recurring:demo:1:2" };
  const costs = await post({
    ...tracked, at: "2026-11-12T12:00:00Z", costEvents: [
      { ...buy, at: second, sourceId: "okx:recurring:demo:1:1" }, buy,
    ],
    earnYields: [{ at: basisAt, symbol: "BTC", quantity: "0.05", sourceId: "okx:earn:demo:BTC:" + Date.parse(basisAt) }],
  });
  assert.equal(costs.statusCode, 200, costs.body);
  const result = costs.json<TreasurySyncResponse>();
  assert.equal(result.applied.length, 0);
  assert.equal(result.costReconciliation?.[0].coveredQuantity, "0.1");
  assert.equal(result.costReconciliation?.[0].status, "reconciled");
  const changes = (await sync.changes(owner, String(BigInt(result.revision!) - 2n))).changes;
  assert.deepEqual(changes.map(({ entity }) => entity.data.costKind).sort(), ["buy", "yield"]);
  const balance = await post({ ...tracked, connectorId: "okx:demo", at: second, holdings: [{ symbol: "BTC", quantity: "0.05" }] });
  assert.equal(balance.statusCode, 409, balance.body);
  assert.equal(balance.json().error, "STALE_TREASURY_SNAPSHOT");
});

test("automatic events without a basis never write costs or create a zero-balance asset", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const opened = (await post(sample)).json<TreasurySyncResponse>();
  const synced = await post({
    walletId: opened.wallet.id, at: second, costTrackedSymbols: ["BTC", "ETH"],
    holdings: [{ symbol: "BTC", quantity: "0.100000000001", priceCny: "1" }, { symbol: "ETH", quantity: "0" }],
    costEvents: [{ symbol: "BTC", at: second, quantity: "1", amount: "100", sourceId: "okx:recurring:demo:1:1" }],
    earnYields: [{ symbol: "ETH", at: second, quantity: "1", sourceId: "okx:earn:demo:ETH:" + Date.parse(second) }],
  });
  assert.equal(synced.statusCode, 200, synced.body);
  const result = synced.json<TreasurySyncResponse>();
  assert.deepEqual(result.createdAssets, []);
  assert.deepEqual(result.applied.map(({ symbol, after }) => [symbol, after]), [["BTC", "0.100000000001"]]);
  assert.deepEqual(result.costReconciliation?.map(({ costBasisAt, status }) => [costBasisAt, status]),
    [[undefined, "none"], [undefined, "none"]]);
  const changes = (await sync.changes(owner, opened.revision!)).changes;
  assert.deepEqual(changes.map(({ entity }) => entity.type), ["wallet", "walletEntry"]);
  assert.equal(changes[1].entity.data.mode, "set");
  assert.equal(changes[1].entity.data.costKind, undefined);
});

test("stablecoin earnings write without a basis and independently of balance thresholds", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const holding = { symbol: "USDT", quantity: "10", priceCny: "7" };
  const earn = (at: string, symbol = "USDT") => ({
    symbol, at, quantity: "0.004", sourceId: `okx:earn:demo:${symbol}:${Date.parse(at)}`,
  });
  const opening = earn("2026-11-08T11:00:00.007Z");
  const opened = await post({ ...sample, holdings: [holding], earnYields: [opening] });
  assert.equal(opened.statusCode, 200, opened.body);
  const initial = opened.json<TreasurySyncResponse>();
  assert.equal(initial.costReconciliation, undefined);
  const assetId = initial.createdAssets[0].id;

  const hourly = earn("2026-11-09T09:00:00.008Z");
  const payload = { walletId: initial.wallet.id, at: second, zeroMissing: false };
  const below = await post({ ...payload, holdings: [{ ...holding, quantity: "10.004" },
    { ...holding, symbol: "USDC", quantity: "0.004" }], earnYields: [opening, hourly, earn(hourly.at, "USDC")] });
  assert.equal(below.statusCode, 200, below.body);
  const result = below.json<TreasurySyncResponse>();
  assert.deepEqual(result.skipped.map(({ symbol, reason }) => [symbol, reason]),
    [["USDT", "BELOW_MIN_DELTA"], ["USDC", "DUST_NEW_ASSET"]]);
  assert.deepEqual([result.applied, result.createdAssets, result.costReconciliation], [[], [], undefined]);

  const unchanged = await post({ ...payload, holdings: [holding], earnYields: [earn("2026-11-09T10:00:00.009Z")] });
  assert.equal(unchanged.statusCode, 200, unchanged.body);
  assert.equal(unchanged.json<TreasurySyncResponse>().skipped[0].reason, "UNCHANGED");
  const omitted = { ...payload, holdings: [], earnYields: [earn("2026-11-09T11:00:00.010Z")] };
  const existing = await post(omitted);
  assert.equal(existing.statusCode, 200, existing.body);
  assert.ok(existing.json<TreasurySyncResponse>().revision);
  assert.equal((await post(omitted)).json<TreasurySyncResponse>().revision, undefined);

  const { rows } = await sync.readLive(owner, ["walletEntry"]);
  assert.deepEqual(rows.filter(({ data }) => data.mode === "set").map(({ data }) => data.quantity), ["10"]);
  const earnings = rows.filter(({ data }) => data.costKind === "yield").sort((a, b) =>
    String(a.data.at).localeCompare(String(b.data.at)));
  assert.deepEqual(earnings.map(({ data }) => [data.assetId, data.at, data.quantity, data.costQuantity, data.costAmount]),
    [opening, hourly, earn("2026-11-09T10:00:00.009Z"), omitted.earnYields[0]].map(({ at }) => [assetId, at, "0", "0.004", "0"]));
  assert.match(earnings[0].id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);

  for (const [at, event, status, error] of [
    [second, { ...hourly, quantity: "0.005" }, 400, "CONFLICTING_HOLDING:costSourceId"],
    [second, { ...hourly, sourceId: hourly.sourceId + "0" }, 400, "INVALID_FIELD:costSourceId"],
    [second, { ...hourly, quantity: "0" }, 400, "INVALID_FIELD:costQuantity"],
    [second, earn("2026-11-10T12:00:00Z"), 400, "INVALID_TIME:costEvents"],
    [opening.at, opening, 409, "STALE_TREASURY_SNAPSHOT"],
    [opening.at, earn("2026-11-08T10:00:00.000Z"), 409, "STALE_TREASURY_SNAPSHOT"],
  ] as const) {
    const invalid = await post({ ...payload, at, holdings: [holding], earnYields: [event] });
    assert.deepEqual([invalid.statusCode, invalid.json().error], [status, error]);
  }
  assert.deepEqual((await sync.readLive(owner, ["walletEntry"])).rows, rows);
});

test("stablecoins are rejected in cost sync fields and earnings require a crypto asset or holding", async (t) => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const holdings = [{ symbol: "USDT", quantity: "10" }];
  const event = { symbol: " usdt ", at: first, quantity: "1" };
  const earnYields = [{ ...event, sourceId: "okx:earn:demo:USDT:" + Date.parse(first) }];
  for (const [fields, error] of [
    [{ costTrackedSymbols: [event.symbol] }, "costTrackedSymbols"],
    [{ costEvents: [{ ...event, amount: "1", sourceId: "okx:recurring:demo:1:2" }] }, "costEvents"],
    [{ costUnverifiedSymbols: [event.symbol] }, "costUnverifiedSymbols"],
    [{ holdings: [], earnYields }, "earnYields"],
    [{ category: "stock", earnYields }, "costEvents"],
  ] as const) {
    const rejected = await post({ ...sample, holdings, ...fields });
    assert.deepEqual([rejected.statusCode, rejected.json().error], [400, "INVALID_FIELD:" + error]);
  }
  assert.deepEqual(await sync.readLive(owner, ["wallet", "asset", "walletEntry"]), { rows: [] });
});

test("trusted cost recovery previews, rejects source or owner changes and restores exactly once", async () => {
  const {restoreCosts} = await import("../../services/api/restore-costs.ts");
  const {costEntryId} = await import("../../services/api/treasury-sync.ts");
  const sync = new SyncService(new MemoryStore(), treasuryRules);
  const wallet = put("wallet", {name:"demo",category:"crypto",currency:"CNY"});
  const asset = put("asset",{name:"demo",kind:"crypto",symbol:"USDT"});
  for (const row of [wallet,asset]) await sync.execute(owner,"test",row);
  const source = "okx:earn:demo:USDT:" + Date.parse(first);
  const entry = {type:"walletEntry", deleted:false, id:costEntryId(owner,source), data:{
    walletId:wallet.entityId,assetId:asset.entityId,at:first,mode:"delta",quantity:"0",
    costKind:"yield",costAmount:"0",costQuantity:"1",costSourceId:source,
  }};
  const backup = {format:"personal-council-next", version:1, entities:[entry]};
  assert.equal((await restoreCosts(sync,owner,backup)).additions,1);
  assert.equal((await sync.readLive(owner,["walletEntry"])).rows.length,0);
  await assert.rejects(restoreCosts(sync,owner,{...backup,entities:[{...entry,id:randomUUID()}]},true),/INVALID_COST_BACKUP/);
  await assert.rejects(restoreCosts(sync,"other",backup,true),/INVALID_COST_BACKUP/);
  assert.equal((await restoreCosts(sync,owner,backup,true)).additions,1);
  assert.equal((await restoreCosts(sync,owner,backup,true)).unchanged,1);
  await assert.rejects(restoreCosts(sync,owner,{...backup,entities:[{...entry,data:{...entry.data,costQuantity:"2"}}]},true),/COST_RESTORE_CONFLICT/);
  assert.equal((await sync.readLive(owner,["walletEntry"])).rows.length,1);
});

test("renames retain a single wallet, unchanged and filtered snapshots advance the clock, previews do not", async t => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const open = (await post(sample)).json<TreasurySyncResponse>();
  const patch = (data: Command["data"]) => sync.execute(owner, "device", {
    ...put("wallet", data), entityId: open.wallet.id, action: "patch", baseVersion: 1,
  });
  await assert.rejects(patch({ syncObservedAt: second }), /serverManaged/);
  await assert.rejects(patch({ syncUnverified: ["BTC"] }), /serverManaged/);
  assert.equal((await patch({ name: "自选钱包" })).outcome, "accepted");
  const preview = await post({ ...sample, at: second, dryRun: true });
  assert.equal(preview.json().wallet.id, open.wallet.id);
  const at = (minutes: number) => new Date(Date.parse(first) + minutes * 60_000).toISOString();
  const unchanged = (await post({ ...sample, at: at(10) })).json<TreasurySyncResponse>();
  assert.equal(unchanged.wallet.id, open.wallet.id);
  assert.equal(unchanged.wallet.name, "自选钱包");
  assert.ok(unchanged.revision);
  assert.deepEqual(unchanged.applied, []);
  const delayed = await post({ ...sample, at: at(5), holdings: [] });
  assert.equal(delayed.statusCode, 409);
  assert.equal((await post({ ...sample, at: at(10) })).json().revision, undefined);
  const filtered = await post({ ...sample, at: at(20), holdings: [], filteredSymbols: ["BTC"] });
  assert.deepEqual(filtered.json().applied, []);
  assert.equal((await post({ ...sample, at: at(15), holdings: [] })).statusCode, 409);
  assert.equal((await sync.readLive(owner, ["walletEntry"])).rows.length, 1);
  const cleared = await post({ ...sample, at: at(21), holdings: [] });
  assert.equal(cleared.json().applied[0].zeroed, true);
  assert.equal((await sync.readLive(owner, ["wallet"])).rows.length, 1);
});

test("one source cannot be rebound by changing account IDs or changing the target wallet", async t => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const earn = (id: string) => ({ ...sample, connectorId: "okx:" + id,
    holdings: [{ symbol: "USDT", quantity: "10" }], earnYields: [{
      symbol: "USDT", at: first, quantity: "0.1", sourceId: "okx:earn:" + id + ":USDT:" + Date.parse(first),
    }] });
  const opened = (await post(earn("demo"))).json<TreasurySyncResponse>();
  const other = (await post({ ...sample, walletName: "其他" })).json<TreasurySyncResponse>();
  assert.equal((await post({ ...earn("demo"), walletName: "更名" })).json().wallet.id, opened.wallet.id);
  assert.equal((await post(earn("other"))).statusCode, 400);
  assert.equal((await post({ ...earn("demo"), walletId: other.wallet.id })).statusCode, 400);
  assert.equal((await post({ ...sample, walletId: opened.wallet.id, connectorId: "binance:demo" })).statusCode, 400);
  const { rows } = await sync.readLive(owner, ["walletEntry"]);
  assert.equal(rows.filter(row => row.data.costSourceId).length, 1);
});

test("a future entry cannot inflate current balances, lock sync or survive a deleted wallet in costs", async t => {
  const { app, post, sync } = setup();
  t.after(() => app.close());
  const opened = (await post(sample)).json<TreasurySyncResponse>();
  const walletId = opened.wallet.id, assetId = opened.createdAssets[0].id;
  const future = { walletId, assetId, mode: "delta", at: "2099-01-01T00:00:00Z",
    quantity: "2", costKind: "buy", costAmount: "100" };
  await assert.rejects(sync.execute(owner, "device", put("walletEntry", future)), /INVALID_TIME:at/);
  const wallets = (await sync.readLive(owner, ["wallet"])).rows;
  const assets = (await sync.readLive(owner, ["asset"])).rows;
  const stored = (await sync.readLive(owner, ["walletEntry"])).rows;
  const entries = [...stored, { ...stored[0], id: randomUUID(), data: future }];
  assert.equal(treasury({ wallets, assets, entries, prices: [], now: second }).assets[assetId].quantity, 100000000000n);
  const input = { assets, entries, actualQuantities: { [assetId]: 2000000000000n } };
  assert.equal(treasuryCosts({ ...input, wallets: [] })[assetId].coveredQuantity, 0n);
  assert.equal(treasuryCosts({ ...input, wallets, now: second })[assetId].coveredQuantity, 0n);
  assert.equal(treasuryCosts({ ...input, wallets: [{ ...wallets[0], data: { syncUnverified: ["BTC"] } }] })[assetId].status, "unreconciled");
});

test("managed HTTP preview is read-only, binds a verified account and requires a fresh preview for clearance",async(t)=>{
  const {app,post,changes}=setup();
  t.after(()=>app.close());
  const payload={...sample,connectorId:"okx:demo",identity:"a".repeat(64),tracking:["spot:BTC"]};
  const preview=await post({...payload,dryRun:true});
  assert.equal(preview.statusCode,200,preview.body);
  assert.equal(preview.json().needsReview,true);
  assert.equal((await post(payload)).statusCode,409);
  assert.equal(changes.length,0);
  const approved=await post({...payload,previewHash:preview.json().previewHash});
  assert.equal(approved.statusCode,200,approved.body);
  const clear={...payload,at:second,holdings:[]};
  assert.equal((await post(clear)).statusCode,409);
  const plan=(await post({...clear,dryRun:true})).json();
  assert.equal(plan.applied[0].zeroed,true);
  assert.equal((await post({...clear,previewHash:plan.previewHash})).statusCode,200);
});

test("same-time resets and opposite cost sides are blocked and a future basis is rejected",async()=>{
  const sync=new SyncService(new MemoryStore(),treasuryRules);
  const wallet=put("wallet",{name:"demo",currency:"CNY",category:"crypto"});
  const asset=put("asset",{name:"demo",kind:"crypto"});
  for(const cmd of [wallet,asset]) await sync.execute(owner,"device",cmd);
  const entry={walletId:wallet.entityId,assetId:asset.entityId,at:first,mode:"set",quantity:"2"};
  await sync.execute(owner,"device",put("walletEntry",entry));
  await assert.rejects(sync.execute(owner,"device",put("walletEntry",{...entry,quantity:"1"})),/INVALID_TIME/);
  const supplement={...entry,at:second,mode:"delta",quantity:"0",costKind:"buy",costQuantity:"1",costAmount:"110"};
  await sync.execute(owner,"device",put("walletEntry",supplement));
  await assert.rejects(sync.execute(owner,"device",put("walletEntry",{...supplement,costKind:"sell"})),/INVALID_TIME/);
  await assert.rejects(sync.execute(owner,"device",put("asset",{...asset.data,costBasisAt:"2099-01-01T00:00:00Z",costBasisQuantity:"1",costBasisAmount:"100"})),/INVALID_TIME/);
});

test("funding a trade from existing USDT is one indivisible operation and cannot forge the other leg",async()=>{
  const sync=new SyncService(new MemoryStore(),treasuryRules);
  const wallet=put("wallet",{name:"demo",currency:"CNY",category:"crypto"});
  const asset=put("asset",{name:"demo",kind:"crypto",currency:"USD"});
  const cash=put("asset",{name:"cash",kind:"crypto",symbol:"USDT"});
  for(const cmd of [wallet,asset,cash]) await sync.execute(owner,"device",cmd);
  const base={walletId:wallet.entityId,assetId:cash.entityId,at:first,mode:"set",quantity:"1000"};
  await sync.execute(owner,"device",put("walletEntry",base));
  const trade=randomUUID(),funds=randomUUID();
  function batch(payment:string){
    const common={entityType:"walletEntry" as const,action:"put" as const,occurredAt:second,baseVersion:0};
    const data={...base,at:second,mode:"delta"};
    return sync.executeBatch(owner,"device",{operationId:randomUUID(),commands:[
      {...common,entityId:trade,data:{...data,assetId:asset.entityId,quantity:"1",costKind:"buy",costAmount:"600",transferPeerId:funds}},
      {...common,entityId:funds,data:{...data,quantity:payment,transferPeerId:trade}},
    ]});
  }
  await assert.rejects(batch("-599"),/INVALID_TRANSFER/);
  assert.equal((await sync.readLive(owner,["walletEntry"])).rows.length,1);
  assert.equal((await batch("-600")).outcome,"accepted");
  const entries=(await sync.readLive(owner,["walletEntry"])).rows;
  const assets=(await sync.readLive(owner,["asset"])).rows;
  const wallets=(await sync.readLive(owner,["wallet"])).rows;
  assert.equal(treasury({wallets,assets,entries}).assets[cash.entityId].quantity,400n*10n**12n);
  await assert.rejects(sync.execute(owner,"device",{operationId:randomUUID(),entityType:"walletEntry",entityId:trade,action:"delete",baseVersion:1,occurredAt:second}),/TRANSFER_PAIR_REQUIRED/);
});
