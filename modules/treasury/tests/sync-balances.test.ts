import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entity, EntityData, EntityType } from "../../../packages/contracts/entities.ts";
import type { TreasurySyncRequest } from "../../../packages/contracts/treasury-sync.ts";
import { planTreasurySync, treasuryCryptoCatalog, treasurySyncQuoteIds } from "../index.ts";

const now = "2026-11-20T12:00:00.000Z";
const earlier = "2026-11-19T12:00:00.000Z";
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const row = <T extends EntityType>(type: T, n: number, data: EntityData<T>, deleted = false): Entity<T> =>
  ({ id: id(n), type, version: 1, data, deleted, updatedAt: earlier });
const wallet = row("wallet", 1, { name: "欧易", category: "crypto", currency: "CNY" });
const other = row("wallet", 2, { ...wallet.data, name: "Other" });
const btc = row("asset", 3, { name: "Bitcoin", symbol: "btc", kind: "crypto", quoteId: "coingecko:bitcoin" });
const eth = row("asset", 4, { name: "Ether", symbol: "ETH", kind: "crypto", manualPrice: "123" });
const sol = row("asset", 5, { name: "Solana", symbol: "SOL", kind: "crypto", manualPrice: "30" });
const entry = (n: number, assetId: string, quantity: string, extra = {}) =>
  row("walletEntry", n, { walletId: wallet.id, assetId, mode: "set", quantity, at: earlier, ...extra });
const existing = {
  wallets: [wallet, other], assets: [btc, eth, sol],
  entries: [
    entry(6, btc.id, "1"), entry(7, btc.id, "0.000000000001", { mode: "delta" }),
    entry(8, eth.id, "0.000000000001"), entry(9, sol.id, "2"),
    entry(10, btc.id, "99", { walletId: other.id }),
    entry(11, eth.id, "3", { walletId: other.id }),
  ],
  prices: [row("assetPrice", 12, { assetId: sol.id, at: earlier, price: "50" })],
};
const empty = { wallets: [], assets: [], entries: [], prices: [] };
const plan = (request: TreasurySyncRequest, rows: Parameters<typeof planTreasurySync>[0]["rows"] = empty,
  quotes?: Map<string, string>) => planTreasurySync({
  request, rows, quotes, now, ids: Array.from({ length: 100 }, (_, i) => id(100 + i)),
});

test("planner reuses live wallet and assets and folds holdings exactly to 12 decimal places", () => {
  const request = { walletName: " 欧易 ", zeroMissing: false, holdings: [
    { symbol: " btc", quantity: "100000000000000001.000000000001" },
    { symbol: "BTC", quantity: "0.000000000002", priceCny: "3" },
  ] };
  const result = plan(request, existing);
  assert.deepEqual(result.response.wallet, { id: wallet.id, name: "欧易", category: "crypto", created: false });
  assert.deepEqual(result.response.applied, [{
    assetId: btc.id, symbol: "BTC", previous: "1.000000000001", after: "100000000000000001.000000000003",
    delta: "100000000000000000.000000000002", priceCny: "3", entryId: id(100),
  }]);
  assert.deepEqual(result.writes, [{ id: id(100), type: "walletEntry", data: {
    walletId: wallet.id, assetId: btc.id, mode: "set", quantity: "100000000000000001.000000000003",
    at: now, reason: "自动同步", unitPrice: "3",
  } }]);
});

test("planner filters sub-yuan dust and tiny updates, includes the exact threshold, and clears absent positions", () => {
  const request = { walletId: wallet.id.toUpperCase(), holdings: [
    { symbol: "BTC", quantity: "1.000000000002" },
    { symbol: "ETH", quantity: "0" },
    { symbol: "SHIB", quantity: "10" },
    { symbol: "USDC", quantity: "0.125" },
    { symbol: "unknown", quantity: "2" },
  ] };
  const result = plan(request, existing, new Map([
    ["coingecko:bitcoin", "100000"], ["coingecko:shiba-inu", "1e-5"], ["coingecko:usd-coin", "8.00000000000009"],
  ]));
  assert.equal(Object.keys(treasuryCryptoCatalog).length, 53);
  assert.deepEqual(result.response.createdAssets.map(({ symbol, name, quoteId }) => [symbol, name, quoteId]), [
    ["USDC", "USDC", "coingecko:usd-coin"], ["UNKNOWN", "UNKNOWN", undefined],
  ]);
  assert.deepEqual(result.response.skipped.map(({ symbol, reason }) => [symbol, reason]), [
    ["BTC", "BELOW_MIN_DELTA"], ["SHIB", "DUST_NEW_ASSET"],
  ]);
  assert.deepEqual(result.response.applied.map(({ symbol, after, zeroed, priceCny }) => [symbol, after, zeroed, priceCny]), [
    ["ETH", "0", true, "123"], ["USDC", "0.125", undefined, "8"],
    ["UNKNOWN", "2", undefined, undefined], ["SOL", "0", true, "50"],
  ]);
  assert.ok(result.writes.every(({ data }) => !("walletId" in data) || data.walletId === wallet.id));
});

