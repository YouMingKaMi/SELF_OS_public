import { createHmac } from "node:crypto";
import { Balances, record, records } from "./balances.ts";
import { endpointOrigin, environmentProxy, httpJson, HttpStatusError } from "./http.ts";

export type BinanceOptions = {
  apiKey: string;
  secretKey: string;
  baseUrl?: string;
  proxy?: string;
  onFundingUnavailable?: () => void;
};

export async function fetchBinanceBalances(options: BinanceOptions, request = httpJson) {
  const origin = endpointOrigin(options.baseUrl ?? "https://api.binance.com");
  const proxy = options.proxy ?? environmentProxy();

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

  const amounts = new Balances();
  for (const row of records(record(spot).balances)) {
    // The underlying asset of a flexible Earn receipt is already in the position list.
    if (typeof row.asset === "string" && row.asset.trim().toUpperCase().startsWith("LD")) continue;
    amounts.add(row.asset, row.free, row.locked);
  }
  if (funding === null) options.onFundingUnavailable?.();
  for (const row of records(funding ?? [])) amounts.add(row.asset, row.free, row.locked, row.freeze, row.withdrawing);
  for (const row of flexible) amounts.add(row.asset, row.totalAmount);
  for (const row of locked) amounts.add(row.asset, row.amount);
  return amounts.holdings();
}
