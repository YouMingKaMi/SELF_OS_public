import { latestSettlement, settleEarn } from "./earn.ts";
import type { AnyEntity, Entity, EntityData } from "../../../packages/contracts/entities.ts";
import { marketQuoteIdPattern } from "../../../packages/contracts/quotes.ts";
import { treasuryCostSourcePattern, treasuryEarnSourcePattern, treasurySyncDefaults, type TreasurySyncHolding, type TreasurySyncRequest,
  type TreasurySyncResponse } from "../../../packages/contracts/treasury-sync.ts";
import { isStablecoinSymbol, isWithinCostBasis, readCostBasis, treasuryCosts } from "./cost.ts";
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
  [T in "wallet" | "asset" | "walletEntry" | "assetPrice"]: { type: T; id: string; data: EntityData<T> };
}["wallet" | "asset" | "walletEntry" | "assetPrice"] | {
  type: "wallet"; id: string; data: Partial<EntityData<"wallet">>; baseVersion: number;
} | {
  type: "walletEntry"; id: string; data: Pick<EntityData<"walletEntry">, "costQuantity"> & {at?: string}; baseVersion: number;
};
const validQuoteId = new RegExp(marketQuoteIdPattern);
const validCostSourceId = new RegExp(treasuryCostSourcePattern);
const validEarnSourceId = new RegExp(treasuryEarnSourcePattern);
const normalizedSymbol = (symbol: string) => symbol.trim().toUpperCase();
const exact = (amount: bigint) => formatDecimal(amount, 12);
const magnitude = (amount: bigint) => amount < 0n ? -amount : amount;
const earnUnit = SCALE / 100_000_000n;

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
  const accounts = new Set<string>();
  if (request.connectorId) accounts.add(request.connectorId);
  for (const event of [...request.costEvents ?? [], ...request.earnYields ?? []])
    accounts.add(event.sourceId.split(":")[0] + ":" + event.sourceId.split(":")[2]);
  if (accounts.size > 1) throw new Error("CONFLICTING_HOLDING:costSourceId");
  const account = [...accounts][0];
  const historical = new Map<string, Set<string>>();
  for (const { data, deleted } of rows.entries) {
    if (deleted || !data.costSourceId) continue;
    const sources = historical.get(data.walletId) ?? new Set<string>();
    sources.add(data.costSourceId.split(":")[0] + ":" + data.costSourceId.split(":")[2]);
    historical.set(data.walletId, sources);
  }
  const bound = account ? rows.wallets.filter(row => !row.deleted &&
    (row.data.syncAccount === account || historical.get(row.id)?.has(account))) : [];
  const wallets = rows.wallets.filter(row => !row.deleted && (request.walletId
    ? row.id === request.walletId.toLowerCase()
    : bound.length ? bound.includes(row)
    : row.data.category === category && (row.data.name === name || row.data.syncName === name)));
  if (wallets.length > 1) throw new Error("AMBIGUOUS_WALLET");
  const wallet: Entity<"wallet"> | undefined = wallets.at(0);
  if (request.walletId && !wallet) throw new Error("WALLET_NOT_FOUND");
  if (bound.some(other => other.id !== wallet?.id) ||
      (wallet?.data.syncAccount && wallet.data.syncAccount !== account) ||
      (wallet && account && [...historical.get(wallet.id) ?? []].some(id => id !== account)))
    throw new Error("CONFLICTING_HOLDING:costSourceId");
  if (request.identity && !request.connectorId) throw new Error("REQUIRED:connectorId");
  if ((wallet?.data.syncIdentity && wallet.data.syncIdentity !== request.identity) ||
      (request.identity && rows.wallets.some(w => !w.deleted && w.id !== wallet?.id && w.data.syncIdentity === request.identity)))
    throw new Error("EXCHANGE_IDENTITY_MISMATCH");
  if (request.connectorId && wallet && !wallet.data.syncAccount && !request.walletId &&
      !historical.get(wallet.id)?.has(request.connectorId) &&
      rows.entries.some(e => !e.deleted && e.data.walletId === wallet.id))
    throw new Error("EXPLICIT_WALLET_REQUIRED");
  if (!wallet && !name) throw new Error("REQUIRED:walletName");
  if (wallet && request.category !== undefined && request.category !== wallet.data.category)
    throw new Error("WALLET_CATEGORY_MISMATCH");

  const resolvedCategory = wallet?.data.category ?? category;
  if (resolvedCategory === "bank") throw new Error("WALLET_CATEGORY_MISMATCH");
  const grouped = resolvedCategory === "crypto" || resolvedCategory === "stock";
  if (grouped && (request.holdings === undefined || request.balance !== undefined))
    throw new Error("INVALID_FIELD:holdings");
  if (!grouped && (request.balance === undefined || request.holdings !== undefined))
    throw new Error("INVALID_FIELD:balance");

  const holdings = new Map<string, FoldedHolding>();
  // The display threshold may hide a new symbol, never a previous position.
  const filtered = new Set(request.filteredSymbols?.map(normalizedSymbol));
  const existing = new Set(rows.entries.filter(e => !e.deleted && e.data.walletId === wallet?.id).map(e => e.data.assetId));
  const heldSymbols = new Set(rows.assets.filter(a => !a.deleted && existing.has(a.id) && a.data.kind === resolvedCategory)
    .map(a => normalizedSymbol(a.data.symbol ?? "")));
  const extra = new Set<string>();
  for (const item of request.filteredBalances ?? []) {
    const symbol = normalizedSymbol(item.symbol);
    if (!filtered.has(symbol) || extra.has(symbol) || request.holdings?.some(h => normalizedSymbol(h.symbol) === symbol))
      throw new Error("INVALID_FIELD:filteredBalances");
    extra.add(symbol);
    if (heldSymbols.has(symbol)) holdings.set(symbol, {symbol, quantity: amount(item.quantity, "quantity")});
  }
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
  const stableEarnAssets = new Map<string, string | undefined>();
  const unverified = new Set((request.costUnverifiedSymbols ?? []).map(normalizedSymbol));
  for (const value of request.costTrackedSymbols ?? []) {
    const symbol = normalizedSymbol(value);
    if (!symbol || resolvedCategory !== "crypto" || isStablecoinSymbol(symbol))
      throw new Error("INVALID_FIELD:costTrackedSymbols");
    tracked.set(symbol, undefined);
  }
  for (const event of request.costEvents ?? []) {
    const symbol = normalizedSymbol(event.symbol);
    if (!tracked.has(symbol) || !holdings.has(symbol))
      throw new Error("INVALID_FIELD:costEvents");
  }
  for (const event of request.earnYields ?? []) {
    const symbol = normalizedSymbol(event.symbol);
    if (resolvedCategory === "crypto" && isStablecoinSymbol(symbol)) stableEarnAssets.set(symbol, undefined);
    else if (!tracked.has(symbol) || !holdings.has(symbol)) throw new Error("INVALID_FIELD:costEvents");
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
    if (stableEarnAssets.has(symbol)) {
      if (stableEarnAssets.get(symbol)) throw new Error("AMBIGUOUS_ASSET");
      stableEarnAssets.set(symbol, asset.id);
    }
    const holding = holdings.get(symbol);
    if (!holding) continue;
    if (holding.asset) throw new Error("AMBIGUOUS_ASSET");
    holding.asset = asset;
  }
  for (const [symbol, assetId] of stableEarnAssets) {
    if (!assetId && !holdings.has(symbol)) throw new Error("INVALID_FIELD:earnYields");
  }
  for (const holding of holdings.values()) {
    const existing = holding.asset?.data.quoteId;
    if (existing && validQuoteId.test(existing)) {
      if (holding.quoteId && holding.quoteId !== existing) throw new Error("ASSET_QUOTE_MISMATCH");
      holding.quoteId = existing;
    }
    holding.quoteId ??= catalogCoin(holding.symbol, resolvedCategory)?.quoteId;
  }
  return { wallet, account, name, category: resolvedCategory, holdings, tracked, stableEarnAssets, unverified, basisLookup };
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

