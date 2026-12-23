import { createHmac } from "node:crypto";
import { type ExchangeHolding, Balances, filterHoldingsByMinUsd, isPositiveDecimal, record, records } from "./balances.ts";
import { endpointOrigin, environmentProxy, httpJson, HttpStatusError } from "./http.ts";

export type BinanceOptions = {
  apiKey: string;
  secretKey: string;
  baseUrl?: string;
  proxy?: string;
  minValueUsd?: string;
  onFiltered?: (symbols: string[], balances: ExchangeHolding[]) => void;
  onFundingUnavailable?: () => void;
};

const usdQuotes = ["USDT", "USDC", "FDUSD", "USD"];
const unsupportedUsdSuffixes = ["BUSD", "TUSD", "PYUSD"];

export function binanceClient(options: BinanceOptions, request = httpJson) {
  const origin = endpointOrigin(options.baseUrl ?? "https://api.binance.com");
  const proxy = options.proxy ?? environmentProxy();

  async function spotTickers() {
    return records(await request(new URL("/api/v3/ticker/price", origin), { proxy }));
  }

  async function query(path: string, method: "GET" | "POST" = "GET", fields: Record<string, string> = {}) {
    const params = new URLSearchParams({ ...fields, timestamp: String(Date.now()), recvWindow: "10000" });
    params.append("signature", createHmac("sha256", options.secretKey).update(params.toString()).digest("hex"));
    const url = new URL(path, origin);
    if (method === "GET") url.search = params.toString();
    try {
      return await request(url, {
        method, proxy,
        headers: {
          "X-MBX-APIKEY": options.apiKey,
          ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        body: method === "POST" ? params.toString() : undefined,
      });
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 451)
        throw new Error("Binance HTTP 451：当前出口受地区限制。若账户和服务条款允许，请用 --proxy 或配置 proxy 指向可用地区的 HTTP CONNECT 代理（例如服务支持的新加坡、日本、香港或台湾出口），或联系 Binance 确认账户适用的区域 API。");
      throw error;
    }
  }

  return {query, spotTickers};
}

export async function fetchBinanceBalances(options: BinanceOptions, request = httpJson) {
  const {query, spotTickers} = binanceClient(options, request);
  async function positions(kind: "flexible" | "locked") {
    const result: Record<string, unknown>[] = [];
    let expected: number | undefined;
    for (let page = 1; page <= 1000; page++) {
      const body = record(await query("/sapi/v1/simple-earn/" + kind + "/position", "GET", {
        size: "100", current: String(page),
      }));
      const rows = records(body.rows);
      const total = body.total;
      if (rows.length > 100 || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 ||
          (expected !== undefined && expected !== total) || result.length + rows.length > total)
        throw new Error("Binance Simple Earn 分页数据不一致，请重试");
      result.push(...rows);
      if (result.length === total) return result;
      if (!rows.length) break;
      expected = total;
    }
    throw new Error("Binance Simple Earn 分页未完整返回，请重试");
  }

  const [spot, funding, flexible, locked] = await Promise.all([
    query("/api/v3/account", "GET", { omitZeroBalances: "true" }),
    query("/sapi/v1/asset/get-funding-asset", "POST"),
    positions("flexible"),
    positions("locked"),
  ]);

  const receipts = new Set(flexible.map(row => "LD" + String(row.asset).trim().toUpperCase()));
  const amounts = new Balances();
  for (const row of records(record(spot).balances)) {
    // The underlying asset of a flexible Earn receipt is already in the position list.
    if (typeof row.asset === "string" && receipts.has(row.asset.trim().toUpperCase())) continue;
    amounts.add(row.asset, row.free, row.locked);
  }
  if (funding === null) options.onFundingUnavailable?.();
  for (const row of records(funding ?? [])) amounts.add(row.asset, row.free, row.locked, row.freeze, row.withdrawing);
  for (const row of flexible) amounts.add(row.asset, row.totalAmount);
  for (const row of locked) amounts.add(row.asset, row.amount);
  const holdings = amounts.holdings();
  if (!isPositiveDecimal(options.minValueUsd)) return holdings;

  const tickerError = "无法获取交易所现货行情，已中止同步以避免尘埃资产写入";
  const prices = new Map<string, { price: string; priority: number }>();
  for (const row of await spotTickers().catch((cause: unknown) => { throw new Error(tickerError, { cause }); })) {
    const pair = row.symbol;
    if (typeof pair !== "string") continue;
    // These unsupported quotes also end in USD. Avoid attributing their prices to another asset.
    if (unsupportedUsdSuffixes.some((quote) => pair.endsWith(quote))) continue;
    const priority = usdQuotes.findIndex((quote) => pair.endsWith(quote));
    if (priority < 0) continue;
    const quote = usdQuotes[priority];
    const symbol = pair.slice(0, -quote.length);
    if (!symbol || symbol === quote || (prices.get(symbol)?.priority ?? usdQuotes.length) <= priority) continue;
    prices.set(symbol, { price: typeof row.price === "string" ? row.price : "", priority });
  }
  const usdPrices = new Map([...prices].map(([symbol, { price }]) => [symbol, price]));
  if (![...usdPrices.values()].some(isPositiveDecimal)) throw new Error(tickerError);
  const keep = filterHoldingsByMinUsd(holdings, usdPrices, options.minValueUsd);
  const retained = new Set(keep.map(row => row.symbol));
  const hidden = holdings.filter(row => !retained.has(row.symbol));
  options.onFiltered?.(hidden.map(row => row.symbol), hidden);
  return keep;
}
