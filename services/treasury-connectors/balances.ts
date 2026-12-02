import { formatDecimal, parseDecimal } from "../../modules/treasury/index.ts";

export type ExchangeHolding = { symbol: string; quantity: string };

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("交易所返回的余额格式无效");
  return value as Record<string, unknown>;
}

export function records(value: unknown) {
  if (!Array.isArray(value)) throw new Error("交易所返回的余额列表无效");
  return value.map(record);
}

export class Balances {
  private amounts = new Map<string, bigint>();

  add(asset: unknown, ...values: unknown[]) {
    const symbol = typeof asset === "string" ? asset.trim().toUpperCase() : "";
    if (!symbol || symbol.length > 32) throw new Error("交易所返回的资产符号无效");
    let total = this.amounts.get(symbol) ?? 0n;
    for (const value of values) {
      const parsed = typeof value === "string" ? parseDecimal(value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")) : null;
      if (parsed === null) throw new Error("交易所余额超出支持的整数或小数精度");
      total += parsed;
    }
    this.amounts.set(symbol, total);
  }

  holdings(): ExchangeHolding[] {
    const holdings: ExchangeHolding[] = [];
    for (const [symbol, total] of this.amounts) {
      if (total < 0n) throw new Error("交易所返回负持仓，无法同步为非负余额");
      if (total === 0n) continue;
      const quantity = formatDecimal(total, 12);
      if (parseDecimal(quantity) === null) throw new Error("合并后的余额超出支持的范围");
      holdings.push({ symbol, quantity });
    }
    return holdings.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }
}
