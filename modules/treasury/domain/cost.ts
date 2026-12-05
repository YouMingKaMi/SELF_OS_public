import { isCostOnlyEntry, parseDecimal, parseQuote, SCALE } from "./holdings.ts";
export { isCostOnlyEntry } from "./holdings.ts";

type Row = { id: string; data: Record<string, unknown>; deleted?: boolean; version?: number; updatedAt: string };
export type TreasuryCostKind = "basis" | "buy" | "sell" | "yield";
export type TreasuryCostStatus = "none" | "reconciled" | "unreconciled";
export type TreasuryCostPoint = {
  id: string;
  at: string;
  kind: TreasuryCostKind;
  averageCost: bigint | null;
};
export type TreasuryCost = {
  currency: string;
  hasCost: boolean;
  coveredQuantity: bigint;
  totalCost: bigint;
  averageCost: bigint | null;
  actualQuantity: bigint;
  unreconciledDelta: bigint;
  status: TreasuryCostStatus;
  unrealizedPnl: bigint | null;
  unrealizedReturnPct: bigint | null;
  points: TreasuryCostPoint[];
};
export type TreasuryCostInput = {
  assets: readonly Row[];
  entries: readonly Row[];
  actualQuantities: Readonly<Record<string, bigint | undefined>>;
  livePrices?: Readonly<Record<string, string | undefined>>;
};

const text = (data: Row["data"], key: string) => typeof data[key] === "string" ? data[key] : "";
const decimal = (data: Row["data"], key: string) => parseDecimal(text(data, key));

/** Replays original-currency cost. All decimal outputs are scaled by 10^12 and truncated toward zero. */
export function treasuryCosts(input: TreasuryCostInput): Record<string, TreasuryCost> {
  const unique = new Map<string, Row>();
  for (const row of input.entries) {
    const previous = unique.get(row.id);
    const version = row.version ?? 0, previousVersion = previous?.version ?? 0;
    if (!previous || version > previousVersion || (version === previousVersion && row.updatedAt >= previous.updatedAt))
      unique.set(row.id, row);
  }
  const events = new Map<string, { row: Row; at: string; time: number }[]>();
  for (const row of unique.values()) {
    const { data } = row;
    const assetId = text(data, "assetId");
    const at = text(data, "at");
    const time = Date.parse(at);
    if (row.deleted || data.mode !== "delta" || !data.costKind || !assetId || !Number.isFinite(time)) continue;
    const group = events.get(assetId) ?? [];
    group.push({ row, at, time });
    events.set(assetId, group);
  }

  const costs: Record<string, TreasuryCost> = {};
  for (const asset of input.assets) {
    if (asset.deleted) continue;
    const { data } = asset;
    const currency = text(data, "currency") || (data.kind === "crypto" ? "USD" : "CNY");
    const basisAt = text(data, "costBasisAt");
    const basisQuantity = decimal(data, "costBasisQuantity");
    const basisAmount = decimal(data, "costBasisAmount");
    const basisTime = Date.parse(basisAt);
    const points: TreasuryCostPoint[] = [];
    let hasCost = false, oversold = false;
    let quantity = 0n, total = 0n;
    // Keep the pre-sale ratio through consecutive sales, so truncation cannot move the average.
    let anchorQuantity = 0n, anchorCost = 0n;
    let average: bigint | null = null;
    const resetAverage = () => {
      anchorQuantity = quantity;
      anchorCost = total;
      average = quantity > 0n ? total * SCALE / quantity : null;
    };

    if (Number.isFinite(basisTime) && basisQuantity !== null && basisQuantity > 0n &&
        basisAmount !== null && basisAmount >= 0n) {
      hasCost = true;
      quantity = basisQuantity;
      total = basisAmount;
      resetAverage();
      points.push({ id: asset.id, at: basisAt, kind: "basis", averageCost: average });
    }

    const ordered = events.get(asset.id) ?? [];
    ordered.sort((a, b) => a.time - b.time || (a.row.id < b.row.id ? -1 : Number(a.row.id > b.row.id)));
    for (const { row, at, time } of ordered) {
      if (points[0]?.kind === "basis" && time <= basisTime) continue;
      const kind = row.data.costKind;
      const delta = decimal(row.data, "quantity");
      const pure = isCostOnlyEntry(row);
      if (delta === null) continue;
      const q = decimal(row.data, "costQuantity") ?? (pure ? 0n : delta < 0n ? -delta : delta);
      if (q <= 0n) continue;
      if (kind === "buy" && (pure || delta > 0n)) {
        const amount = decimal(row.data, "costAmount");
        if (amount === null || amount < 0n) continue;
        quantity += q;
        total += amount;
        resetAverage();
      } else if (kind === "yield" && pure && decimal(row.data, "costAmount") === 0n) {
        quantity += q;
        resetAverage();
      } else if (kind === "sell" && delta < 0n) {
        if (q >= quantity) {
          if (q > quantity) oversold = true;
          quantity = total = 0n;
          resetAverage();
        } else {
          quantity -= q;
          total = anchorCost * quantity / anchorQuantity;
        }
      } else continue;
      hasCost = true;
      points.push({ id: row.id, at, kind, averageCost: average });
    }

    const actualQuantity = input.actualQuantities[asset.id] ?? 0n;
    const unreconciledDelta = actualQuantity - quantity;
    const status = oversold || (hasCost && (unreconciledDelta < -10n || unreconciledDelta > 10n))
      ? "unreconciled" : hasCost ? "reconciled" : "none";
    const price = parseQuote(input.livePrices?.[asset.id] ?? "");
    const gain = status === "reconciled" && quantity > 0n && price !== null && price >= 0n
      ? actualQuantity * price - total * SCALE : null;
    costs[asset.id] = {
      currency, hasCost, coveredQuantity: quantity, totalCost: total, averageCost: average, actualQuantity,
      unreconciledDelta, status, unrealizedPnl: gain === null ? null : gain / SCALE,
      unrealizedReturnPct: gain === null || total === 0n ? null : gain * 100n / total,
      points,
    };
  }
  return costs;
}
