import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MemoryStore, SyncService } from "../../modules/kernel/server.ts";
import {
  treasuryRules,
  treasuryCosts,
  treasury,
} from "../../modules/treasury/index.ts";
import { syncTreasuryBalances } from "../../services/api/treasury-sync.ts";
import {
  prepareConnection,
  spotEvent,
  verifyExchange,
  type Settings,
} from "../../services/treasury-connectors/managed.ts";
import type { TreasurySyncRequest } from "../../packages/contracts/treasury-sync.ts";

const settings: Settings = {
  provider: "okx",
  apiKey: "sample-key",
  passphrase: "sample-pass",
  secretKey: "sample-secret",
  walletName: "测试",
  costs: "",
  earn: "",
  spot: "",
};
const caller = { owner: "test", device: "first" };
const account = {
  uid: "123456789",
  mainUid: "123456789",
  perm: "read_only",
  acctLv: "1",
};
function mock(amounts: string[], config = account) {
  return async (url: URL) => ({
    code: "0",
    data: url.pathname.endsWith("/config")
      ? [config]
      : url.pathname.endsWith("/balances")
        ? [{ ccy: "BTC", bal: amounts.shift() }]
        : [],
  });
}
test("only verified read-only credentials are accepted and identity is stable across rotations", async () => {
  for (const perm of ["", "read_only,trade", "withdraw"])
    await assert.rejects(
      verifyExchange(settings, mock([], { ...account, perm })),
      /密钥/,
    );
  const previous = await verifyExchange(settings, mock([]));
  const rotated = await verifyExchange(
    { ...settings, apiKey: "new-key" },
    mock([]),
  );
  assert.equal(previous.identity, rotated.identity);
  assert.ok(!JSON.stringify(previous).includes(account.uid));
  await assert.rejects(
    verifyExchange({ ...settings, provider: "binance" }, async () => ({
      enableReading: true,
      enableWithdrawals: false,
      enableSpotAndMarginTrading: false,
      enableFutures: true,
    })),
    /密钥/,
  );
});
test("a transfer in flight never reaches the ledger", async () => {
  await assert.rejects(
    prepareConnection(
      settings,
      async () => {
        throw Error("unexpected post");
      },
      mock(["2", "1"]),
    ),
    /两次余额不同/,
  );
});
test("a confirmed preview is bound to the device, exact data and prior versions", async () => {
  const sync = new SyncService(new MemoryStore(), treasuryRules);
  const post = (req: TreasurySyncRequest) =>
    syncTreasuryBalances(sync, caller, req);
  const preview = await prepareConnection(settings, post, mock(["1", "1"]));
  const { payload } = preview;
  assert.equal(preview.needsReview, true);
  for (const secret of [
    settings.apiKey,
    settings.passphrase,
    settings.secretKey,
    account.uid,
  ])
    assert.ok(!JSON.stringify(preview).includes(secret));
  assert.equal((await sync.readLive(caller.owner, ["wallet"])).rows.length, 0);
  await assert.rejects(post({ ...payload, holdings: [] }), /STALE_SYNC_PLAN/);
  const second = (req: TreasurySyncRequest) =>
    syncTreasuryBalances(sync, { ...caller, device: "second" }, req);
  await assert.rejects(second(payload), /STALE_SYNC_PLAN/);
  const approved = await post(JSON.parse(JSON.stringify(payload)));
  assert.equal(approved.applied.length, 1);
  await assert.rejects(post(payload), /STALE_SYNC_PLAN/);
  const next = {
    ...payload,
    previewHash: undefined,
    at: new Date().toISOString(),
  };
  await assert.rejects(
    post({ ...next, identity: "f".repeat(64) }),
    /IDENTITY_MISMATCH/,
  );
  await assert.rejects(
    post({ ...next, connectorId: "okx:new", walletName: "other" }),
    /IDENTITY_MISMATCH/,
  );
  await assert.rejects(second(next), /STALE_SYNC_PLAN/);
  const transfer = await second({ ...next, dryRun: true });
  await second({ ...next, previewHash: transfer.previewHash });
  await assert.rejects(post(next), /STALE_SYNC_PLAN/);
  const [wallet] = (await sync.readLive(caller.owner, ["wallet"])).rows;
  await sync.execute(caller.owner, caller.device, {
    entityType: "wallet",
    entityId: wallet.id,
    baseVersion: wallet.version,
    operationId: randomUUID(),
    action: "patch",
    occurredAt: next.at,
    data: { syncPaused: true },
  });
  await assert.rejects(second(next), /COLLECTOR_PAUSED/);
});

