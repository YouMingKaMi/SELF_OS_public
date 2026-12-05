import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatDecimal, treasury, treasuryCosts } from "../index.ts";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/treasury-cost-vectors.json", import.meta.url), "utf8")) as {
  name: string; asset: Record<string, string>; actual: Record<string, string>; live: string | null;
  entries: ({ id: string } & Record<string, string>)[]; expected: unknown;
}[];
const row = (id: string, data: Record<string, string>) => ({ id, data, updatedAt: "" });
const decimals = (_: string, value: unknown) => typeof value === "bigint" ? formatDecimal(value, 12) : value;

for (const vector of vectors) {
  test("treasury cost: " + vector.name, () => {
    const assetId = "asset";
    const assets = [row(assetId, vector.asset)];
    const wallets = Object.keys(vector.actual).map((id) => row(id, { category: vector.asset.kind }));
    const entries = vector.entries.map(({ id, ...data }) => row(id, { ...data, assetId, mode: "delta" }));
    const snapshots = Object.entries(vector.actual).map(([walletId, quantity]) => row("snapshot-" + walletId, {
      walletId, assetId, quantity, mode: "set", at: "2026-11-30T00:00:00Z",
    }));
    const report = treasury({ wallets, assets, entries: [...entries, ...snapshots] });
    const cost = treasuryCosts({
      assets, entries, actualQuantities: { [assetId]: report.assets[assetId].quantity },
      livePrices: { [assetId]: vector.live ?? undefined },
    })[assetId];
    assert.deepEqual(JSON.parse(JSON.stringify(cost, decimals)), vector.expected);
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
