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
  assert.deepEqual(result.writes, [{ type: "wallet", id: wallet.id, baseVersion: wallet.version,
    data: { syncObservedAt: now, syncName: "欧易" } }, { id: id(100), type: "walletEntry", data: {
    walletId: wallet.id, assetId: btc.id, mode: "set", quantity: "100000000000000001.000000000003",
    at: now, reason: "自动同步", unitPrice: "3",
  } }]);
});

test("a pre-existing future balance cannot block the next real snapshot", () => {
  const future = entry(44, btc.id, "11", { at: "2099-01-01T00:00:00Z" });
  const result = plan({ walletId: wallet.id, holdings: [{ symbol: "BTC", quantity: "2" }], zeroMissing: false },
    { ...existing, entries: [...existing.entries, future] });
  assert.equal(result.response.applied[0].previous, "1.000000000001");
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

test("connector snapshots do not bind or zero fiat positions in the same wallet", () => {
  const cash = row("asset", 20, { name: "Cash", symbol: "USD", kind: "fiat", currency: "USD", quoteId: "fx:USD" });
  const result = plan({ walletId: wallet.id, holdings: [{ symbol: "USD", quantity: "1" }] }, {
    ...empty, wallets: [wallet], assets: [cash], entries: [entry(21, cash.id, "10")],
  });
  assert.equal(result.response.createdAssets[0].symbol, "USD");
  assert.ok(result.response.applied.every(({ assetId }) => assetId !== cash.id));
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

test("OKX records a possible earn gap when the last query is outside the import window", () => {
  const bound = { ...wallet, data: { ...wallet.data, syncAccount: "okx:example",
    syncEarnFrom: "2026-08-01T00:00:00.000Z" } };
  const request = { walletId: wallet.id, connectorId: "okx:example", zeroMissing: false,
    earnWindowStart: "2026-10-20T12:00:00.000Z", holdings: [{ symbol: "BTC", quantity: "1" }] };
  const { writes } = plan(request, { ...existing, wallets: [bound, other] });
  assert.equal(writes.find(w => w.type === "wallet")?.data.syncGapAt, "2026-09-01T00:00:00.000Z");
  assert.throws(() => plan({ ...request, earnWindowStart: "2027-01-01T00:00:00Z" }, existing), /INVALID_TIME/);
});

test("filtered quantities overwrite existing holdings, without creating new dust", () => {
  const {response} = plan({walletId:wallet.id, holdings:[], zeroMissing:false, minDeltaCny:"99999",
    filteredSymbols:["btc","DOGE"], filteredBalances:[{symbol:"BTC",quantity:"0.000001"},{symbol:"DOGE",quantity:"0.1"}]},existing);
  assert.deepEqual(response.applied.map(a=>[a.symbol,a.after]),[["BTC","0.000001"]]);
  assert.equal(response.createdAssets.length,0);
});

test("binding by label cannot take over a nonempty manual wallet", () => {
  assert.throws(()=>plan({walletName:"欧易",connectorId:"okx:test",holdings:[]},existing),/EXPLICIT_WALLET_REQUIRED/);
});

test("a new quoted price can be recorded without inventing a trade", () => {
  const {writes,response}=plan({walletId:wallet.id,holdings:[{symbol:"SOL",quantity:"2",priceCny:"75"}],zeroMissing:false},existing);
  assert.equal(response.applied.length,0);
  assert.equal(writes.filter(w=>w.type==="assetPrice"&&w.data.price==="75").length,1);
  assert.equal(writes.filter(w=>w.type==="walletEntry").length,0);
});
