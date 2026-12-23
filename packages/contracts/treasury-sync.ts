import { marketQuoteIdPattern } from "./quotes.ts";

export const treasurySyncPath = "/v1/treasury/sync-balances";
export const treasurySyncDefaults = {
  category: "crypto", currency: "CNY", reason: "自动同步",
  dryRun: false, zeroMissing: true, minDeltaCny: "1",
} as const;

const categories = ["cny", "external", "crypto", "stock"] as const;
const kinds = ["crypto", "stock"] as const;
const skipReasons = ["UNCHANGED", "BELOW_MIN_DELTA", "DUST_NEW_ASSET"] as const;
export type TreasurySyncCategory = typeof categories[number];
export type TreasurySyncHolding = {
  symbol: string;
  name?: string;
  kind?: typeof kinds[number];
  quoteId?: string;
  quantity: string;
  priceCny?: string;
};
type TreasurySourceEvent = { symbol: string; at: string; quantity: string; sourceId: string };
export type TreasuryEarnYield = TreasurySourceEvent & { truncation?: { reported: string; tiers: number } };
export type TreasuryCostEvent = TreasurySourceEvent & { amount: string; side?: 'buy' | 'sell' };
// An attested interval from the paired read-only collector. No exchange identifiers or raw bills.
export type EarnCheck = {
  symbol: string; from: string; firstAt?: string; incomplete?: boolean; savings: string; cumulative: string;
  subscribed: string; traded: string; reported: string; tiers: number;
};
export type TreasuryCostReconciliation = {
  earnFrom?: string;
  symbol: string;
  assetId?: string;
  costBasisAt?: string;
  currency?: string;
  status: "none" | "reconciled" | "unreconciled";
  averageCost: string | null;
  coveredQuantity: string;
  actualQuantity: string;
  walletQuantity: string;
  unreconciledDelta: string;
};
export type TreasurySyncRequest = {
  walletId?: string;
  walletName?: string;
  connectorId?: string;
  identity?: string;
  tracking?: string[];
  connection?: { suffix: string; minutes: number };
  previewHash?: string;
  filteredBalances?: TreasurySyncHolding[];
  filteredSymbols?: string[];
  hideNewSymbols?: string[];
  earnWindowStart?: string;
  category?: TreasurySyncCategory;
  currency?: string;
  at?: string;
  reason?: string;
  dryRun?: boolean;
  zeroMissing?: boolean;
  minDeltaCny?: string;
  balance?: string;
  holdings?: TreasurySyncHolding[];
  costTrackedSymbols?: string[];
  costEvents?: TreasuryCostEvent[];
  earnChecks?: EarnCheck[];
  earnYields?: TreasuryEarnYield[];
  /** Symbols with unsettled buys, incomplete balances, or fees that cannot be priced. */
  costUnverifiedSymbols?: string[];
};
export type TreasurySyncResponse = {
  dryRun: boolean;
  wallet: { id: string; name: string; category: TreasurySyncCategory; created: boolean };
  at: string;
  createdAssets: { id: string; symbol: string; name: string; quoteId?: string }[];
  applied: {
    assetId?: string; symbol?: string; previous: string | null; after: string;
    delta: string | null; priceCny?: string; entryId?: string; zeroed?: boolean;
  }[];
  skipped: {
    assetId?: string; symbol?: string; previous: string | null;
    requested: string; reason: typeof skipReasons[number];
  }[];
  costReconciliation?: TreasuryCostReconciliation[];
  collectorBasis?: Pick<TreasuryCostReconciliation, "symbol" | "assetId" | "costBasisAt" | "currency" | "earnFrom">[];
  previewHash?: string;
  needsReview?: boolean;
  collectorCredential?: string;
  revision?: string;
};

