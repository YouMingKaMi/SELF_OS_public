import { formatDecimal, parseDecimal } from "../../modules/treasury/index.ts";

export type ExchangeHolding = { symbol: string; quantity: string };

const exchangeDecimals = 36n;
export const exchangeScale = 10n ** exchangeDecimals;
const usdStablecoins = new Set(["USD", "USDT", "USDC", "FDUSD", "USDE", "DAI", "PYUSD", "TUSD", "USDP", "BUSD"]);
const contractDecimals = 12;
const roundingUnit = 10n ** (exchangeDecimals - BigInt(contractDecimals));
const exchangeDecimal = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?)0*(\d{1,9}))?$/;

export function parseExchangeDecimal(value: unknown): bigint | null {
  const match = typeof value === "string" ? exchangeDecimal.exec(value.trim()) : null;
  if (!match) return null;
  const [, sign, integer, fraction = "", exponentSign = "", exponentDigits = "0"] = match;
  const digits = (integer + fraction).replace(/^0+/, "");
  if (!digits) return 0n;
  const shift = exchangeDecimals + BigInt(exponentSign + exponentDigits) - BigInt(fraction.length);
  // Check the normalized width before allocating any powers of ten.
  const width = BigInt(digits.length) + shift;
  if (width > 18n + exchangeDecimals || width <= 0n) return null;
  if (shift >= 0n) return BigInt(sign + digits) * 10n ** shift;

  // Extra trailing zeroes do not increase the precision of the amount.
  const kept = Number(width);
  if (/[1-9]/.test(digits.slice(kept))) return null;
  return BigInt(sign + digits.slice(0, kept));
}

export function isPositiveDecimal(value?: string): boolean {
  return (parseExchangeDecimal(value) ?? 0n) > 0n;
}

export function filterHoldingsByMinUsd(
  holdings: ExchangeHolding[], usdPrices: ReadonlyMap<string, string>, minValueUsd?: string,
): ExchangeHolding[] {
  const minimum = parseExchangeDecimal(minValueUsd);
  if (minimum === null || minimum <= 0n) return holdings;

  // Quantity and price each contribute one factor of exchangeScale.
  const scaledMinimum = minimum * exchangeScale;
  return holdings.filter(({ symbol, quantity }) => {
    const price = parseExchangeDecimal(usdPrices.get(symbol) ?? (usdStablecoins.has(symbol) ? "1" : undefined));
    if (price === null || price <= 0n) return true;
    const amount = parseExchangeDecimal(quantity);
    return amount === null || amount * price >= scaledMinimum;
  });
}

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
      const parsed = parseExchangeDecimal(value);
      if (parsed === null) throw new Error("交易所余额超出支持的整数或小数精度");
      total += parsed;
    }
    this.amounts.set(symbol, total);
  }

  holdings(): ExchangeHolding[] {
    const holdings: ExchangeHolding[] = [];
    for (const [symbol, total] of this.amounts) {
      if (total < 0n) throw new Error("交易所返回负持仓，无法同步为非负余额");
      const rounded = (total + roundingUnit / 2n) / roundingUnit;
      if (rounded === 0n) continue;
      const quantity = formatDecimal(rounded, contractDecimals);
      if (parseDecimal(quantity) === null) throw new Error("合并后的余额超出支持的范围");
      holdings.push({ symbol, quantity });
    }
    return holdings.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }
}
