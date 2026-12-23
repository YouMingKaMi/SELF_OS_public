import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import type { AnyEntity } from "../../packages/contracts/entities.ts";
import { isStablecoinAsset, treasuryCosts } from "../../modules/treasury/index.ts";

// Load the real formatting helpers without starting the browser data layer.
const shared = new URL("../../apps/web/src/ui/shared.tsx", import.meta.url).href;
const entities = new URL("../../apps/web/src/data/entities.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (result.url !== entities) return result;
    return {
      shortCircuit: true,
      url: "data:text/javascript,export const put = null, remove = null, saveEdit = null;",
    };
  },
  load(url, context, next) {
    if (url !== shared) return next(url, context);
    const source = readFileSync(new URL(url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: "shared.tsx",
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
const { formatQuantity, formatSignedQty, buildEarnYieldSummary, costCurvePoints, formatCostDate, isMicroSyncFlowEntry } =
  await import("../../apps/web/src/features/treasury-cost-ui.ts").finally(() => hooks.deregister());

const at = "2026-11-10T12:00:00Z";
function entity(id: string, type: AnyEntity["type"], data: AnyEntity["data"]): AnyEntity {
  return { id, type, data, deleted: false, version: 1, updatedAt: at };
}
const stablecoin = entity("usdt", "asset", { kind: "crypto", symbol: "usdt" });
const bitcoin = entity("btc", "asset", { kind: "crypto", symbol: "BTC" });

test("stablecoin detection checks the normalized symbol and asset kind", () => {
  assert.equal(isStablecoinAsset(stablecoin), true);
  assert.equal(isStablecoinAsset(bitcoin), false);
  assert.equal(isStablecoinAsset({ data: { kind: "fiat", symbol: "USDT" } }), false);
});

test("stablecoin Earn includes synced yield even when cost replay has no points", () => {
  const costs = treasuryCosts({ assets: [stablecoin, bitcoin], entries: [], actualQuantities: {} });
  assert.deepEqual(costs[stablecoin.id].points, []);
  const yieldEntry = entity("yield", "walletEntry", {
    assetId: stablecoin.id, at, mode: "delta", quantity: "0",
    costKind: "yield", costQuantity: "0.25", costAmount: "0", costSourceId: "earn-1",
  });
  const summary = buildEarnYieldSummary(stablecoin, [yieldEntry], costs[stablecoin.id]);
  assert.equal(summary.totalCount, 1);
  assert.equal(summary.totalQuantity, 250_000_000_000n);
  assert.equal(summary.days.length, 1);
  const bitcoinYield = { ...yieldEntry, data: { ...yieldEntry.data, assetId: bitcoin.id } };
  assert.equal(buildEarnYieldSummary(bitcoin, [bitcoinYield], costs[bitcoin.id]).totalCount, 0);
});

test("micro-sync filtering hides small ticks and retains opening and closing positions", () => {
  const entry = entity("sync", "walletEntry", {
    assetId: stablecoin.id, mode: "set", unitPrice: "7",
  });
  const quantity = 100_000_000_000n;
  assert.equal(isMicroSyncFlowEntry(entry, { previous: quantity, after: quantity + 1n, delta: 1n }), true);
  assert.equal(isMicroSyncFlowEntry(entry, { previous: 0n, after: quantity, delta: quantity }), false);
  assert.equal(isMicroSyncFlowEntry(entry, { previous: null, after: quantity, delta: null }), false);
  assert.equal(isMicroSyncFlowEntry(entry, { previous: quantity, after: 0n, delta: -quantity }), false);
});

test("cost curve, earn days and history labels share Shanghai midnight regardless of client zone", () => {
  const instants = [
    "2026-12-31T15:59:59Z", "2026-12-31T16:00:01Z", "2027-01-01T09:00:00+08:00",
    "2027-01-01T10:00:00+08:00", "2027-01-01T02:01:00Z",
  ];
  const entries = instants.map((at, i) => entity("e" + i, "walletEntry", {
    assetId: stablecoin.id, at, mode: "delta", quantity: "0",
    costKind: "yield", costQuantity: "0.1", costAmount: "0", costSourceId: "yield-" + i,
  }));
  const cost = treasuryCosts({ assets: [stablecoin], entries: [], actualQuantities: {} })[stablecoin.id];
  const days = buildEarnYieldSummary(stablecoin, entries, cost).days;
  assert.deepEqual(days.map(({ dayKey, count, dateIso }) => [dayKey, count, dateIso]), [
    ["2027-01-01", 4, instants[4]], ["2026-12-31", 1, instants[0]],
  ]);
  const curve = costCurvePoints({ ...cost, points: instants.map((at, i) => ({
    id: String(i), kind: i === 3 ? "buy" : "yield", at, averageCost: 1n,
  })) });
  assert.deepEqual(curve.map(p => p.x), [instants[0], instants[2], instants[3], instants[4]]);
  assert.match(curve[1].label!, /09:00$/);
  assert.match(formatCostDate(instants[1], { includeTime: true }), /01\/01 00:00$/);
});

test("treasury reconciliation displays both quantities and their exact signed difference", () => {
  assert.equal(formatQuantity(123456789012345678901234567890n), "123,456,789,012,345,678.90123456789");
  assert.equal(formatQuantity(12345999999n), "0.012345999999");
  assert.equal(formatQuantity(12346000000n), "0.012346");
  assert.equal(formatSignedQty(1n), "+0.000000000001");
  assert.equal(formatSignedQty(-37520n), "−0.00000003752");
  assert.equal(formatSignedQty(0n), "0");
  assert.equal(formatQuantity(null), "未知");
});