const text = { type: "string" };
const flag = { type: "boolean" };
const uuid = { ...text, format: "uuid" };
const at = { ...text, format: "date-time" };
const signedDecimal = { ...text, pattern: "^-?[0-9]{1,18}(\\.[0-9]{1,12})?$" };
const unsignedDecimal = { ...text, pattern: "^[0-9]{1,18}(\\.[0-9]{1,12})?$" };
const name = { ...text, maxLength: 120 };
const symbol = { ...text, minLength: 1, maxLength: 32, pattern: "\\S" };
const quoteId = { ...text, pattern: marketQuoteIdPattern };
const category = { ...text, enum: categories };
const object = <P extends Record<string, unknown>>(properties: P, required: string[]) => ({
  type: "object", additionalProperties: false, properties, required,
});
const array = <T extends object>(items: T) => ({ type: "array", items });
const holdingProperties = {
  symbol, name, kind: { ...text, enum: kinds }, quoteId, quantity: unsignedDecimal, priceCny: unsignedDecimal,
};
export const treasuryEarnSourcePattern = "^okx:earn:[A-Za-z0-9_.-]{1,32}:[A-Z0-9]{1,32}:[0-9]+$";
export const treasuryCostSourcePattern = "^(?:okx:recurring:[A-Za-z0-9_.-]{1,32}:[0-9]+:[0-9]+|okx:spot:[A-Za-z0-9_.-]{1,32}:[A-Z0-9-]{1,36}:[0-9]+:[0-9]+|binance:spot:[A-Za-z0-9_.-]{1,32}:[A-Z0-9-]{1,36}:[0-9]+)$";
const sourceProperties = { symbol, at, quantity: unsignedDecimal };
const earnProperties = {
  ...sourceProperties, sourceId: { ...text, pattern: treasuryEarnSourcePattern, maxLength: 120 },
  truncation: object({ reported: unsignedDecimal, tiers: { type: "integer", minimum: 2, maximum: 100 } },
    ["reported", "tiers"]),
};
const costProperties = {
  ...sourceProperties, side: { ...text, enum: ['buy','sell'] }, sourceId: { ...text, pattern: treasuryCostSourcePattern, maxLength: 120 }, amount: unsignedDecimal,
};
const symbolList = { ...array(symbol), maxItems: 200 };
const requestProperties = {
  walletId: uuid,
  walletName: { ...name, minLength: 1, pattern: "\\S" },
  category: { ...category, description: "For a walletId, defaults to the existing wallet category. Otherwise defaults to crypto." },
  currency: { ...text, minLength: 1, maxLength: 500, pattern: "\\S", default: treasurySyncDefaults.currency },
  at,
  reason: { ...text, maxLength: 200, default: treasurySyncDefaults.reason },
  dryRun: { ...flag, default: treasurySyncDefaults.dryRun },
  zeroMissing: { ...flag, default: treasurySyncDefaults.zeroMissing },
  minDeltaCny: { ...unsignedDecimal, default: treasurySyncDefaults.minDeltaCny },
  balance: signedDecimal,
  holdings: { ...array(object(holdingProperties, ["symbol", "quantity"])), maxItems: 200 },
  connectorId: { ...text, pattern: "^(okx|binance):[A-Za-z0-9_.-]{1,80}$" },
  connection: object({
    suffix: { ...text, pattern: "^[0-9]{1,4}$" },
    minutes: { type: "integer", enum: [5, 15, 30, 60] },
  }, ["suffix", "minutes"]),
  identity: { ...text, pattern: "^[a-f0-9]{64}$" },
  tracking: { ...array({ ...text, pattern: "^(cost|earn|spot):[A-Z0-9]{1,32}$" }), maxItems: 400 },
  previewHash: { ...text, pattern: "^[a-f0-9]{64}$" },
  filteredBalances: { ...array(object({symbol, quantity: unsignedDecimal}, ["symbol","quantity"])), maxItems: 200 },
  filteredSymbols: symbolList,
  hideNewSymbols: symbolList,
  earnWindowStart: at,
  costTrackedSymbols: symbolList,
  costUnverifiedSymbols: symbolList,
  costEvents: array(object(costProperties, ["symbol", "at", "quantity", "sourceId", "amount"])),
  earnChecks: { ...array(object({
    symbol, from: at, firstAt: at, incomplete: flag, savings: unsignedDecimal, cumulative: unsignedDecimal,
    subscribed: signedDecimal, traded: signedDecimal, reported: unsignedDecimal,
    tiers: { type: "integer", minimum: 0, maximum: 100000 },
  }, ["symbol","from","savings","cumulative","subscribed","traded","reported","tiers"])), maxItems: 30 },
  earnYields: array(object(earnProperties, ["symbol", "at", "quantity", "sourceId"])),
};
export const treasurySyncRequestSchema = {
  ...object(requestProperties, []),
  anyOf: [{ required: ["walletId"] }, { required: ["walletName"] }],
  oneOf: [{ required: ["balance"] }, { required: ["holdings"] }],
};

// Fastify coerces values by default. Keep fields in their original JSON types.
type JsonShape = { type: string; properties?: Record<string, JsonShape>; items?: JsonShape };
function hasJsonTypes(value: unknown, shape: JsonShape): boolean {
  if (shape.items) return Array.isArray(value) && value.every((item) => hasJsonTypes(item, shape.items!));
  if (shape.type === "integer") return Number.isInteger(value);
  if (!shape.properties) return typeof value === shape.type;
  const properties = shape.properties;
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, data]) => Object.hasOwn(properties, key) && hasJsonTypes(data, properties[key]));
}
export const hasTreasurySyncJsonTypes = (value: unknown) => hasJsonTypes(value, {
  type: "object", properties: requestProperties,
});

// Replaying independent deltas can produce an aggregate wider than an individual entry.
const aggregateDecimal = { ...text, pattern: "^-?[0-9]+(\\.[0-9]{1,12})?$" };
const previous = { anyOf: [aggregateDecimal, { type: "null" }] };
const assetRef = { assetId: uuid, symbol: text, previous };
export const treasurySyncResponseSchema = object({
  dryRun: flag,
  wallet: object({ id: uuid, name: text, category, created: flag }, ["id", "name", "category", "created"]),
  at,
  createdAssets: array(object({ id: uuid, symbol, name, quoteId }, ["id", "symbol", "name"])),
  applied: array(object({
    ...assetRef,
    after: signedDecimal,
    delta: previous,
    priceCny: unsignedDecimal, entryId: uuid, zeroed: flag,
  }, ["previous", "after", "delta"])),
  skipped: array(object({
    ...assetRef, requested: signedDecimal, reason: { enum: skipReasons },
  }, ["previous", "requested", "reason"])),
  collectorBasis: array(object({symbol, assetId: uuid, costBasisAt: at, earnFrom: at, currency: text}, ["symbol"])),
  costReconciliation: array(object({
    symbol, assetId: uuid, costBasisAt: at, earnFrom: at, currency: text,
    status: { enum: ["none", "reconciled", "unreconciled"] },
    averageCost: previous, coveredQuantity: aggregateDecimal, actualQuantity: aggregateDecimal,
    walletQuantity: aggregateDecimal, unreconciledDelta: aggregateDecimal,
  }, ["symbol", "status", "averageCost", "coveredQuantity", "actualQuantity", "walletQuantity", "unreconciledDelta"])),
  previewHash: text, needsReview: flag, collectorCredential: text,
  revision: { ...text, pattern: "^[0-9]+$" },
}, ["dryRun", "wallet", "at", "createdAssets", "applied", "skipped"]);
