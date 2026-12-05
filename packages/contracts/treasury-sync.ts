import { quoteIdPattern } from "./quotes.ts";
import { schema } from "./schema.ts";

export const treasurySyncPath = "/v1/treasury/sync-balances";
export const treasurySyncDefaults = {
  category: "crypto", currency: "CNY", reason: "自动同步",
  dryRun: false, zeroMissing: true, minDeltaCny: "1",
} as const;

const categories = schema.wallet.fields.category.values;
const kinds = schema.asset.fields.kind.values;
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
export type TreasuryEarnYield = { symbol: string; at: string; quantity: string; sourceId: string };
export type TreasuryCostEvent = TreasuryEarnYield & { amount: string };
export type TreasuryCostReconciliation = {
  symbol: string;
  assetId?: string;
  costBasisAt?: string;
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
const quoteId = { ...text, pattern: quoteIdPattern };
const category = { ...text, enum: categories };
const object = <P extends Record<string, unknown>>(properties: P, required: string[]) => ({
  type: "object", additionalProperties: false, properties, required,
});
const array = <T extends object>(items: T) => ({ type: "array", items });
const holdingProperties = {
  symbol, name, kind: { ...text, enum: kinds }, quoteId, quantity: unsignedDecimal, priceCny: unsignedDecimal,
};
export const treasuryEarnSourcePattern = "^okx:earn:[A-Za-z0-9_.-]{1,32}:[A-Z0-9]{1,32}:[0-9]+$";
export const treasuryCostSourcePattern = "^okx:recurring:[A-Za-z0-9_.-]{1,32}:[0-9]+:[0-9]+$";
const earnProperties = {
  symbol, at, quantity: unsignedDecimal, sourceId: { ...text, pattern: treasuryEarnSourcePattern, maxLength: 120 },
};
const costProperties = {
  ...earnProperties, amount: unsignedDecimal, sourceId: { ...text, pattern: treasuryCostSourcePattern, maxLength: 120 },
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
  costTrackedSymbols: symbolList,
  costUnverifiedSymbols: symbolList,
  costEvents: array(object(costProperties, ["symbol", "at", "quantity", "sourceId", "amount"])),
  earnYields: array(object(earnProperties, ["symbol", "at", "quantity", "sourceId"])),
};
export const treasurySyncRequestSchema = {
  ...object(requestProperties, []),
  anyOf: [{ required: ["walletId"] }, { required: ["walletName"] }],
  oneOf: [{ required: ["balance"] }, { required: ["holdings"] }],
};

// Fastify coerces values by default. Keep nested decimals, symbols and flags in their original JSON types.
type JsonShape = { type: string; properties?: Record<string, JsonShape>; items?: JsonShape };
function hasJsonTypes(value: unknown, shape: JsonShape): boolean {
  if (shape.items) return Array.isArray(value) && value.every((item) => hasJsonTypes(item, shape.items!));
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
  costReconciliation: array(object({
    symbol, assetId: uuid, costBasisAt: at,
    status: { enum: ["none", "reconciled", "unreconciled"] },
    averageCost: previous, coveredQuantity: aggregateDecimal, actualQuantity: aggregateDecimal,
    walletQuantity: aggregateDecimal, unreconciledDelta: aggregateDecimal,
  }, ["symbol", "status", "averageCost", "coveredQuantity", "actualQuantity", "walletQuantity", "unreconciledDelta"])),
  revision: { ...text, pattern: "^[0-9]+$" },
}, ["dryRun", "wallet", "at", "createdAssets", "applied", "skipped"]);