test("planner handles existing unheld assets, unknown zeroes, tombstones and dry-run proposals", () => {
  const deleted = { ...eth, deleted: true };
  const request = { walletName: "新钱包", holdings: [
    { symbol: " BTC", quantity: "0.1", priceCny: "2" },
    { symbol: "eth", quantity: "1", priceCny: "2", name: "新标的" },
    { symbol: "NEVER", quantity: "0" },
  ] };
  const rows = { ...existing, assets: [btc, deleted] };
  const { response, writes } = plan({ ...request, dryRun: true }, rows);
  assert.equal(response.wallet.created, true);
  assert.deepEqual(response.skipped.map(({ reason }) => reason), ["BELOW_MIN_DELTA", "UNCHANGED"]);
  assert.deepEqual(response.createdAssets, [{ id: id(101), symbol: "ETH", name: "新标的", quoteId: "coingecko:ethereum" }]);
  assert.deepEqual(writes.find(({ type }) => type === "asset")?.data, {
    symbol: "ETH", name: "新标的", kind: "crypto", quoteId: "coingecko:ethereum", currency: "USD",
  });
  assert.equal(response.applied[0].entryId, undefined);
  assert.equal(Object.hasOwn(response, "revision"), false);
  assert.deepEqual(writes, plan(request, rows).writes);
});

test("planner quotes only symbols without a supplied price and prefers an existing quote identity", () => {
  const rows = { ...existing, assets: [{ ...btc, data: { ...btc.data, quoteId: "coingecko:wrapped-bitcoin" } }] };
  assert.deepEqual(treasurySyncQuoteIds({ walletId: wallet.id, holdings: [
    { symbol: "btc", quantity: "2" }, { symbol: "BTC", quantity: "1" },
    { symbol: "ETH", quantity: "1", priceCny: "3" }, { symbol: "NEW", quantity: "0" },
  ] }, rows), ["coingecko:wrapped-bitcoin"]);
});

test("planner uses normalized crypto symbols as names and resolves CoinGecko quote IDs", () => {
  const coins = [
    ["BTC", "bitcoin"],
    ["ETH", "ethereum"],
    ["USDT", "tether"],
    ["SOL", "solana"],
    ["XAUT", "tether-gold"],
    ["PAXG", "pax-gold"],
    ["FLOKI", "floki"],
    ["MOODENG", "moo-deng"],
    ["BNSOL", "binance-staked-sol"],
    ["WBETH", "wrapped-beacon-eth"],
    ["STETH", "staked-ether"],
    ["BONK", "bonk"],
    ["WIF", "dogwifcoin"],
    ["ENA", "ethena"],
    ["ONDO", "ondo-finance"],
    ["HYPE", "hyperliquid"],
    ["PYUSD", "paypal-usd"],
  ];
  const request = {
    walletName: "新钱包", holdings: coins.map(([symbol]) => ({ symbol: " " + symbol.toLowerCase(), quantity: "1" })),
  };
  assert.deepEqual(treasurySyncQuoteIds(request, empty), coins.map(([, id]) => "coingecko:" + id));
  assert.deepEqual(plan(request).response.createdAssets.map(({ symbol, name, quoteId }) => [symbol, name, quoteId]),
    coins.map(([symbol, id]) => [symbol, symbol, "coingecko:" + id]));
});

test("planner binds plain wallets by ID and uses signed exact CNY amounts", () => {
  const cash = row("wallet", 20, { name: "现金", currency: "CNY", category: "cny" });
  const rows = { ...empty, wallets: [cash], entries: [
    row("walletEntry", 21, { walletId: cash.id, at: earlier, mode: "set", quantity: "5.123456789001" }),
  ] };
  assert.equal(plan({ walletId: cash.id, balance: "5.2" }, rows).response.skipped[0].reason, "BELOW_MIN_DELTA");
  const changed = plan({ walletId: cash.id, balance: "-2.1", reason: "对账" }, rows);
  assert.equal(changed.response.wallet.category, "cny");
  assert.equal(changed.response.applied[0].delta, "-7.223456789001");
  assert.equal(plan({ walletId: cash.id, balance: "0", minDeltaCny: "1000" }, rows).response.applied[0].zeroed, true);
  assert.equal(plan({ walletName: "银行", category: "external", balance: "0" }).response.applied[0].after, "0");
});

test("planner rejects stale writes, ambiguous bindings, conflicting rows and precision overflow", () => {
  assert.throws(() => plan({
    walletId: wallet.id, at: earlier, holdings: [{ symbol: "NEW", quantity: "4" }],
  }, existing), /STALE_TREASURY_SNAPSHOT/);
  assert.throws(() => plan({ walletId: id(99), holdings: [] }, existing), /WALLET_NOT_FOUND/);
  assert.throws(() => plan({ walletName: "欧易", holdings: [] }, {
    ...existing, wallets: [wallet, { ...wallet, id: id(88) }],
  }), /AMBIGUOUS_WALLET/);
  assert.throws(() => plan({ walletId: wallet.id, holdings: [{ symbol: "BTC", quantity: "1" }] }, {
    ...existing, assets: [btc, { ...btc, id: id(88) }],
  }), /AMBIGUOUS_ASSET/);
  assert.throws(() => plan({ walletId: wallet.id, holdings: [
    { symbol: "btc", quantity: "1", priceCny: "1" }, { symbol: "BTC", quantity: "1", priceCny: "2" },
  ] }, existing), /CONFLICTING_HOLDING:priceCny/);
  assert.throws(() => plan({ walletId: wallet.id, holdings: [
    { symbol: "btc", quantity: "999999999999999999" }, { symbol: "BTC", quantity: "1" },
  ] }, existing), /INVALID_DECIMAL:quantity/);
  assert.throws(() => plan({ walletId: wallet.id, category: "stock", holdings: [] }, existing), /WALLET_CATEGORY_MISMATCH/);
});
