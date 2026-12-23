import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  IdentityService,
  MemoryIdentityStore,
  MemoryStore,
  nodeSecrets,
  SyncService,
} from "../../modules/kernel/server.ts";
import { treasuryRules } from "../../modules/treasury/index.ts";
import { buildApp, deviceAuth } from "../../services/api/app.ts";
import { connectionsPath } from "../../packages/contracts/treasury-connections.ts";
import { treasurySyncPath } from "../../packages/contracts/treasury-sync.ts";
import { runSession } from "../../services/treasury-connectors/session.ts";
import { HttpStatusError, type httpJson } from "../../services/treasury-connectors/http.ts";
import { client } from "../support.ts";

const endpoint = "https://self.invalid";
const settings = {
  provider: "okx" as const,
  walletName: "A",
  interval: 15,
  costs: "",
  earn: "",
  spot: "",
  apiKey: "fixture-key",
  secretKey: "fixture-secret",
  passphrase: "fixture-pass",
};
async function setup(t: TestContext) {
  const identity = new IdentityService(new MemoryIdentityStore(), nodeSecrets, () => new Date());
  const store = new MemoryStore();
  const sync = new SyncService(store, treasuryRules);
  const app = buildApp(sync, deviceAuth(identity), { identity, publicOrigin: endpoint });
  t.after(() => app.close());
  async function pair(name: string, owner = "a") {
    const link = await identity.createPairing({ name, owner, kind: "web" });
    return (await identity.pair(link.code))!;
  }
  const a = await pair("Mac A"),
    b = await pair("Mac B"),
    outsider = await pair("other", "b");
  const send = (token: string, url: string, payload?: object) =>
    app.inject({
      url,
      method: payload ? "POST" : "GET",
      headers: { authorization: "Bearer " + token },
      ...(payload ? { payload } : {}),
    });
  const list = async (token = a.credential) => (await send(token, connectionsPath)).json();
  let amount = "1",
    queries = 0;
  const request: typeof httpJson = async (url, options = {}) => {
    if (url.origin !== endpoint) {
      queries++;
      return {
        code: "0",
        data: url.pathname.endsWith("/config")
          ? [{ uid: "123456789", mainUid: "123456789", perm: "read_only", acctLv: "1" }]
          : url.pathname.endsWith("/balances")
            ? [{ ccy: "BTC", bal: amount }]
            : [],
      };
    }
    assert.doesNotMatch(options.body!, /fixture-|123456789/);
    if (options.headers?.authorization) assert.ok(!options.headers.cookie);
    const res = await app.inject({
      method: "POST",
      url: url.pathname,
      headers: options.headers,
      payload: options.body,
    });
    if (res.statusCode !== 200) throw new HttpStatusError(res.statusCode);
    return res.json();
  };
  async function connect(cookie = a.credential, walletId?: string, costs = "") {
    const job = { endpoint, cookie, automatic: false, settings: { ...settings, walletId, costs } };
    const approved = await runSession(job, request);
    assert.ok("payload" in approved);
    assert.ok(!("collectorCredential" in approved));
    const result = await runSession({ ...job, approved }, request);
    assert.ok("walletId" in result && result.collectorCredential);
    const grant = result.collectorCredential;
    const automatic = () =>
      runSession(
        {
          endpoint,
          automatic: true,
          settings: { ...job.settings, walletId: result.walletId, collectorCredential: grant },
        },
        request,
      );
    return { grant, walletId: result.walletId, automatic, approved };
  }
  return {
    a,
    b,
    outsider,
    store,
    sync,
    identity,
    connect,
    send,
    list,
    request,
    queries: () => queries,
    setAmount: (v: string) => {
      amount = v;
    },
  };
}

