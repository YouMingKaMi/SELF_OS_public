import type { AnyEntity, Entity, EntityData } from "../../../packages/contracts/entities.ts";
import { quoteIdPattern } from "../../../packages/contracts/quotes.ts";
import { treasuryCostSourcePattern, treasuryEarnSourcePattern, treasurySyncDefaults, type TreasurySyncHolding, type TreasurySyncRequest,
  type TreasurySyncResponse } from "../../../packages/contracts/treasury-sync.ts";
import { treasuryCosts } from "./cost.ts";
import { isCostOnlyEntry, formatDecimal, parseDecimal, parseQuote, SCALE, treasury } from "./holdings.ts";

const coins = {
  BTC: ["Bitcoin", "bitcoin"],
  ETH: ["Ethereum", "ethereum"],
  USDT: ["Tether", "tether"],
  USDC: ["USD Coin", "usd-coin"],
  BNB: ["BNB", "binancecoin"],
  SOL: ["Solana", "solana"],
  OKB: ["OKB", "okb"],
  XRP: ["XRP", "ripple"],
  DOGE: ["Dogecoin", "dogecoin"],
  ADA: ["Cardano", "cardano"],
  TRX: ["TRON", "tron"],
  TON: ["Toncoin", "the-open-network"],
  SUI: ["Sui", "sui"],
  AVAX: ["Avalanche", "avalanche-2"],
  LINK: ["Chainlink", "chainlink"],
  DOT: ["Polkadot", "polkadot"],
  UNI: ["Uniswap", "uniswap"],
  LTC: ["Litecoin", "litecoin"],
  BCH: ["Bitcoin Cash", "bitcoin-cash"],
  SHIB: ["Shiba Inu", "shiba-inu"],
  ARB: ["Arbitrum", "arbitrum"],
  OP: ["Optimism", "optimism"],
  NEAR: ["NEAR Protocol", "near"],
  APT: ["Aptos", "aptos"],
  AAVE: ["Aave", "aave"],
  MKR: ["Maker", "maker"],
  PEPE: ["Pepe", "pepe"],
  WLD: ["Worldcoin", "worldcoin-wld"],
  FDUSD: ["First Digital USD", "first-digital-usd"],
  USDE: ["Ethena USDe", "ethena-usde"],
  DAI: ["Dai", "dai"],
  MATIC: ["Polygon (MATIC)", "matic-network"],
  POL: ["Polygon (POL)", "polygon-ecosystem-token"],
  ATOM: ["Cosmos", "cosmos"],
  XLM: ["Stellar", "stellar"],
  HBAR: ["Hedera", "hedera-hashgraph"],
  FIL: ["Filecoin", "filecoin"],
  ETC: ["Ethereum Classic", "ethereum-classic"],
  WBTC: ["Wrapped Bitcoin", "wrapped-bitcoin"],
  BGB: ["Bitget Token", "bitget-token"],
  XAUT: ["Tether Gold", "tether-gold"],
  PAXG: ["PAX Gold", "pax-gold"],
  FLOKI: ["FLOKI", "floki"],
  MOODENG: ["Moo Deng", "moo-deng"],
  BNSOL: ["Binance Staked SOL", "binance-staked-sol"],
  WBETH: ["Wrapped Beacon ETH", "wrapped-beacon-eth"],
  STETH: ["Lido Staked ETH", "staked-ether"],
  BONK: ["Bonk", "bonk"],
  WIF: ["dogwifhat", "dogwifcoin"],
  ENA: ["Ethena", "ethena"],
  ONDO: ["Ondo", "ondo-finance"],
  HYPE: ["Hyperliquid", "hyperliquid"],
  PYUSD: ["PayPal USD", "paypal-usd"],
} as const;
export const treasuryCryptoCatalog = Object.freeze(Object.fromEntries(
  Object.entries(coins).map(([symbol, [name, id]]) => [
    symbol, Object.freeze({ name, quoteId: "coingecko:" + id, currency: "USD" as const }),
  ]),
));

type TreasuryRows = {
  wallets: Entity<"wallet">[];
  assets: Entity<"asset">[];
  entries: Entity<"walletEntry">[];
  prices: Entity<"assetPrice">[];
};
export function treasurySyncRows(rows: readonly AnyEntity[]): TreasuryRows {
  const result: TreasuryRows = { wallets: [], assets: [], entries: [], prices: [] };
  for (const row of rows) {
    if (row.deleted) continue;
    // AnyEntity carries separately widened type and data fields on the storage boundary.
    switch (row.type) {
      case "wallet": result.wallets.push(row as Entity<"wallet">); break;
      case "asset": result.assets.push(row as Entity<"asset">); break;
      case "walletEntry": result.entries.push(row as Entity<"walletEntry">); break;
      case "assetPrice": result.prices.push(row as Entity<"assetPrice">); break;
    }
  }
  return result;
}

