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
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object", additionalProperties: false, properties, required,
});
const array = (items: object) => ({ type: "array", items });
const holdingProperties = {
  symbol, name, kind: { ...text, enum: kinds }, quoteId, quantity: unsignedDecimal, priceCny: unsignedDecimal,
};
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
};
export const treasurySyncRequestSchema = {
  ...object(requestProperties, []),
  anyOf: [{ required: ["walletId"] }, { required: ["walletName"] }],
  oneOf: [{ required: ["balance"] }, { required: ["holdings"] }],
};

// Fastify coerces body values by default. Decimal strings and write flags must arrive with their JSON types intact.
function hasJsonTypes(value: unknown, properties: Record<string, { type: string }>): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, data]) => {
      if (!Object.hasOwn(properties, key)) return false;
      const { type } = properties[key];
      return type === "array"
        ? Array.isArray(data) && data.every((holding) => hasJsonTypes(holding, holdingProperties))
        : typeof data === type;
    });
}
export const hasTreasurySyncJsonTypes = (value: unknown) => hasJsonTypes(value, requestProperties);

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
  revision: { ...text, pattern: "^[0-9]+$" },
}, ["dryRun", "wallet", "at", "createdAssets", "applied", "skipped"]);
