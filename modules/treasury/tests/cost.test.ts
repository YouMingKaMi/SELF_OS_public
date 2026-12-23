import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatDecimal, isStablecoinAsset, isStablecoinSymbol, parseDecimal, treasury, treasuryCosts } from "../index.ts";

const vectors = ["fixtures/treasury-cost-vectors.json", "tests/treasury-okx-precision-vectors.json",
  "modules/treasury/tests/cost-usability-vectors.json"].flatMap((path) =>
  JSON.parse(readFileSync(new URL("../../../" + path, import.meta.url), "utf8"))) as {
  name: string; asset: Record<string, string>; actual: Record<string, string>; live: string | null;
  entries: ({ id: string } & Record<string, string>)[]; expected: Record<string, unknown>;
}[];
const row = (id: string, data: Record<string, string>) => ({ id, data, updatedAt: "" });
const decimals = (_: string, value: unknown) => typeof value === "bigint" ? formatDecimal(value, 12) : value;

for (const vector of vectors) {
  test("treasury cost: " + vector.name, () => {
    const assetId = "asset";
    const assets = [row(assetId, vector.asset)];
    const wallets = Object.keys(vector.actual).map((id) => row(id, { category: vector.asset.kind === "fiat" ? "bank" : vector.asset.kind }));
    const entries = vector.entries.map(({ id, ...data }) => row(id, { ...data, assetId, mode: "delta" }));
    const snapshots = Object.entries(vector.actual).map(([walletId, quantity]) => row("snapshot-" + walletId, {
      walletId, assetId, quantity, mode: "set", at: "2026-11-30T00:00:00Z",
    }));
    const report = treasury({ wallets, assets, entries: [...entries, ...snapshots] });
    const { missingSalePrices, hasBasis, oversold, coveredUnrealizedPnl, coveredUnrealizedReturnPct, ...cost } = treasuryCosts({
      assets, entries, actualQuantities: { [assetId]: report.assets[assetId].quantity },
      livePrices: { [assetId]: vector.live ?? undefined },
    })[assetId];
    assert.deepEqual(JSON.parse(JSON.stringify(cost, decimals)), { realizedPnl: null, ...vector.expected });
  });
}

test("cost-only rows never create a balance, a price point or a freedom history point", () => {
  const wallets = [row("wallet", { category: "crypto" })];
  const assets = [row("asset", { kind: "crypto" })];
  const balance = row("balance", {
    walletId: "wallet", assetId: "asset", at: "2026-11-01T00:00:00Z", mode: "set", quantity: "1", unitPrice: "7",
  });
  const cost = row("cost", {
    ...balance.data, at: "2026-11-02T00:00:00Z", mode: "delta", quantity: "0", unitPrice: "777",
    costKind: "buy", costQuantity: "0.01", costAmount: "700",
  });
  assert.deepEqual(treasury({ wallets, assets, entries: [cost] }), treasury({ wallets, assets, entries: [] }));
  const historyOf = { wallets: new Set<string>(), assets: new Set(["asset"]) };
  for (const selection of [undefined, historyOf]) {
    assert.deepEqual(treasury({ wallets, assets, entries: [balance, cost], historyOf: selection }),
      treasury({ wallets, assets, entries: [balance], historyOf: selection }));
  }
});