type PlannedWrite = {
  [T in "wallet" | "asset" | "walletEntry"]: { type: T; id: string; data: EntityData<T> };
}["wallet" | "asset" | "walletEntry"];
const validQuoteId = new RegExp(quoteIdPattern);
const validCostSourceId = new RegExp(treasuryCostSourcePattern);
const validEarnSourceId = new RegExp(treasuryEarnSourcePattern);
const normalizedSymbol = (symbol: string) => symbol.trim().toUpperCase();
const exact = (amount: bigint) => formatDecimal(amount, 12);
const magnitude = (amount: bigint) => amount < 0n ? -amount : amount;

function amount(value: string, field: string, signed = false) {
  const parsed = parseDecimal(value);
  if (parsed === null || (!signed && parsed < 0n)) throw new Error("INVALID_DECIMAL:" + field);
  return parsed;
}

function catalogCoin(symbol: string, kind: string) {
  return kind === "crypto" && Object.hasOwn(treasuryCryptoCatalog, symbol)
    ? treasuryCryptoCatalog[symbol] : undefined;
}

type FoldedHolding = Omit<TreasurySyncHolding, "quantity" | "priceCny"> & {
  quantity: bigint; priceCny?: bigint; asset?: Entity<"asset">;
};

function prepare(request: TreasurySyncRequest, rows: TreasuryRows) {
  const name = request.walletName?.trim();
  const category = request.category ?? treasurySyncDefaults.category;
  const wallets = rows.wallets.filter((row) => !row.deleted && (request.walletId
    ? row.id === request.walletId.toLowerCase()
    : row.data.category === category && row.data.name === name));
  if (wallets.length > 1) throw new Error("AMBIGUOUS_WALLET");
  const wallet: Entity<"wallet"> | undefined = wallets.at(0);
  if (request.walletId && !wallet) throw new Error("WALLET_NOT_FOUND");
  if (!wallet && !name) throw new Error("REQUIRED:walletName");
  if (wallet && request.category !== undefined && request.category !== wallet.data.category)
    throw new Error("WALLET_CATEGORY_MISMATCH");

  const resolvedCategory = wallet?.data.category ?? category;
  const grouped = resolvedCategory === "crypto" || resolvedCategory === "stock";
  if (grouped && (request.holdings === undefined || request.balance !== undefined))
    throw new Error("INVALID_FIELD:holdings");
  if (!grouped && (request.balance === undefined || request.holdings !== undefined))
    throw new Error("INVALID_FIELD:balance");

  const holdings = new Map<string, FoldedHolding>();
  for (const holding of request.holdings ?? []) {
    const symbol = normalizedSymbol(holding.symbol);
    if (!symbol || symbol.length > 32) throw new Error("INVALID_FIELD:symbol");
    if (holding.kind && holding.kind !== resolvedCategory) throw new Error("INVALID_FIELD:kind");
    const prior = holdings.get(symbol);
    const quantity = amount(holding.quantity, "quantity") + (prior?.quantity ?? 0n);
    if (parseDecimal(exact(quantity)) === null) throw new Error("INVALID_DECIMAL:quantity");
    const price = holding.priceCny === undefined ? undefined : amount(holding.priceCny, "priceCny");
    if (price !== undefined && prior?.priceCny !== undefined && price !== prior.priceCny)
      throw new Error("CONFLICTING_HOLDING:priceCny");
    if (holding.quoteId && !validQuoteId.test(holding.quoteId)) throw new Error("INVALID_FIELD:quoteId");
    if (holding.quoteId && prior?.quoteId && holding.quoteId !== prior.quoteId)
      throw new Error("CONFLICTING_HOLDING:quoteId");
    holdings.set(symbol, {
      symbol, quantity, name: prior?.name ?? holding.name?.trim(),
      quoteId: prior?.quoteId ?? holding.quoteId, priceCny: prior?.priceCny ?? price,
    });
  }

  const tracked = new Map<string, Entity<"asset"> | undefined>();
  const unverified = new Set((request.costUnverifiedSymbols ?? []).map(normalizedSymbol));
  for (const value of request.costTrackedSymbols ?? []) {
    const symbol = normalizedSymbol(value);
    if (!symbol || resolvedCategory !== "crypto") throw new Error("INVALID_FIELD:costTrackedSymbols");
    tracked.set(symbol, undefined);
  }
  for (const { symbol } of [...(request.costEvents ?? []), ...(request.earnYields ?? [])]) {
    if (!tracked.has(normalizedSymbol(symbol)) || !holdings.has(normalizedSymbol(symbol)))
      throw new Error("INVALID_FIELD:costEvents");
  }
  for (const symbol of unverified) {
    if (!tracked.has(symbol) || !holdings.has(symbol)) throw new Error("INVALID_FIELD:costUnverifiedSymbols");
  }
  // The CLI reads the baseline with the same wallet/asset binding in an empty dry run.
  const basisLookup = request.dryRun && request.zeroMissing === false && holdings.size === 0;
  if (!basisLookup && [...tracked.keys()].some((symbol) => !holdings.has(symbol)))
    throw new Error("INVALID_FIELD:costTrackedSymbols");

  for (const asset of rows.assets) {
    if (asset.deleted || asset.data.kind !== resolvedCategory) continue;
    const symbol = normalizedSymbol(asset.data.symbol ?? "");
    if (tracked.has(symbol)) {
      if (tracked.get(symbol)) throw new Error("AMBIGUOUS_ASSET");
      tracked.set(symbol, asset);
    }
    const holding = holdings.get(symbol);
    if (!holding) continue;
    if (holding.asset) throw new Error("AMBIGUOUS_ASSET");
    holding.asset = asset;
  }
  for (const holding of holdings.values()) {
    const existing = holding.asset?.data.quoteId;
    if (existing && validQuoteId.test(existing)) {
      if (holding.quoteId && holding.quoteId !== existing) throw new Error("ASSET_QUOTE_MISMATCH");
      holding.quoteId = existing;
    }
    holding.quoteId ??= catalogCoin(holding.symbol, resolvedCategory)?.quoteId;
  }
  return { wallet, name, category: resolvedCategory, holdings, tracked, unverified };
}

