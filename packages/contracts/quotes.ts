/** Market data, read-only and never synchronised. Served by GET /v1/quotes and GET /v1/quotes/search. */
/** Asset kinds supported by market search. Fiat quotes use a known ISO currency code. */
export type AssetKind = "crypto" | "stock";
export type Quote = {
  /** Source key, as stored in `asset.quoteId`. */
  id: string;
  name: string;
  /** Price in the market currency, as a decimal string. */
  price: string;
  currency: string;
  /** Price converted to CNY, as a decimal string. */
  priceCNY: string;
  /** Change since the previous close, in percent; absent when the source has none. */
  changePercent?: number;
  /** Use the upstream observation time where available, else when the service retrieved it. */
  at: string;
  timeSource?: "market" | "retrieved";
};
export type Quotes = { quotes: Record<string, Quote>; missing: string[] };
export type QuoteMatch = {
  quoteId: string;
  name: string;
  symbol: string;
  kind: AssetKind;
  /** e.g. 美股, 港股, 沪市, 深市, 加密 */
  market: string;
  currency: string;
};
export type QuoteSearch = { results: QuoteMatch[] };
const marketQuoteIds = "coingecko:[a-z0-9-]{1,80}|tencent:(us[A-Z0-9.]{1,12}|hk[0-9]{5}|sh[0-9]{6}|sz[0-9]{6}|bj[0-9]{6})";
export const marketQuoteIdPattern = `^(${marketQuoteIds})$`;
export const quoteIdPattern = `^(${marketQuoteIds}|fx:[A-Z]{3})$`;