test("spot net quantities and proceeds distinguish base, quote, rebates and unknown third currency", () => {
  const fill = {
    symbol: "BTC",
    quote: "USDT",
    side: "buy" as const,
    price: "100",
    size: "2",
    fee: "-0.1",
    feeCcy: "BTC",
    time: "1234567890000",
    sourceId: "okx:spot:mock:BTC-USDT:1:1234",
  };
  assert.equal(spotEvent(fill)?.quantity, "1.9");
  assert.equal(spotEvent({ ...fill, side: "sell" })?.quantity, "2.1");
  assert.equal(
    spotEvent({ ...fill, side: "sell", feeCcy: "USDT" })?.amount,
    "199.9",
  );
  assert.equal(spotEvent({ ...fill, feeCcy: "USDT" })?.amount, "200.1");
  assert.equal(
    spotEvent({ ...fill, feeCcy: "USDT", fee: "0.1" })?.amount,
    "199.9",
  );
  assert.equal(spotEvent({ ...fill, feeCcy: "BNB" }), null);
});

test("same instant sales use post-buy cost regardless of random IDs, and cost-only sales leave quantities untouched", () => {
  const at = "2026-01-01T00:00:00.000Z";
  const assets = [
    {
      id: "coin",
      data: {
        kind: "crypto",
        costBasisAt: "2026-02-01T00:00:00Z",
        costBasisQuantity: "99",
        costBasisAmount: "99",
      },
      updatedAt: at,
    },
  ];
  const wallets = [{ id: "w", data: { category: "crypto" }, updatedAt: at }];
  for (const [buy, sell] of [
    ["a", "b"],
    ["b", "a"],
  ]) {
    const data = {
      walletId: "w",
      assetId: "coin",
      at,
      mode: "delta",
      quantity: "0",
    };
    const entries = [
      {
        id: "balance",
        data: { ...data, mode: "set", quantity: "1" },
        updatedAt: at,
      },
      {
        id: buy,
        data: {
          ...data,
          costKind: "buy",
          costQuantity: "2",
          costAmount: "300",
        },
        updatedAt: at,
      },
      {
        id: sell,
        data: {
          ...data,
          costKind: "sell",
          costQuantity: "1",
          costAmount: "180",
        },
        updatedAt: at,
      },
    ];
    const actual = treasury({ wallets, assets, entries, now: at });
    const result = treasuryCosts({
      wallets,
      assets,
      entries,
      now: at,
      actualQuantities: { coin: actual.assets.coin.quantity },
    }).coin;
    assert.equal(actual.assets.coin.quantity, 10n ** 12n);
    assert.equal(result.hasBasis, false);
    assert.equal(result.realizedPnl, 30n * 10n ** 12n);
    assert.equal(result.status, "reconciled");
  }
});

