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
  hasBasis: boolean;
  oversold: boolean;
  coveredQuantity: bigint;
  totalCost: bigint;
  averageCost: bigint | null;
  actualQuantity: bigint;
  unreconciledDelta: bigint;
  status: TreasuryCostStatus;
  /** Original-currency gain from priced sales, or null if unavailable. */
  realizedPnl: bigint | null;
  missingSalePrices: number;
  unrealizedPnl: bigint | null;
  unrealizedReturnPct: bigint | null;
  coveredUnrealizedPnl: bigint | null;
  coveredUnrealizedReturnPct: bigint | null;
  points: TreasuryCostPoint[];
};
export type TreasuryCostInput = {
  assets: readonly Row[];
  entries: readonly Row[];
  wallets?: readonly Row[];
  now?: string;
  actualQuantities: Readonly<Record<string, bigint | undefined>>;
  valuationPrices?: Readonly<Record<string, bigint | null | undefined>>;
  livePrices?: Readonly<Record<string, string | undefined>>;
};

const text = (data: Row["data"], key: string) => typeof data[key] === "string" ? data[key] : "";
const decimal = (data: Row["data"], key: string) => parseDecimal(text(data, key));
const stablecoinSymbols = new Set(["USDT", "USDC", "DAI", "FDUSD", "USDE", "PYUSD"]);

export function isStablecoinSymbol(symbol: string): boolean {
  return stablecoinSymbols.has(symbol.trim().toUpperCase());
}

export function isStablecoinAsset(asset: { data: Record<string, unknown> }): boolean {
  return asset.data.kind === "crypto" && isStablecoinSymbol(text(asset.data, "symbol"));
}

export function skipsCostTracking(asset: { data: Record<string, unknown> }): boolean {
  return asset.data.kind === "fiat" || isStablecoinAsset(asset);
}

export function readCostBasis(data: Row["data"]) {
  const at = text(data, "costBasisAt");
  const time = Date.parse(at);
  const quantity = decimal(data, "costBasisQuantity");
  const amount = decimal(data, "costBasisAmount");
  if (!/T.*(Z|[+-]\d{2}:\d{2})$/.test(at) || !Number.isFinite(time) ||
      quantity === null || quantity < 0n || amount === null || amount < 0n ||
      (quantity === 0n && amount !== 0n)) return null;
  return { at, time, quantity, amount };
}

export function isWithinCostBasis(basis: NonNullable<ReturnType<typeof readCostBasis>>, time: number) {
  return time > basis.time || (time === basis.time && basis.quantity === 0n);
}

/** Replays original-currency cost. All decimal outputs are scaled by 10^12 and truncated toward zero. */
export function treasuryCosts(input: TreasuryCostInput): Record<string, TreasuryCost> {
  const wallets = input.wallets?.filter(row => !row.deleted);
  const live = wallets && new Set(wallets.map(row => row.id));
  const pending = new Set(wallets?.flatMap(({ data }) => Array.isArray(data.syncUnverified) ? data.syncUnverified : []));
  const until = input.now ? Date.parse(input.now) : Infinity;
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
    if (time > until || (live && !live.has(text(data, "walletId")))) continue;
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
    const skipCost = skipsCostTracking(asset);
    const start = skipCost ? null : readCostBasis(data);
    const basis = start && start.time <= until ? start : null;
    const points: TreasuryCostPoint[] = [];
    let hasCost = basis !== null, oversold = false;
    let quantity = 0n, total = 0n;
    // Keep the pre-sale ratio through consecutive sales, so truncation cannot move the average.
    let anchorQuantity = 0n, anchorCost = 0n;
    let average: bigint | null = null;
    let realizedPnl: bigint | null = null;
    let missingSalePrices = 0;
    const resetAverage = () => {
      anchorQuantity = quantity;
      anchorCost = total;
      average = quantity > 0n ? total * SCALE / quantity : null;
    };

    if (basis) {
      quantity = basis.quantity;
      total = basis.amount;
      resetAverage();
      points.push({ id: asset.id, at: basis.at, kind: "basis", averageCost: average });
    }

    const ordered = skipCost ? [] : events.get(asset.id) ?? [];
    ordered.sort((a, b) => a.time - b.time || Number(a.row.data.costKind === "sell") - Number(b.row.data.costKind === "sell") || (a.row.id < b.row.id ? -1 : Number(a.row.id > b.row.id)));
    for (const { row, at, time } of ordered) {
      const source = text(row.data, "costSourceId").trim();
      const automatic = Boolean(source);
      if (basis ? !isWithinCostBasis(basis, time) : automatic) continue;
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
      } else if (kind === "yield" && (automatic ? pure : !pure && delta > 0n) && decimal(row.data, "costAmount") === 0n) {
        quantity += q;
        resetAverage();
      } else if (kind === "sell" && (pure || delta < 0n)) {
        const previousCost = total;
        if (q >= quantity) {
          if (q > quantity) oversold = true;
          quantity = total = 0n;
          resetAverage();
        } else {
          quantity -= q;
          total = anchorCost * quantity / anchorQuantity;
        }
        const proceeds = decimal(row.data, "costAmount");
        if (proceeds === null || proceeds < 0n) missingSalePrices++;
        if (!oversold && proceeds !== null && proceeds >= 0n)
          realizedPnl = (realizedPnl ?? 0n) + proceeds - (previousCost - total);
      } else continue;
      hasCost = true;
      points.push({ id: row.id, at, kind, averageCost: average });
    }

    const actualQuantity = input.actualQuantities[asset.id] ?? 0n;
    const unreconciledDelta = actualQuantity - quantity;
    const tolerance = 10n;
    const quantityMismatch = (quantity === 0n && actualQuantity > 0n) ||
      unreconciledDelta < -tolerance || unreconciledDelta > tolerance;
    const unverified = data.kind === "crypto" && pending.has(text(data, "symbol").trim().toUpperCase());
    const status = unverified || oversold || (hasCost && quantityMismatch)
      ? "unreconciled" : hasCost ? "reconciled" : "none";
    const price = currency === "CNY" && input.valuationPrices ? input.valuationPrices[asset.id] ?? null
      : parseQuote(input.livePrices?.[asset.id] ?? "") ?? (currency === "CNY" ? decimal(data, "manualPrice") : null);
    const gain = status === "reconciled" && quantity > 0n && price !== null && price >= 0n
      ? actualQuantity * price - total * SCALE : null;
    const coveredGain = !oversold && quantity > 0n && price !== null && price >= 0n
      ? quantity * price - total * SCALE : null;
    costs[asset.id] = {
      currency, hasCost, hasBasis: basis !== null, oversold,
      coveredQuantity: quantity, totalCost: total, averageCost: average, actualQuantity,
      unreconciledDelta, status, missingSalePrices, realizedPnl: oversold ? null : realizedPnl,
      unrealizedPnl: gain === null ? null : gain / SCALE,
      unrealizedReturnPct: gain === null || total === 0n ? null : gain * 100n / total,
      coveredUnrealizedPnl: coveredGain === null ? null : coveredGain / SCALE,
      coveredUnrealizedReturnPct: coveredGain === null || total === 0n ? null : coveredGain * 100n / total,
      points,
    };
  }
  return costs;
}