test("Mac setup cancels without writing, isolates owners and never forwards its pairing to automatic jobs", async (t) => {
  const x = await setup(t);
  await runSession({ endpoint, cookie: x.a.credential, settings, automatic: false }, x.request);
  assert.deepEqual((await x.list()).connections, []);
  const { grant, automatic, walletId, approved } = await x.connect();
  const status = await x.list();
  assert.equal(status.deviceName, "Mac A");
  assert.equal(status.connections[0].suffix, "6789");
  assert.equal(status.connections[0].state, "ok");
  assert.equal(status.connections[0].intervalMinutes, 15);
  assert.ok(status.connections[0].nextCheckAt);
  assert.notEqual(status.workspaceId, (await x.list(x.outsider.credential)).workspaceId);
  assert.deepEqual((await x.list(x.outsider.credential)).connections, []);
  assert.ok(!JSON.stringify([status, await x.sync.readLive("a", ["wallet"])]).includes(grant));
  assert.equal((await x.send(grant, connectionsPath)).statusCode, 403);
  assert.equal((await x.send(grant, "/v1/commands", {})).statusCode, 403);
  assert.equal((await x.send(grant, treasurySyncPath, { ...approved.payload, walletId })).statusCode, 403);
  assert.equal(
    (
      await x.send(grant, treasurySyncPath, {
        ...approved.payload,
        connection: undefined,
        walletId: randomUUID(),
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await x.send(grant, treasurySyncPath, {
        ...approved.payload,
        connection: undefined,
        walletId,
        tracking: ["cost:BTC"],
      })
    ).statusCode,
    403,
  );
  await assert.rejects(
    runSession({ endpoint, cookie: x.a.credential, automatic: true, settings }, x.request),
    /重新确认/,
  );
  x.setAmount("1.1");
  await automatic();
  assert.equal((await x.list()).connections[0].state, "ok");
  assert.equal((await x.sync.readLive("a", ["walletEntry"])).rows.length, 2);
});

test("scoped reports preserve last success, large changes need a human and stale failures cannot overwrite later success", async (t) => {
  const x = await setup(t);
  const { grant, automatic, walletId } = await x.connect();
  const old = (await x.list()).connections[0];
  x.setAmount("0");
  await assert.rejects(automatic(), /手动预览/);
  const issue = (await x.list(x.b.credential)).connections[0];
  assert.equal(issue.state, "review");
  assert.equal(issue.thisDevice, false);
  assert.equal(issue.deviceName, "Mac A");
  assert.equal(issue.lastSuccessAt, old.lastSuccessAt);
  assert.equal((await x.sync.readLive("a", ["walletEntry"])).rows.length, 1);
  x.setAmount("1");
  await automatic();
  const report = { action: "report", walletId, code: "unavailable", version: issue.version };
  assert.equal((await x.send(grant, connectionsPath, report)).statusCode, 409);
  assert.equal((await x.send(grant, connectionsPath, { ...report, secret: "no" })).statusCode, 400);
  assert.equal((await x.send(grant, connectionsPath, { ...report, code: "ok" })).statusCode, 400);
  assert.equal((await x.list()).connections[0].state, "ok");
});

test("pause, handover and disconnect stop the old collector before any exchange call and keep the ledger", async (t) => {
  const x = await setup(t);
  const one = await x.connect();
  const walletId = one.walletId;
  const version = async () => (await x.list()).connections[0].version;
  const pause = async (syncPaused: boolean) =>
    x.send(x.b.credential, "/v1/commands", {
      action: "patch",
      entityType: "wallet",
      entityId: walletId,
      operationId: randomUUID(),
      baseVersion: await version(),
      occurredAt: new Date().toISOString(),
      data: { syncPaused },
    });
  assert.equal((await pause(true)).statusCode, 200);
  const before = x.queries();
  await assert.rejects(one.automatic());
  assert.equal(x.queries(), before);
  assert.equal((await x.list()).connections[0].state, "paused");
  await pause(false);
  const stale = await version();
  const two = await x.connect(x.b.credential, walletId);
  const count = x.queries();
  await assert.rejects(one.automatic());
  assert.equal(x.queries(), count);
  const disconnect = { action: "disconnect", walletId, version: await version() };
  assert.equal((await x.send(x.outsider.credential, connectionsPath, disconnect)).statusCode, 409);
  assert.equal(
    (await x.send(x.a.credential, connectionsPath, { ...disconnect, version: stale })).statusCode,
    409,
  );
  assert.equal((await x.send(two.grant, connectionsPath, disconnect)).statusCode, 403);
  assert.equal((await x.send(x.a.credential, connectionsPath, disconnect)).statusCode, 200);
  await assert.rejects(two.automatic());
  assert.equal((await x.list()).connections[0].state, "disconnected");
  assert.equal((await x.sync.readLive("a", ["walletEntry"])).rows.length, 1);
  const three = await x.connect(x.b.credential, walletId);
  await x.identity.revoke(x.b.device.id);
  await assert.rejects(three.automatic());
  assert.equal((await x.list()).connections[0].state, "device_revoked");
});

test("the collector can read its import boundary without receiving the owner’s aggregate balances", async (t) => {
  const x = await setup(t);
  const { grant, walletId, approved } = await x.connect(x.a.credential, undefined, "BTC");
  const { identity, connectorId } = approved.payload;
  const lookup = {
    walletId,
    identity,
    connectorId,
    dryRun: true,
    zeroMissing: false,
    holdings: [],
    costTrackedSymbols: ["BTC"],
  };
  const result = await x.send(grant, treasurySyncPath, lookup);
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().collectorBasis[0].symbol, "BTC");
  assert.equal(result.json().costReconciliation, undefined);
  assert.doesNotMatch(result.body, /actualQuantity|averageCost|coveredQuantity/);
  assert.equal(
    (await x.send(grant, treasurySyncPath, { ...lookup, costTrackedSymbols: ["ETH"] })).statusCode,
    403,
  );
});

test("native pause reports never contact the exchange or overwrite last attempt time", async (t) => {
  const x = await setup(t);
  const { grant, walletId } = await x.connect();
  const observed = (await x.list()).connections[0].lastAttemptAt;
  const queries = x.queries();
  for (const localState of ["local_paused", "resuming"] as const) {
    await runSession(
      {
        endpoint,
        automatic: true,
        localState,
        settings: { ...settings, walletId, collectorCredential: grant },
      },
      x.request,
    );
    const row = (await x.list(x.b.credential)).connections[0];
    assert.equal(row.state, localState);
    assert.equal(row.lastAttemptAt, observed);
    assert.equal(x.queries(), queries);
  }
});

test("auto-continuation into a locally paused wallet preserves wallet ID and reports local_paused with the new grant", async (t) => {
  const x = await setup(t);
  const first = await x.connect();
  await runSession(
    { endpoint, automatic: true, localState: "local_paused",
      settings: { ...settings, walletId: first.walletId, collectorCredential: first.grant } },
    x.request,
  );
  assert.equal((await x.list()).connections[0].state, "local_paused");

  // Second setup omits walletId (auto-continuation), commits into the same wallet, then re-reports local_paused with new grant.
  const second = await x.connect(x.a.credential);
  assert.equal(second.walletId, first.walletId);
  assert.notEqual(second.grant, first.grant);
  await runSession(
    { endpoint, automatic: true, localState: "local_paused",
      settings: { ...settings, walletId: second.walletId, collectorCredential: second.grant } },
    x.request,
  );
  assert.equal((await x.list()).connections[0].state, "local_paused");

  // Explicit resume later transitions server state to resuming and allows scheduled collection again.
  await runSession(
    { endpoint, automatic: true, localState: "resuming",
      settings: { ...settings, walletId: second.walletId, collectorCredential: second.grant } },
    x.request,
  );
  assert.equal((await x.list()).connections[0].state, "resuming");
  await second.automatic();
  assert.equal((await x.list()).connections[0].state, "ok");
});

test("unrelated trash purge keeps collection alive, but restored databases require fresh grants", async (t) => {
  const x = await setup(t);
  const { automatic } = await x.connect();
  const entityId = randomUUID();
  for (const action of ["put", "delete"] as const)
    await x.sync.execute("a", x.a.device.id, {
      action,
      entityId,
      entityType: "wallet",
      occurredAt: new Date().toISOString(),
      operationId: randomUUID(),
      baseVersion: action === "put" ? 0 : 1,
      ...(action === "put" ? { data: { name: "tmp", category: "crypto", currency: "CNY" } } : {}),
    });
  await x.store.purgeTrash("a");
  await automatic();
  await x.store.rotateRestoredGeneration();
  await assert.rejects(automatic());
  assert.equal((await x.list()).connections[0].state, "disconnected");
});

test("server rejects duplicate quotes, pre-basis supplements and overspending the same cash twice", async (t) => {
  const x = await setup(t);
  const d = x.a.device.id;
  const at = "2026-01-01T00:00:00.000Z",
    later = "2026-01-02T00:00:00.000Z";
  const put = (
    entityType: "asset" | "wallet" | "walletEntry" | "assetPrice",
    data: Record<string, string>,
  ) => ({
    entityType,
    action: "put" as const,
    entityId: randomUUID(),
    operationId: randomUUID(),
    data,
    occurredAt: later,
    baseVersion: 0,
  });
  const save = (command: ReturnType<typeof put>) => x.sync.execute("a", d, command);
  const wallet = put("wallet", { name: "demo", category: "crypto", currency: "CNY" });
  const coin = put("asset", {
    kind: "crypto",
    name: "coin",
    symbol: "BTC",
    currency: "USD",
    costBasisAt: at,
    costBasisQuantity: "1",
    costBasisAmount: "10",
  });
  const cash = put("asset", { kind: "crypto", name: "cash", symbol: "USDT" });
  for (const row of [wallet, coin, cash]) await save(row);
  await assert.rejects(save(put("asset", { kind: "crypto", name: "two", symbol: "btc" })), /AMBIGUOUS_ASSET/);
  const assetId = coin.entityId,
    walletId = wallet.entityId;
  await save(put("assetPrice", { assetId, price: "10", at }));
  await assert.rejects(save(put("assetPrice", { assetId, price: "12", at })), /INVALID_TIME/);
  const supplement = {
    assetId,
    walletId,
    at,
    quantity: "0",
    costKind: "buy",
    costAmount: "10",
    costQuantity: "1",
    mode: "delta",
  };
  await assert.rejects(save(put("walletEntry", supplement)), /BEFORE_COST_BASIS/);
  await save(put("walletEntry", { walletId, assetId: cash.entityId, quantity: "1000", at, mode: "set" }));
  const buy = () => {
    const common = { walletId, at: later, mode: "delta" };
    const trade = put("walletEntry", {
      ...common,
      assetId,
      quantity: "1",
      costKind: "buy",
      costAmount: "600",
    });
    const payment = put("walletEntry", {
      ...common,
      assetId: cash.entityId,
      quantity: "-600",
      transferPeerId: trade.entityId,
    });
    trade.data.transferPeerId = payment.entityId;
    return x.sync.executeBatch("a", d, {
      operationId: randomUUID(),
      commands: [trade, payment].map(({ operationId, ...member }) => member),
    });
  };
  const result = await Promise.allSettled([buy(), buy()]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(
    result.some((r) => r.status === "rejected" && /INSUFFICIENT_TREASURY_BALANCE/.test(String(r.reason))),
  );
  await assert.rejects(
    save(put("walletEntry", { ...supplement, at: later, costQuantity: "1.00" })),
    /DUPLICATE_COST_ENTRY/,
  );
  assert.equal((await x.sync.readLive("a", ["walletEntry"])).rows.length, 3);
});

const jan1 = "2026-01-01T00:00:00.000Z";
const jan2 = "2026-01-02T00:00:00.000Z";
const jan3 = "2026-01-03T00:00:00.000Z";
const jan4 = "2026-01-04T00:00:00.000Z";

async function settlementLedger() {
  const sync = new SyncService(new MemoryStore(), treasuryRules, () => new Date(jan4));
  const c = client(sync, "owner");
  const { id: walletId } = await c.create("wallet", { name: "Wallet", category: "crypto", currency: "CNY" });
  const { id: assetId } = await c.create("asset", { kind: "crypto", name: "Bitcoin", symbol: "BTC" });
  const { id: cashId } = await c.create("asset", { kind: "crypto", name: "Tether", symbol: "USDT" });
  await c.create("walletEntry", { walletId, assetId, mode: "set", at: jan1, quantity: "10" });
  await c.create("walletEntry", { walletId, assetId: cashId, mode: "set", at: jan1, quantity: "1000" });

  const settle = (at: string, costAmount: string, costKind: "buy" | "sell" = "buy") => {
    const tradeId = randomUUID();
    const cashEntryId = randomUUID();
    const common = { walletId, at, mode: "delta" };
    return sync.executeBatch(c.owner, "device", {
      operationId: randomUUID(),
      commands: [
        c.command("walletEntry", tradeId, 0, {
          ...common, assetId, costAmount, costKind, quantity: costKind === "buy" ? "1" : "-6",
          transferPeerId: cashEntryId,
        }),
        c.command("walletEntry", cashEntryId, 0, {
          ...common, assetId: cashId, quantity: costKind === "buy" ? `-${costAmount}` : costAmount,
          transferPeerId: tradeId,
        }),
      ],
    });
  };
  const rows = async () => (await sync.readLive(c.owner, ["walletEntry"])).rows;
  return { c, walletId, assetId, cashId, settle, rows };
}

test("settlement rolls back both legs when any affected balance goes negative", async (t) => {
  for (const { name, first, second, kind, deposit } of [
    { name: "chronological purchases", first: jan2, second: jan3, kind: "buy", deposit: false },
    { name: "backdated purchase", first: jan3, second: jan2, kind: "buy", deposit: false },
    { name: "backdated purchase with a later deposit", first: jan3, second: jan2, kind: "buy", deposit: true },
    { name: "backdated sale", first: jan3, second: jan2, kind: "sell", deposit: false },
  ] as const) {
    await t.test(name, async () => {
      const { c, walletId, cashId, settle, rows } = await settlementLedger();
      assert.equal((await settle(first, "600", kind)).outcome, "accepted");
      if (deposit)
        await c.create("walletEntry", { walletId, assetId: cashId, mode: "delta", at: jan4, quantity: "500" });
      const before = await rows();
      await assert.rejects(settle(second, "600", kind), { message: "INSUFFICIENT_TREASURY_BALANCE" });
      assert.deepEqual(await rows(), before);
    });
  }
});

test("backdated purchase succeeds when both debits are covered", async () => {
  const { settle } = await settlementLedger();
  assert.equal((await settle(jan3, "400")).outcome, "accepted");
  assert.equal((await settle(jan2, "500")).outcome, "accepted");
});

test("off-ledger purchase leaves wallet cash untouched", async () => {
  const { c, walletId, assetId, cashId, settle, rows } = await settlementLedger();
  assert.equal((await settle(jan3, "600")).outcome, "accepted");
  const cashRows = async () => (await rows()).filter((row) => row.data.assetId === cashId);
  const before = await cashRows();
  await c.create("walletEntry", { walletId, assetId, mode: "delta", at: jan2,
    quantity: "1", costKind: "buy", costAmount: "600" });
  assert.deepEqual(await cashRows(), before);
});