for (const provider of ["okx", "binance"] as const)
  test(
    provider +
      " imports net fills once when a sale and buy leave the balance unchanged",
    async () => {
      const sync = new SyncService(new MemoryStore(), treasuryRules);
      const post = (req: TreasurySyncRequest) =>
        syncTreasuryBalances(sync, caller, req);
      const start = Date.now() - 60000;
      const config = { ...settings, provider, alias: "demo" };
      const request = async (url: URL) => {
        const path = url.pathname;
        if (provider === "binance") {
          if (path.endsWith("apiRestrictions"))
            return {
              enableReading: true,
              enableWithdrawals: false,
              enableSpotAndMarginTrading: false,
            };
          if (path.endsWith("/account"))
            return {
              uid: 12345,
              balances: [{ asset: "BTC", free: "1", locked: "0" }],
            };
          if (path.endsWith("/position")) return { total: 0, rows: [] };
          if (path.endsWith("/myTrades"))
            return [false, true].map((isBuyer, i) => ({
              symbol: "BTCUSDT",
              qty: "1",
              commission: "0",
              commissionAsset: "USDT",
              price: isBuyer ? "120" : "130",
              quoteQty: isBuyer ? "120" : "130",
              time: start + i,
              id: i + 1,
              isBuyer,
            }));
          return [];
        }
        if (path.endsWith("/fills-history"))
          return {
            code: "0",
            data: ["sell", "buy"].map((side, i) => ({
              instId: "BTC-USDT",
              ordId: String(101 + i),
              billId: String(901 + i),
              fillTime: String(start + i),
              fillPx: side === "sell" ? "130" : "120",
              fillSz: "1",
              fee: "0",
              feeCcy: "BTC",
              side,
            })),
          };
        return mock(["1"])(url);
      };
      const seed = await prepareConnection(config, post, request);
      const approved = await post(seed.payload);
      const id = approved.createdAssets[0].id;
      const basis = new Date(start - 1000).toISOString();
      await sync.execute(caller.owner, caller.device, {
        entityType: "asset",
        entityId: id,
        baseVersion: 1,
        operationId: randomUUID(),
        action: "patch",
        occurredAt: basis,
        data: {
          costBasisAt: basis,
          costBasisQuantity: "1",
          costBasisAmount: "100",
        },
      });
      const next = await prepareConnection(
        { ...config, spot: "BTC" },
        post,
        request,
      );
      assert.equal(next.payload.costEvents?.length, 2);
      const written = await post(next.payload);
      assert.equal(written.costReconciliation?.[0].averageCost, "120");
      const duplicate = {
        ...next.payload,
        at: new Date().toISOString(),
        previewHash: undefined,
      };
      if (provider === "okx")
        duplicate.costEvents = [
          ...duplicate.costEvents!,
          {
            ...duplicate.costEvents![1],
            sourceId: "okx:recurring:demo:21:102",
          },
        ];
      await post(duplicate);
      const rows = (await sync.readLive(caller.owner, ["walletEntry"])).rows;
      assert.equal(rows.length, 3);
      assert.equal(
        rows.filter(
          (e) => e.data.costKind === "sell" && e.data.costAmount === "130",
        ).length,
        1,
      );
    },
  );

test("a continuous spot scan crosses the 89-day boundary but a different basis or wallet cannot inherit coverage", async () => {
  const now = Date.now();
  let basis = new Date(now - 88 * 86400000).toISOString();
  let walletId = randomUUID();
  const assetId = randomUUID();
  const post = async () => ({
    dryRun: true,
    wallet: {
      id: walletId,
      name: "测试",
      category: "crypto" as const,
      created: false,
    },
    at: new Date().toISOString(),
    createdAssets: [],
    applied: [],
    skipped: [],
    previewHash: "a".repeat(64),
    costReconciliation: [
      {
        symbol: "BTC",
        assetId,
        costBasisAt: basis,
        status: "reconciled" as const,
        averageCost: "100",
        coveredQuantity: "1",
        actualQuantity: "1",
        walletQuantity: "1",
        unreconciledDelta: "0",
      },
    ],
  });
  const scan = (spotThrough?: Record<string, number>) =>
    prepareConnection(
      { ...settings, spot: "BTC", spotThrough },
      post,
      mock(["1", "1"]),
    );
  const initial = await scan();
  assert.equal(initial.needsReview, false);
  const clock = Date.now;
  try {
    Date.now = () => now + 2 * 86400000;
    assert.equal((await scan()).needsReview, true);
    assert.equal((await scan(initial.spotThrough)).needsReview, false);
    const originalBasis = basis;
    basis = new Date(now - 90 * 86400000).toISOString();
    const changed = await scan(initial.spotThrough);
    assert.equal(changed.needsReview, true);
    assert.deepEqual(changed.spotThrough, {});
    basis = originalBasis;
    walletId = randomUUID();
    assert.equal((await scan(initial.spotThrough)).needsReview, true);
  } finally {
    Date.now = clock;
  }
});
