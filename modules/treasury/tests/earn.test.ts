import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entity } from "../../../packages/contracts/entities.ts";
import { settleEarn } from "../domain/earn.ts";
import { formatDecimal, parseDecimal, planTreasurySync } from "../index.ts";

const base = Date.parse("2025-12-31T15:00:00Z");
const date = (hours: number) => new Date(base + hours * 3600000).toISOString();
const exact = (q: bigint) => formatDecimal(q, 12);
const entry = (
  at: string,
  quantity: string,
  source: string,
  kind: "yield" | "buy" | "sell" = "yield",
): Entity<"walletEntry"> => ({
  id: source,
  type: "walletEntry",
  version: 1,
  deleted: false,
  updatedAt: at,
  data: {
    walletId: "w",
    assetId: "a",
    mode: "delta",
    quantity: "0",
    at,
    costSourceId: source,
    costQuantity: quantity,
    costAmount: "0",
    costKind: kind,
  },
});
const start = {
  asset: "a",
  wallet: "w",
  alias: "demo",
  basis: base,
  at: date(1),
  opening: 1000000000000n,
  closing: 1000000060000n,
  check: {
    symbol: "BTC",
    from: date(0),
    savings: "0.90000006",
    cumulative: "0.00000006",
    reported: "0.00000005",
    tiers: 2,
    subscribed: "0",
    traded: "0",
  },
  entries: [entry(date(0.5), "0.00000005", "okx:earn:demo:BTC:1")],
};

test("365 days of actual credits, daily buys and rolled-over fractions reconcile to an independent integer ledger", () => {
  let previous = start.opening,
    earned = 0n,
    buys = 0n;
  let last: Entity<"walletEntry"> | undefined;
  const sources = new Set<string>();
  for (let i = 1; i <= 365 * 24; i++) {
    const add = i % 2 ? 60000n : 50000n;
    earned += add;
    const purchase = i % 24 === 4 ? 100000000n : 0n;
    buys += purchase;
    const closing = start.opening + earned + buys;
    const entries = last ? [last] : [...start.entries];
    if (purchase)
      entries.push(
        entry(date(i), exact(purchase), "okx:recurring:demo:1:" + i, "buy"),
      );
    const args = {
      ...start,
      at: date(i),
      opening: previous,
      closing,
      entries,
      check: {
        ...start.check,
        from: date(i - 1),
        savings: exact(900000000000n + earned),
        cumulative: exact(earned),
        traded: exact(purchase),
      },
    };
    const result = settleEarn(args);
    assert.ok(result?.source);
    sources.add(result.source);
    last = entry(date(i), result.quantity, result.source);
    previous = closing;
    assert.equal(
      BigInt(result.source.split(":")[5]) + parseDecimal(result.quantity)!,
      earned,
    );
    assert.equal(settleEarn({ ...args, entries: [last] }), null);
  }
  assert.equal(sources.size, 365);
  assert.equal(earned, 481800000n);
  assert.equal(previous, 1000000000000n + 365n * 100000000n + 481800000n);
});

test("missing pages, counter resets, out-of-window, manual movements and ambiguous sales cannot create income", () => {
  assert.equal(settleEarn(start)?.quantity, "0.00000001");
  assert.equal(
    settleEarn({ ...start, closing: start.closing + 500000n }),
    null,
  );
  assert.equal(settleEarn({ ...start, at: date(32 * 24) }), null);
  for (const patch of [
    { incomplete: true },
    { tiers: 0 },
    { cumulative: "0" },
    { traded: "1" },
    { subscribed: "2" },
  ])
    assert.equal(
      settleEarn({ ...start, check: { ...start.check, ...patch } }),
      null,
    );
  const sale = entry(date(0.8), "1", "okx:spot:demo:1", "sell");
  sale.data.walletId = "other";
  assert.equal(
    settleEarn({ ...start, entries: [...start.entries, sale] }),
    null,
  );
  const other = entry(date(0.8), "1", "okx:earn:other:BTC:2");
  other.data.walletId = "other";
  assert.deepEqual(
    settleEarn({ ...start, entries: [...start.entries, other] }),
    settleEarn(start),
  );
  other.data.walletId = "w";
  assert.equal(
    settleEarn({ ...start, entries: [...start.entries, other] }),
    null,
  );
});

test("planner bridges existing interest once, replays the same snapshot, and corrects only the original wallet", () => {
  const w: Entity<"wallet"> = {
    type: "wallet",
    id: "w",
    version: 1,
    updatedAt: date(0),
    deleted: false,
    data: {
      name: "test",
      category: "crypto",
      currency: "CNY",
      syncAccount: "okx:demo",
    },
  };
  const a: Entity<"asset"> = {
    type: "asset",
    id: "a",
    version: 1,
    updatedAt: date(0),
    deleted: false,
    data: {
      name: "test",
      symbol: "BTC",
      kind: "crypto",
      costBasisAt: date(0),
      costBasisQuantity: "1",
      costBasisAmount: "12",
    },
  };
  const opening: Entity<"walletEntry"> = {
    type: "walletEntry",
    id: "opening",
    version: 1,
    updatedAt: date(0),
    deleted: false,
    data: {
      at: date(0),
      walletId: "w",
      assetId: "a",
      mode: "set",
      quantity: "1",
    },
  };
  const rows = {
    wallets: [w],
    assets: [a],
    entries: [opening, ...start.entries],
    prices: [],
  };
  const request = {
    walletId: "w",
    identity: "a".repeat(64),
    connectorId: "okx:demo",
    at: date(1),
    tracking: ["cost:BTC", "spot:BTC"],
    costTrackedSymbols: ["BTC"],
    holdings: [{ symbol: "BTC", quantity: exact(start.closing) }],
    earnChecks: [start.check],
  };
  const plan = () =>
    planTreasurySync({
      rows,
      request,
      now: date(2),
      ids: ["snap"],
      costId: () => "credit",
    });
  const first = plan();
  assert.equal(first.response.costReconciliation?.[0]?.unreconciledDelta, "0");
  for (const write of first.writes) {
    if (write.type === "wallet") Object.assign(w.data, write.data);
    else if (write.type === "walletEntry" && !("baseVersion" in write))
      rows.entries.push({
        ...write,
        version: 1,
        deleted: false,
        updatedAt: date(1),
      });
  }
  assert.equal(rows.entries.length, 4);
  assert.equal(rows.entries[1].data.costQuantity, "0.00000005");
  request.earnChecks = [
    { ...start.check, from: date(1), reported: "0", tiers: 0 },
  ];
  assert.equal(plan().writes.length, 0);
  request.at = date(2);
  request.earnChecks = [
    {
      ...start.check,
      from: date(1),
      cumulative: "0.00000012",
      savings: "0.90000012",
    },
  ];
  request.holdings[0].quantity = "1.00000012";
  const second = plan();
  assert.equal(second.response.costReconciliation?.[0]?.status, "reconciled");
  assert.equal(
    second.writes.filter((w) => w.id === "credit" && "baseVersion" in w).length,
    1,
  );
});