/** Construct the response and ordered entity writes. All clock, quote, and ID inputs are supplied by the caller. */
export function planTreasurySync(input: {
  request: TreasurySyncRequest; rows: TreasuryRows; now: string; ids: readonly string[];
  quotes?: ReadonlyMap<string, string>;
  collector?: string;
  costId?: (sourceId: string) => string;
}): { response: TreasurySyncResponse; writes: PlannedWrite[] } {
  const { request, rows, now, ids, quotes } = input;
  const { wallet, account, name, category, holdings, tracked, stableEarnAssets, unverified, basisLookup } = prepare(request, rows);
  if (wallet?.data.syncPaused) throw new Error("COLLECTOR_PAUSED");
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
  const checkpoint = wallet?.data.syncObservedAt ? Date.parse(wallet.data.syncObservedAt) : -Infinity;
  if (instant < checkpoint) throw new Error("STALE_TREASURY_SNAPSHOT");
  const pending = new Set(wallet?.data.syncUnverified ?? []);
  // An omitted coverage report (e.g. balance-only sync) cannot clear a previous warning.
  if (request.costUnverifiedSymbols !== undefined && !basisLookup) {
    for (const key of tracked.keys()) {
      if (unverified.has(key)) pending.add(key);
      else if (instant > checkpoint) pending.delete(key);
    }
  }
  const start = request.earnWindowStart;
  if (start && (Date.parse(start) > instant || !account?.startsWith("okx:")))
    throw new Error("INVALID_TIME:earnWindowStart");
  const previousWindow = wallet?.data.syncEarnFrom;
  const gap = start && previousWindow && Date.parse(start) > Date.parse(previousWindow) + 31 * 86400000;
  const scope = [
    ...(request.tracking ?? []),
    ...(request.zeroMissing === false ? ["partial"] : []),
    ...(request.filteredSymbols ?? []).filter(s => !holdings.has(normalizedSymbol(s))).map(s => "filtered:" + normalizedSymbol(s)),
  ];
  const state = {
    ...(request.identity ? {syncIdentity: request.identity, ...(input.collector ? {syncCollector: input.collector} : {})} : {}),
    ...(account || wallet?.data.syncScope ? {syncScope: scope} : {}),
    ...(start ? { syncEarnFrom: start } : {}),
    ...(gap && !wallet?.data.syncGapAt ? { syncGapAt: new Date(Date.parse(previousWindow) + 31 * 86400000).toISOString() } : {}),
    syncObservedAt: at, syncName: wallet?.data.syncName ?? name ?? walletName,
    ...(account ? { syncAccount: account } : {}),
    ...(pending.size || wallet?.data.syncUnverified ? { syncUnverified: [...pending].sort() } : {}),
  };
  if (!wallet) writes.push({ type: "wallet", id: walletId, data: {
    name: walletName, category, currency: request.currency?.trim() ?? treasurySyncDefaults.currency, ...state,
  } });
  else if (Object.entries(state).some(([key, value]) =>
      JSON.stringify(wallet.data[key as keyof typeof state]) !== JSON.stringify(value)))
    writes.push({ type: "wallet", id: walletId, baseVersion: wallet.version, data: state });

  const report = treasury({ ...rows, now });
  const hasCostOrEarn = tracked.size > 0 || stableEarnAssets.size > 0;
  const balances: PlannedWrite[] = hasCostOrEarn ? [] : writes;
  let latest = checkpoint;
  for (const entry of rows.entries) {
    if (!entry.deleted && !isCostOnlyEntry(entry) && entry.data.walletId === walletId) {
      const entryAt = Date.parse(entry.data.at);
      if (entryAt <= Date.parse(now) && entryAt > latest) latest = entryAt;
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
  for (const holding of holdings.values()) {
    const { asset, symbol, quantity, quoteId } = holding;
    const recorded = asset ? report.assets[asset.id] : undefined;
    const previous = recorded?.byWallet[walletId] ?? null;
    if (asset) requested.add(asset.id);
    const price = holding.priceCny ?? marketPrice(quoteId ? quotes?.get(quoteId) : undefined) ?? recorded?.price ?? null;
    const costTracked = tracked.has(symbol);
    const skip = !asset && !costTracked && !stableEarnAssets.has(symbol) && request.hideNewSymbols?.includes(symbol)
      ? "DUST_NEW_ASSET"
      : previous === quantity ||
      (previous === null && quantity === 0n && (!costTracked || !asset))
      ? "UNCHANGED"
      : !costTracked && !request.filteredSymbols?.some(s => normalizedSymbol(s) === symbol) && quantity !== 0n && price !== null && magnitude(quantity - (previous ?? 0n)) * price < minimum
        ? asset ? "BELOW_MIN_DELTA" : "DUST_NEW_ASSET" : undefined;
    if (skip) {
      if (asset && previous !== null && holding.priceCny !== undefined && recorded?.price !== holding.priceCny && instant > latest) {
        writes.push({ type: "assetPrice", id: takeId(), data: { assetId: asset.id, at, price: exact(holding.priceCny) } });
      }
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
      if (stableEarnAssets.has(symbol)) stableEarnAssets.set(symbol, assetId);
    }
    append(previous, quantity, price, assetId, symbol);
  }

  if (request.zeroMissing ?? treasurySyncDefaults.zeroMissing) {
    const filtered = new Set(request.filteredSymbols?.map(normalizedSymbol));
    for (const asset of rows.assets) {
      if (asset.deleted || asset.data.kind !== category || requested.has(asset.id) ||
          filtered.has(normalizedSymbol(asset.data.symbol ?? ""))) continue;
      const record = report.assets[asset.id];
      const previous = record?.byWallet[walletId];
      if (previous === undefined || previous <= 0n) continue;
      append(previous, 0n, record.price, asset.id, asset.data.symbol ? normalizedSymbol(asset.data.symbol) : undefined);
    }
  }
  if (!hasCostOrEarn) return { response, writes };

  const sources = new Map<string, Entity<"walletEntry">>();
  for (const entry of rows.entries) {
    if (!entry.deleted && entry.data.costSourceId) sources.set(entry.data.costSourceId, entry);
  }

  // OKX exposes the same order as an aggregate and as individual fills. Keep the
  // representation that was first recorded, even after a change of tracking scope.
  const orderKey = (source: string) => {
    const [provider, kind, alias, , order] = source.split(":");
    return provider === "okx" && order && (kind === "spot" || kind === "recurring") ? alias + ":" + order : "";
  };
  const recurringOrders = new Set<string>(), spotOrders = new Set<string>();
  for (const source of sources.keys()) {
    const key = orderKey(source);
    if (key) (source.startsWith("okx:spot:") ? spotOrders : recurringOrders).add(key);
  }
  for (const event of request.costEvents ?? []) {
    const key = orderKey(event.sourceId);
    if (key && event.sourceId.startsWith("okx:recurring:") && !spotOrders.has(key)) recurringOrders.add(key);
  }
  const observed = [
    ...(request.costEvents ?? []).map((event) => ({ ...event, kind: event.side ?? "buy" })),
    ...(request.earnYields ?? []).map((event) => ({ ...event, kind: "yield" as const, amount: "0" })),
  ];
  const costEntries: { entry: Entity<"walletEntry">; write: PlannedWrite }[] = [];
  const incomingQuantities = new Map<string, bigint>();
  for (const event of observed) {
    const symbol = normalizedSymbol(event.symbol);
    const asset = tracked.get(symbol);
    const assetId = asset?.id ?? stableEarnAssets.get(symbol);
    if (!assetId) continue;
    if (event.kind === "yield" && asset?.data.costBasisAt &&
        latestSettlement(rows.entries, walletId, assetId, Date.parse(asset.data.costBasisAt)))
      throw Error("INVALID_FIELD:earnYields");
    const basis = asset && readCostBasis(asset.data);
    if (asset && !basis) continue;
    const time = Date.parse(event.at);
    if (!Number.isFinite(time) || time > instant) throw new Error("INVALID_TIME:costEvents");
    if (basis && !isWithinCostBasis(basis, time)) continue;
    const validSource = event.kind !== "yield" ? validCostSourceId.test(event.sourceId) && (event.kind !== "sell" || event.sourceId.includes(":spot:"))
      : validEarnSourceId.test(event.sourceId) && event.sourceId.endsWith(":" + symbol + ":" + time);
    if (!validSource || event.sourceId.length > 120) throw new Error("INVALID_FIELD:costSourceId");
    const order = orderKey(event.sourceId);
    if (order && (event.sourceId.startsWith("okx:spot:") ? recurringOrders : spotOrders).has(order)) continue;
    const quantity = amount(event.quantity, "costQuantity");
    const costAmount = amount(event.amount, "costAmount");
    if (quantity <= 0n) throw new Error("INVALID_FIELD:costQuantity");
    if (event.kind !== "yield" && (asset?.data.currency || "USD") !== "USD")
      throw new Error("INVALID_FIELD:currency");

    const eventAt = new Date(time).toISOString();
    const incoming = incomingQuantities.get(event.sourceId);
    if (incoming !== undefined && incoming !== quantity) throw new Error("CONFLICTING_HOLDING:costSourceId");
    incomingQuantities.set(event.sourceId, quantity);
    const previous = sources.get(event.sourceId);
    if (previous) {
      const oldQuantity = parseDecimal(previous.data.costQuantity ?? "");
      if (previous.data.assetId !== assetId || previous.data.walletId !== walletId ||
          previous.data.costKind !== event.kind || previous.data.at !== eventAt ||
          parseDecimal(previous.data.costAmount ?? "") !== costAmount || oldQuantity === null)
        throw new Error("CONFLICTING_HOLDING:costSourceId");
      if (oldQuantity === quantity) continue;
      if (event.kind !== "yield" || !isCostOnlyEntry(previous))
        throw new Error("CONFLICTING_HOLDING:costSourceId");
      const reported = event.truncation ? amount(event.truncation.reported, "costQuantity") : quantity - quantity % earnUnit;
      const upper = reported + BigInt(event.truncation?.tiers ?? 1) * earnUnit;
      if (reported % earnUnit !== 0n || quantity < reported || quantity >= upper ||
          oldQuantity < reported || oldQuantity >= upper) throw new Error("CONFLICTING_HOLDING:costSourceId");
      // Keep the first refined value on later pulls within the same truncation window.
      if (oldQuantity > reported) continue;
      if (instant < latest) throw new Error("STALE_TREASURY_SNAPSHOT");
      const data = { costQuantity: exact(quantity) };
      const updated = { ...previous, version: previous.version + 1, updatedAt: now,
        data: { ...previous.data, ...data } };
      sources.set(event.sourceId, updated);
      costEntries.push({ entry: updated,
        write: { type: "walletEntry", id: previous.id, baseVersion: previous.version, data } });
      continue;
    }
    if (instant < latest) throw new Error("STALE_TREASURY_SNAPSHOT");
    if (!input.costId) throw new Error("Missing cost entry ID generator");
    const entry: Entity<"walletEntry"> = {
      id: input.costId(event.sourceId), type: "walletEntry", version: 1, updatedAt: now, deleted: false,
      data: {
        walletId, assetId, at: eventAt, mode: "delta", quantity: "0",
        reason: event.sourceId.includes(":spot:") ? (event.kind === "sell" ? "现货卖出" : "现货买入") : reason,
        costKind: event.kind, costQuantity: exact(quantity), costAmount: exact(costAmount),
        costSourceId: event.sourceId,
      },
    };
    sources.set(event.sourceId, entry);
    costEntries.push({ entry, write: { type: entry.type, id: entry.id, data: entry.data } });
  }
  costEntries.sort(({ entry: a }, { entry: b }) => a.data.at.localeCompare(b.data.at) || a.id.localeCompare(b.id));
  const plannedWrites = [...writes, ...costEntries.map(({ write }) => write), ...balances];
  if (!tracked.size) return { response, writes: plannedWrites };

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
  const checked = new Set<string>();
  const allEntries = [...rows.entries, ...costEntries.map(({entry}) => entry)];
  for (const check of request.earnChecks ?? []) {
    const symbol = check.symbol, asset = tracked.get(symbol);
    const basis = asset && readCostBasis(asset.data);
    if (!asset || !basis || !account?.startsWith("okx:") || !request.identity ||
        !request.tracking?.includes("spot:" + symbol) || !request.tracking.includes("cost:" + symbol) ||
        checked.has(symbol) || basisLookup || !holdings.has(symbol) ||
        request.earnYields?.some(e => normalizedSymbol(e.symbol) === symbol))
      throw Error("INVALID_FIELD:earnChecks");
    checked.add(symbol);
    const opening = treasury({ ...rows, until: check.from }).assets[asset.id]?.byWallet[walletId];
    const net = !pending.has(symbol) && settleEarn({
      check, wallet: walletId, asset: asset.id, alias: account.slice(4), at, basis: basis.time,
      opening, closing: walletQuantities[asset.id], entries: allEntries,
    });
    if (!net) {
      pending.add(symbol);
      unverified.add(symbol);
      state.syncUnverified = [...pending].sort();
      const update = plannedWrites.find(w => w.type === "wallet");
      if (update) Object.assign(update.data, {syncUnverified: state.syncUnverified});
      else if (wallet) plannedWrites.unshift({type:"wallet",id:walletId,baseVersion:wallet.version,
        data:{syncUnverified: state.syncUnverified}});
      continue;
    }
    if (!net.source) continue;
    if (instant <= checkpoint) throw Error("STALE_TREASURY_SNAPSHOT");
    if (net.existing) {
      const old = net.existing;
      const data = {at, costQuantity: net.quantity};
      plannedWrites.push({type:"walletEntry", id:old.id, baseVersion:old.version, data});
      allEntries.push({...old, updatedAt: now, version: old.version + 1, data: {...old.data,...data}});
    } else {
      if (!input.costId) throw Error("Missing cost entry ID generator");
      const entry: Entity<"walletEntry"> = {
        type:"walletEntry", id: input.costId(net.source), version:1, deleted:false, updatedAt:now,
        data: {at, walletId, assetId:asset.id, mode:"delta", quantity:"0", costKind:"yield",
          costQuantity:net.quantity, costAmount:"0", costSourceId:net.source, reason:"欧易活期到账核对"},
      };
      plannedWrites.push({type:entry.type,id:entry.id,data:entry.data});
      allEntries.push(entry);
    }
  }
  const costs = treasuryCosts({
    assets: [...tracked.values()].filter((asset) => asset !== undefined),
    entries: allEntries,
    wallets: [...rows.wallets.filter(row => row.id !== walletId), { id: walletId, updatedAt: now, data: state }],
    now, actualQuantities,
  });
  response.costReconciliation = [...tracked].map(([symbol, asset]) => {
    const cost = asset ? costs[asset.id] : undefined;
    return {
      symbol, ...(asset ? { assetId: asset.id, ...(asset.data.currency ? {currency:asset.data.currency} : {}) } : {}),
      ...(cost?.hasBasis && asset?.data.costBasisAt ? { costBasisAt: asset.data.costBasisAt } : {}),
      ...(asset?.data.costBasisAt && basisLookup && request.tracking?.includes("spot:" + symbol)
        ? { earnFrom: latestSettlement(rows.entries, walletId, asset.id, Date.parse(asset.data.costBasisAt))?.data.at ?? asset.data.costBasisAt } : {}),
      status: unverified.has(symbol) ? "unreconciled" : cost?.status ?? "none",
      averageCost: cost?.averageCost == null ? null : exact(cost.averageCost),
      coveredQuantity: exact(cost?.coveredQuantity ?? 0n), actualQuantity: exact(cost?.actualQuantity ?? 0n),
      walletQuantity: exact(asset ? walletQuantities[asset.id] : 0n),
      unreconciledDelta: exact(cost?.unreconciledDelta ?? 0n),
    };
  });
  return { response, writes: plannedWrites };
}