test("only a valid basis enables automatic replay and an empty basis includes its instant", () => {
  const at = "2026-11-01T00:00:00Z";
  const event = (id: string, fields: Record<string, string>) => row(id, { assetId: "asset", mode: "delta", at, ...fields });
  const entries = [
    event("manual", { quantity: "1", costKind: "buy", costAmount: "20" }),
    event("sell", { at: "2026-11-02T00:00:00Z", quantity: "-1", costKind: "sell" }),
    event("buy", { quantity: "0", costKind: "buy", costQuantity: "1", costAmount: "10", costSourceId: "order" }),
    event("earn", { quantity: "0", costKind: "yield", costQuantity: "1", costAmount: "0", costSourceId: "yield" }),
  ];
  const basis = { costBasisAt: at, costBasisQuantity: "0", costBasisAmount: "0" };
  const replay = (fields: Record<string, string>) => treasuryCosts({
    assets: [row("asset", fields)], entries, actualQuantities: { asset: parseDecimal("2.00000001")! },
    livePrices: { asset: "20" },
  }).asset;
  for (const fields of [{}, { ...basis, costBasisAmount: "1" }, { ...basis, costBasisAt: "invalid" }]) {
    const cost = replay(fields);
    assert.equal(cost.hasBasis, false);
    assert.deepEqual(cost.points.map(({ id }) => id), ["manual", "sell"]);
  }
  const cost = replay(basis);
  assert.equal(cost.hasBasis, true);
  assert.equal(cost.points[0].averageCost, null);
  assert.deepEqual(cost.points.map(({ id }) => id), ["asset", "buy", "earn", "manual", "sell"]);
  assert.equal(cost.status, "unreconciled");
  assert.equal(cost.unrealizedPnl, null);
  assert.equal(cost.coveredUnrealizedPnl, parseDecimal("20"));
  assert.equal(cost.coveredUnrealizedReturnPct, parseDecimal("100"));
  const oversold = replay({ ...basis, costBasisQuantity: "0.5", costBasisAmount: "5" });
  assert.deepEqual(oversold.points.map(({ id }) => id), ["asset", "sell"]);
  assert.equal(oversold.oversold, true);
});

test("an empty cost basis distinguishes zero from even one unit of holding precision", () => {
  const assets = [row("asset", {
    costBasisAt: "2026-11-01T00:00:00Z", costBasisQuantity: "0", costBasisAmount: "0",
  })];
  for (const [actual, status] of [[0n, "reconciled"], [1n, "unreconciled"]] as const) {
    const cost = treasuryCosts({ assets, entries: [], actualQuantities: { asset: actual } }).asset;
    assert.deepEqual([cost.hasBasis, cost.hasCost, cost.status, cost.averageCost], [true, true, status, null]);
  }
});

test("stablecoin replay ignores a historical basis and manual trades", () => {
  for (const symbol of ["usdt", "usdc", "dai", "fdusd", "usde", "pyusd"])
    assert.equal(isStablecoinSymbol(` ${symbol} `), true);
  assert.equal(isStablecoinSymbol("BTC"), false);
  assert.equal(isStablecoinAsset(row("stock", { kind: "stock", symbol: "USDT" })), false);

  const asset = row("asset", { kind: "crypto", symbol: " usdt ", currency: "CNY",
    costBasisAt: "2026-11-01T00:00:00Z", costBasisQuantity: "5", costBasisAmount: "35" });
  assert.equal(isStablecoinAsset(asset), true);
  const trade = { assetId: asset.id, mode: "delta", at: "2026-11-02T00:00:00Z" };
  const entries = [
    row("buy", { ...trade, quantity: "1", costKind: "buy", costAmount: "7" }),
    row("sell", { ...trade, quantity: "-7", costKind: "sell" }),
  ];
  const actual = parseDecimal("2.5")!;
  assert.deepEqual(treasuryCosts({
    assets: [asset], entries, actualQuantities: { asset: actual }, livePrices: { asset: "7" },
  }).asset, {
    currency: "CNY", hasCost: false, hasBasis: false, oversold: false, coveredQuantity: 0n,
    totalCost: 0n, averageCost: null, actualQuantity: actual, unreconciledDelta: actual, status: "none",
    missingSalePrices: 0, realizedPnl: null, unrealizedPnl: null, unrealizedReturnPct: null,
    coveredUnrealizedPnl: null, coveredUnrealizedReturnPct: null,
    points: [],
  });
});

test("CNY gains use the book price and warn about incomplete proceeds", () => {
  const asset = row("a", { kind: "stock", currency: "CNY", manualPrice: "20",
    costBasisAt: "2026-01-01T00:00:00Z", costBasisQuantity: "10", costBasisAmount: "100" });
  const sale = { assetId: "a", mode: "delta", costKind: "sell", quantity: "-1" };
  const entries = [row("x", { ...sale, at: "2026-01-02T00:00:00Z", costAmount: "15" }),
    row("y", { ...sale, at: "2026-01-03T00:00:00Z" })];
  const cost = treasuryCosts({ assets: [asset], entries, actualQuantities: { a: parseDecimal("8")! },
    valuationPrices: { a: parseDecimal("10") } }).a;
  assert.equal(cost.missingSalePrices, 1);
  assert.equal(cost.realizedPnl, parseDecimal("5"));
  assert.equal(cost.unrealizedPnl, 0n);
});
