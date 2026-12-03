import { createHmac } from "node:crypto";
import { Balances, filterHoldingsByMinUsd, isPositiveDecimal, record, records } from "./balances.ts";
import { endpointOrigin, environmentProxy, httpJson, HttpStatusError } from "./http.ts";

export type OkxOptions = {
  apiKey: string;
  secretKey: string;
  passphrase: string;
  baseUrl?: string;
  proxy?: string;
  minValueUsd?: string;
  includeTradingEquity?: boolean;
  onStakingUnavailable?: () => void;
};

class OkxApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("OKX 请求被拒绝，错误码 " + code);
    this.code = code;
  }
}

const balance = (value: unknown) => value === "" ? "0" : value;

const usdQuotes = ["USDT", "USDC", "USD"];

export async function fetchOkxBalances(options: OkxOptions, request = httpJson) {
  const origin = endpointOrigin(options.baseUrl ?? "https://www.okx.com");
  const proxy = options.proxy ?? environmentProxy();

  async function spotTickers() {
    const body = record(await request(new URL("/api/v5/market/tickers?instType=SPOT", origin), { proxy }));
    return body.code === "0" ? records(body.data) : [];
  }

  async function query(path: string) {
    const timestamp = new Date().toISOString();
    const signature = createHmac("sha256", options.secretKey)
      .update(timestamp + "GET" + path).digest("base64");
    const data = record(await request(new URL(path, origin), {
      proxy,
      headers: {
        "OK-ACCESS-KEY": options.apiKey,
        "OK-ACCESS-PASSPHRASE": options.passphrase,
        "OK-ACCESS-TIMESTAMP": timestamp,
        "OK-ACCESS-SIGN": signature,
      },
    }));
    if (data.code !== "0") {
      const code = typeof data.code === "string" && /^\d{5}$/.test(data.code) ? data.code : "未知";
      throw new OkxApiError(code);
    }
    return records(data.data);
  }

  const [funding, trading, savings, staking] = await Promise.all([
    query("/api/v5/asset/balances"),
    query("/api/v5/account/balance"),
    query("/api/v5/finance/savings/balance"),
    query("/api/v5/finance/staking-defi/orders-active").catch((error: unknown) => {
      const unsupported = (error instanceof HttpStatusError && !error.fromProxy && error.status === 404) ||
        (error instanceof OkxApiError && ["50038", "51735"].includes(error.code));
      if (!unsupported) throw error;
      options.onStakingUnavailable?.();
      return [];
    }),
  ]);
  const amounts = new Balances();
  for (const row of funding) amounts.add(row.ccy, balance(row.bal));
  for (const row of trading) {
    for (const detail of records(row.details)) {
      amounts.add(detail.ccy, balance(options.includeTradingEquity ? detail.eq : detail.cashBal));
    }
  }
  for (const row of savings) amounts.add(row.ccy, balance(row.amt));
  for (const order of staking) {
    const investments = order.investData === undefined ? [order] : records(order.investData);
    for (const row of investments) amounts.add(row.ccy, balance(row.amt));
  }
  const holdings = amounts.holdings();
  if (!isPositiveDecimal(options.minValueUsd)) return holdings;

  const tickerError = "无法获取交易所现货行情，已中止同步以避免尘埃资产写入";
  const prices = new Map<string, { price: string; priority: number }>();
  for (const row of await spotTickers().catch((cause: unknown) => { throw new Error(tickerError, { cause }); })) {
    if (typeof row.instId !== "string") continue;
    const [symbol, quote, extra] = row.instId.split("-");
    if (!symbol || extra !== undefined || symbol === quote) continue;
    const priority = usdQuotes.indexOf(quote);
    if (priority < 0 || (prices.get(symbol)?.priority ?? usdQuotes.length) <= priority) continue;
    prices.set(symbol, { price: typeof row.last === "string" ? row.last : "", priority });
  }
  const usdPrices = new Map([...prices].map(([symbol, { price }]) => [symbol, price]));
  if (![...usdPrices.values()].some(isPositiveDecimal)) throw new Error(tickerError);
  return filterHoldingsByMinUsd(holdings, usdPrices, options.minValueUsd);
}