export function treasurySyncQuoteIds(request: TreasurySyncRequest, rows: TreasuryRows) {
  const { holdings } = prepare(request, rows);
  return [...new Set([...holdings.values()].flatMap((holding) =>
    (holding.quantity > 0n || holding.asset) && holding.priceCny === undefined && holding.quoteId ? [holding.quoteId] : []))];
}

function marketPrice(value: string | undefined) {
  if (value === undefined) return null;
  const price = parseQuote(value);
  return price !== null && price >= 0n ? price : null;
}

/** Construct the response and ordered entity creates. All clock, quote, and ID inputs are supplied by the caller. */
export function planTreasurySync(input: {
  request: TreasurySyncRequest; rows: TreasuryRows; now: string; ids: readonly string[];
  quotes?: ReadonlyMap<string, string>;
  costId?: (sourceId: string) => string;
}): { response: TreasurySyncResponse; writes: PlannedWrite[] } {
  const { request, rows, now, ids, quotes } = input;
  const { wallet, name, category, holdings, tracked, unverified } = prepare(request, rows);
  const instant = Date.parse(request.at ?? now);
  if (!Number.isFinite(instant)) throw new Error("INVALID_TIME:at");
  if (instant > Date.parse(now)) throw new Error("FUTURE_TREASURY_SNAPSHOT");
  const at = new Date(instant).toISOString();
  const minimum = amount(request.minDeltaCny ?? treasurySyncDefaults.minDeltaCny, "minDeltaCny") * SCALE;
  const reason = request.reason ?? treasurySyncDefaults.reason;
  let nextId = 0;
  const takeId = () => {
    const id = ids[nextId++];
    if (!id) throw new Error("Treasury sync ran out of IDs");
    return id;
  };
  const walletId = wallet?.id ?? takeId();
  const walletName = wallet?.data.name ?? name!;
  const response: TreasurySyncResponse = {
    dryRun: request.dryRun ?? treasurySyncDefaults.dryRun,
    wallet: { id: walletId, name: walletName, category, created: !wallet }, at,
    createdAssets: [], applied: [], skipped: [],
  };
  const writes: PlannedWrite[] = [];
  if (!wallet) writes.push({ type: "wallet", id: walletId, data: {
    name: walletName, category, currency: request.currency?.trim() ?? treasurySyncDefaults.currency,
  } });

  const report = treasury(rows);
  const balances: PlannedWrite[] = tracked.size ? [] : writes;
  let latest = -Infinity;
  for (const entry of rows.entries) {
    if (!entry.deleted && !isCostOnlyEntry(entry) && entry.data.walletId === walletId) {
      const entryAt = Date.parse(entry.data.at);
      if (entryAt > latest) latest = entryAt;
    }
  }

  const append = (previous: bigint | null, after: bigint, price: bigint | null, assetId?: string, symbol?: string) => {
    // Reject stale snapshots for the whole wallet, including newly seen symbols.
    if (instant <= latest) throw new Error("STALE_TREASURY_SNAPSHOT");
    const id = takeId();
    const quantity = exact(after);
    const priceCny = price === null ? undefined : exact(price);
    balances.push({ type: "walletEntry", id, data: {
      walletId, ...(assetId ? { assetId } : {}), mode: "set", quantity, at, reason,
      ...(priceCny !== undefined ? { unitPrice: priceCny } : {}),
    } });
    response.applied.push({
      ...(assetId ? { assetId } : {}), ...(symbol ? { symbol } : {}),
      previous: previous === null ? null : exact(previous),
      after: quantity, delta: previous === null ? null : exact(after - previous),
      ...(priceCny !== undefined ? { priceCny } : {}),
      ...(response.dryRun ? {} : { entryId: id }),
      ...(after === 0n && previous !== null && previous > 0n ? { zeroed: true } : {}),
    });
  };

  if (category === "cny" || category === "external") {
    const previous = report.wallets[walletId]?.quantity ?? null;
    const after = amount(request.balance!, "balance", true);
    const skip = previous === after ? "UNCHANGED"
      : after !== 0n && magnitude(after - (previous ?? 0n)) * SCALE < minimum ? "BELOW_MIN_DELTA" : undefined;
    if (skip) response.skipped.push({
      previous: previous === null ? null : exact(previous), requested: exact(after), reason: skip,
    });
    else append(previous, after, null);
    return { response, writes };
  }

  const requested = new Set<string>();
  const observed = [
    ...(request.costEvents ?? []).map((event) => ({ ...event, kind: "buy" as const })),
    ...(request.earnYields ?? []).map((event) => ({ ...event, kind: "yield" as const, amount: "0" })),
  ];
  const observedSymbols = new Set(observed.map((event) => normalizedSymbol(event.symbol)));
  for (const holding of holdings.values()) {
    const { asset, symbol, quantity, quoteId } = holding;
    const recorded = asset ? report.assets[asset.id] : undefined;
    const previous = recorded?.byWallet[walletId] ?? null;
    if (asset) requested.add(asset.id);
    const price = holding.priceCny ?? marketPrice(quoteId ? quotes?.get(quoteId) : undefined) ?? recorded?.price ?? null;
    const costTracked = tracked.has(symbol);
    const skip = previous === quantity ||
      (previous === null && quantity === 0n && (!costTracked || (!asset && !observedSymbols.has(symbol))))
      ? "UNCHANGED"
      : !costTracked && quantity !== 0n && price !== null && magnitude(quantity - (previous ?? 0n)) * price < minimum
        ? asset ? "BELOW_MIN_DELTA" : "DUST_NEW_ASSET" : undefined;
    if (skip) {
      response.skipped.push({
        ...(asset ? { assetId: asset.id } : {}), symbol,
        previous: previous === null ? null : exact(previous), requested: exact(quantity), reason: skip,
      });
      continue;
    }
    let assetId = asset?.id;
    if (!assetId) {
      assetId = takeId();
      const coin = catalogCoin(symbol, category);
      const name = holding.name || symbol;
      response.createdAssets.push({ id: assetId, symbol, name, ...(quoteId ? { quoteId } : {}) });
      const data = { symbol, name, kind: category,
        ...(quoteId ? { quoteId } : {}), ...(coin ? { currency: coin.currency } : {}) };
      writes.push({ type: "asset", id: assetId, data });
      if (costTracked) tracked.set(symbol, { id: assetId, data, type: "asset", updatedAt: now, version: 1, deleted: false });
    }
    append(previous, quantity, price, assetId, symbol);
  }

  if (request.zeroMissing ?? treasurySyncDefaults.zeroMissing) {
    for (const asset of rows.assets) {
      if (asset.deleted || requested.has(asset.id)) continue;
      const record = report.assets[asset.id];
      const previous = record?.byWallet[walletId];
      if (previous === undefined || previous <= 0n) continue;
      append(previous, 0n, record.price, asset.id, asset.data.symbol ? normalizedSymbol(asset.data.symbol) : undefined);
    }
  }
  if (!tracked.size) return { response, writes };

  const sources = new Map<string, Entity<"walletEntry">>();
  for (const entry of rows.entries) {
    if (!entry.deleted && entry.data.costSourceId) sources.set(entry.data.costSourceId, entry);
  }

  const costEntries: Entity<"walletEntry">[] = [];
  for (const event of observed) {
    const symbol = normalizedSymbol(event.symbol);
    const asset = tracked.get(symbol)!;
    const time = Date.parse(event.at);
    if (!Number.isFinite(time) || time > instant) throw new Error("INVALID_TIME:costEvents");
    const validSource = event.kind === "buy" ? validCostSourceId.test(event.sourceId)
      : validEarnSourceId.test(event.sourceId) && event.sourceId.endsWith(":" + symbol + ":" + time);
    if (!validSource || event.sourceId.length > 120) throw new Error("INVALID_FIELD:costSourceId");
    const quantity = amount(event.quantity, "costQuantity");
    const costAmount = amount(event.amount, "costAmount");
    if (quantity <= 0n) throw new Error("INVALID_FIELD:costQuantity");
    if (time <= Date.parse(asset.data.costBasisAt ?? "")) continue;
    if (event.kind === "buy" && (asset.data.currency || "USD") !== "USD")
      throw new Error("INVALID_FIELD:currency");

    const eventAt = new Date(time).toISOString();
    const previous = sources.get(event.sourceId);
    if (previous) {
      if (previous.data.assetId !== asset.id || previous.data.walletId !== walletId ||
          previous.data.costKind !== event.kind || previous.data.at !== eventAt ||
          parseDecimal(previous.data.costQuantity ?? "") !== quantity ||
          parseDecimal(previous.data.costAmount ?? "") !== costAmount)
        throw new Error("CONFLICTING_HOLDING:costSourceId");
      continue;
    }
    if (instant < latest) throw new Error("STALE_TREASURY_SNAPSHOT");
    if (!input.costId) throw new Error("Missing cost entry ID generator");
    const entry: Entity<"walletEntry"> = {
      id: input.costId(event.sourceId), type: "walletEntry", version: 1, updatedAt: now, deleted: false,
      data: {
        walletId, assetId: asset.id, at: eventAt, mode: "delta", quantity: "0", reason,
        costKind: event.kind, costQuantity: exact(quantity), costAmount: exact(costAmount),
        costSourceId: event.sourceId,
      },
    };
    sources.set(event.sourceId, entry);
    costEntries.push(entry);
  }
  costEntries.sort((a, b) => a.data.at.localeCompare(b.data.at) || a.id.localeCompare(b.id));

  const actualQuantities: Record<string, bigint> = {};
  const walletQuantities: Record<string, bigint> = {};
  for (const asset of tracked.values()) {
    if (!asset) continue;
    actualQuantities[asset.id] = report.assets[asset.id]?.quantity ?? 0n;
    walletQuantities[asset.id] = report.assets[asset.id]?.byWallet[walletId] ?? 0n;
  }
  for (const change of response.applied) {
    if (!change.assetId || !Object.hasOwn(actualQuantities, change.assetId)) continue;
    const after = amount(change.after, "quantity");
    actualQuantities[change.assetId] += after - walletQuantities[change.assetId];
    walletQuantities[change.assetId] = after;
  }
  const costs = treasuryCosts({
    assets: [...tracked.values()].filter((asset) => asset !== undefined),
    entries: [...rows.entries, ...costEntries],
    actualQuantities,
  });
  response.costReconciliation = [...tracked].map(([symbol, asset]) => {
    const cost = asset ? costs[asset.id] : undefined;
    return {
      symbol, ...(asset ? { assetId: asset.id } : {}),
      ...(asset?.data.costBasisAt ? { costBasisAt: asset.data.costBasisAt } : {}),
      status: unverified.has(symbol) ? "unreconciled" : cost?.status ?? "none",
      averageCost: cost?.averageCost == null ? null : exact(cost.averageCost),
      coveredQuantity: exact(cost?.coveredQuantity ?? 0n), actualQuantity: exact(cost?.actualQuantity ?? 0n),
      walletQuantity: exact(asset ? walletQuantities[asset.id] : 0n),
      unreconciledDelta: exact(cost?.unreconciledDelta ?? 0n),
    };
  });
  return { response, writes: [
    ...writes, ...costEntries.map(({ type, id, data }) => ({ type, id, data })), ...balances,
  ] };
}
