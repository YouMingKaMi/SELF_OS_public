import { createHmac } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { TreasuryCostEvent, TreasuryEarnYield } from "../../packages/contracts/treasury-sync.ts";
import { formatDecimal, parseDecimal } from "../../modules/treasury/index.ts";
import { Balances, exchangeScale, filterHoldingsByMinUsd, isPositiveDecimal, parseExchangeDecimal, record, records } from "./balances.ts";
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

export type OkxSyncOptions = OkxOptions & { accountId: string; costSymbols: readonly string[]; sinceMs?: number };

class OkxApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("OKX 请求被拒绝，错误码 " + code);
    this.code = code;
  }
}

const balance = (value: unknown) => value === "" ? "0" : value;

const usdQuotes = ["USDT", "USDC", "USD"];

function okxClient(options: OkxOptions, request: typeof httpJson) {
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

  return { query, spotTickers };
}

type OkxClient = ReturnType<typeof okxClient>;

export async function fetchOkxBalances(options: OkxOptions, request = httpJson) {
  return readBalances(options, okxClient(options, request), new Set());
}

async function readBalances(options: OkxOptions, { query, spotTickers }: OkxClient, tracked: ReadonlySet<string>) {
  const [funding, trading, savings, staking] = await Promise.all([
    query("/api/v5/asset/balances"),
    query("/api/v5/account/balance"),
    query("/api/v5/finance/savings/balance"),
    query("/api/v5/finance/staking-defi/orders-active").catch((error: unknown) => {
      const unsupported = (error instanceof HttpStatusError && !error.fromProxy && error.status === 404) ||
        (error instanceof OkxApiError && ["50038", "51735"].includes(error.code));
      if (!unsupported) throw error;
      if (tracked.size) throw new Error("OKX 链上赚币余额不可读取，已中止成本同步", { cause: error });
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
  for (const symbol of tracked)
    if (!holdings.some((holding) => holding.symbol === symbol)) holdings.push({ symbol, quantity: "0" });
  if (!isPositiveDecimal(options.minValueUsd) || (tracked.size > 0 && holdings.every(({ symbol }) => tracked.has(symbol)))) return holdings;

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
  const retained = new Set(filterHoldingsByMinUsd(holdings, usdPrices, options.minValueUsd).map(({ symbol }) => symbol));
  return holdings.filter(({ symbol }) => tracked.has(symbol) || retained.has(symbol));
}

const dayMs = 86_400_000;
const pageSize = 100;
const costScale = 1_000_000_000_000n;
const recurring = "/api/v5/tradingBot/recurring";
const malformed = () => new Error("OKX 返回的成本记录格式无效");

function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^\d+$/.test(value)) throw malformed();
  return value;
}

function milliseconds(value: unknown): number {
  const time = Number(identifier(value));
  if (!Number.isSafeInteger(time) || time <= 0 || time > 8.64e15) throw malformed();
  return time;
}

function exactAmount(value: unknown): bigint {
  const amount = parseExchangeDecimal(value);
  if (amount === null) throw malformed();
  return amount;
}

function asContract(amount: bigint, scale = exchangeScale) {
  const quantity = formatDecimal(amount * costScale / scale, 12);
  if (parseDecimal(quantity) === null) throw malformed();
  return quantity;
}

async function* pages(
  query: OkxClient["query"], path: string, cursor: "algoId" | "ordId" | "ts", params: Record<string, string> = {},
) {
  const search = new URLSearchParams({ ...params, limit: String(pageSize) });
  const byTimestamp = cursor === "ts";
  const stalled = () => new Error("OKX 成本记录分页未推进");
  let boundary: bigint | undefined;
  for (;;) {
    const rows = await query(path + "?" + search);
    const keys = rows.map((row) => BigInt(identifier(row[cursor])));
    if (byTimestamp && boundary !== undefined && keys[0] !== boundary) throw stalled();
    if (keys.some((key, index) => {
      const previous = index ? keys[index - 1] : boundary;
      return previous !== undefined && (byTimestamp ? key > previous : key >= previous);
    })) throw stalled();
    if (rows.length < pageSize) {
      yield* rows;
      return;
    }
    const oldest = keys[keys.length - 1];
    if (oldest === boundary) throw stalled();
    // A full page can split a timestamp group. The exclusive cursor rereads the whole group on the next page.
    yield* (byTimestamp ? rows.slice(0, keys.indexOf(oldest)) : rows);
    boundary = oldest;
    search.set("after", byTimestamp ? String(oldest + 1n) : identifier(rows[rows.length - 1][cursor]));
  }
}

export async function fetchOkxSyncData(options: OkxSyncOptions, request = httpJson) {
  const client = okxClient(options, request);
  const tracked = new Set(options.costSymbols.map((symbol) => symbol.trim().toUpperCase()));
  const sinceMs = options.sinceMs ?? 0;
  if (!Number.isSafeInteger(sinceMs) || sinceMs < 0) throw malformed();
  const from = Math.max(0, sinceMs - dayMs);
  const costEvents: TreasuryCostEvent[] = [];
  const earnYields: TreasuryEarnYield[] = [];
  const inFlight = new Set<string>();
  const unpricedFees = new Set<string>();

  if (tracked.size) {
    if (!/^[\w.-]{1,32}$/.test(options.accountId) || [...tracked].some((symbol) => !/^[A-Z0-9]{1,32}$/.test(symbol)))
      throw malformed();
    const plans = new Set<string>();
    for (const suffix of ["orders-algo-pending", "orders-algo-history"]) {
      for await (const row of pages(client.query, recurring + "/" + suffix, "algoId")) {
        const coins = records(row.recurringList);
        if (coins.some(({ ccy }) => typeof ccy !== "string" || !ccy)) throw malformed();
        if (!coins.some(({ ccy }) => tracked.has(String(ccy)))) continue;
        // History is paginated by creation ID. Recently stopped older plans can appear on later pages.
        if (suffix === "orders-algo-history" && milliseconds(row.uTime || row.cTime) < from) continue;
        plans.add(identifier(row.algoId));
      }
    }

    for (const algoId of plans) {
      for await (const row of pages(client.query, recurring + "/sub-orders", "ordId", { algoId })) {
        if (typeof row.instId !== "string" || !row.instId.includes("-")) throw malformed();
        const [symbol, quote] = row.instId.split("-");
        if (!tracked.has(symbol) || row.side === "sell") continue;
        if (row.side !== "buy") throw malformed();
        if (["live", "partially_filled", "cancelling"].includes(String(row.state))) {
          inFlight.add(symbol);
          continue;
        }
        if (row.state !== "filled" && row.state !== "canceled" && row.state !== "cancelled") throw malformed();
        const time = milliseconds(row.uTime || row.cTime);
        if (time < from) continue;
        const filled = exactAmount(row.accFillSz || "0");
        if (filled === 0n && row.state !== "filled") continue;
        const price = exactAmount(row.avgPx);
        if (filled <= 0n || price <= 0n) throw malformed();
        const fee = exactAmount(row.fee === "" ? "0" : row.fee);
        const baseFee = row.feeCcy === symbol;
        if (!usdQuotes.includes(quote) || (fee !== 0n && !baseFee && !usdQuotes.includes(String(row.feeCcy)))) {
          unpricedFees.add(symbol);
          continue;
        }
        const net = filled + (baseFee ? fee : 0n);
        const spent = filled * price - (baseFee ? 0n : fee) * exchangeScale;
        if (net <= 0n || spent < 0n) throw malformed();
        const quantity = asContract(net);
        const amount = asContract(spent, exchangeScale ** 2n);
        if (quantity === "0") throw malformed();
        costEvents.push({
          symbol, at: new Date(time).toISOString(), quantity, amount,
          sourceId: "okx:recurring:" + options.accountId + ":" + algoId + ":" + identifier(row.ordId),
        });
      }
    }

    const earnFrom = Math.max(from, Date.now() - 31 * dayMs);
    let previousEarnRequest = -Infinity;
    const readEarnPage: OkxClient["query"] = async (path) => {
      // A month of hourly earnings exceeds OKX's six-requests-per-second limit.
      const delay = previousEarnRequest + 175 - Date.now();
      if (delay > 0) await setTimeout(delay);
      previousEarnRequest = Date.now();
      return client.query(path);
    };
    for (const symbol of tracked) {
      const earningsByTime = new Map<number, bigint>();
      for await (const row of pages(readEarnPage, "/api/v5/finance/savings/lending-history", "ts", { ccy: symbol })) {
        if (row.ccy !== symbol) throw malformed();
        const time = milliseconds(row.ts);
        if (time < earnFrom) break;
        const earnings = exactAmount(row.earnings);
        if (earnings > 0n) earningsByTime.set(time, (earningsByTime.get(time) ?? 0n) + earnings);
      }
      for (const [time, total] of earningsByTime) {
        const quantity = asContract(total);
        // Report precision below the contract unit as unresolved rather than recording fabricated zero-cost quantity.
        if (quantity === "0") throw new Error("OKX 收益低于国库支持的数量精度");
        earnYields.push({
          symbol, at: new Date(time).toISOString(), quantity,
          sourceId: "okx:earn:" + options.accountId + ":" + symbol + ":" + time,
        });
      }
    }
  }

  const at = new Date().toISOString();
  const holdings = await readBalances(options, client, tracked);
  return { at, holdings, costEvents, earnYields, inFlight: [...inFlight], unpricedFees: [...unpricedFees] };
}
