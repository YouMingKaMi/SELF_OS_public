import { useState } from "react";
import { saveEdit, type AnyEntity as Entity, type Data } from "../data/entities.ts";
import { businessMinute, str, today } from "../ui/shared.tsx";
import {
  formatDecimal,
  isCostOnlyEntry,
  isStablecoinAsset,
  parseDecimal,
  parseQuote,
  type TreasuryCost,
} from "../../../../modules/treasury/index.ts";

const SCALE = 10n ** 12n;
const SIGNED_DECIMAL_RE = /^-?\d{1,18}(\.\d{1,12})?$/;
const UNSIGNED_DECIMAL_RE = /^\d{1,18}(\.\d{1,12})?$/;

const SIGNS: Record<string, string> = {
  CNY: "¥",
  USD: "$",
  HKD: "HK$",
  EUR: "€",
  JPY: "JP¥",
  GBP: "£",
};

export function costCurrencyOf(asset: Entity): string {
  return str(asset, "currency") || (asset.data.kind === "crypto" ? "USD" : "CNY");
}

export function costSign(currency: string): string {
  return SIGNS[currency] ?? `${currency} `;
}

export function formatCostNumber(
  value: number,
  currency: string,
  options?: { signed?: boolean; unitPrice?: boolean },
): string {
  const signed = options?.signed ?? false;
  const abs = Math.abs(value);
  const maxFrac = options?.unitPrice && abs > 0 && abs < 1 ? 6 : 2;
  const prefix = value < 0 ? "−" : signed && value > 0 ? "+" : "";
  return (
    prefix +
    costSign(currency) +
    abs.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: maxFrac,
    })
  );
}

/** Format a 10^12-scaled bigint strictly in the asset's own cost currency (never converted to CNY). */
export function formatCostScaled(
  scaled: bigint | null | undefined,
  currency: string,
  options?: { signed?: boolean; unitPrice?: boolean; empty?: string },
): string {
  if (scaled === null || scaled === undefined) return options?.empty ?? "—";
  const num = Number(formatDecimal(scaled, 12));
  if (!Number.isFinite(num)) return options?.empty ?? "—";
  return formatCostNumber(num, currency, options);
}

export function formatReturnPct(scaled: bigint | null | undefined): string {
  if (scaled === null || scaled === undefined) return "—";
  const num = Number(formatDecimal(scaled, 6));
  if (!Number.isFinite(num)) return "—";
  const prefix = num < 0 ? "−" : num > 0 ? "+" : "";
  return `${prefix}${Math.abs(num).toFixed(2)}%`;
}

export function formatQuantity(scaled: bigint | null | undefined): string {
  if (scaled == null) return "未知";
  const [whole, fraction] = formatDecimal(scaled, 12).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? grouped + "." + fraction : grouped;
}

function roundDecimalString(raw: string, decimals: number): string {
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholeRaw, fracRaw = ""] = unsigned.split(".");
  if (decimals <= 0) {
    const carry = fracRaw[0] && fracRaw[0] >= "5" ? 1n : 0n;
    const rounded = BigInt(wholeRaw || "0") + carry;
    return (negative && rounded > 0n ? "-" : "") + rounded.toString();
  }
  const padded = fracRaw.padEnd(decimals + 1, "0");
  const keepDigits = BigInt((wholeRaw || "0") + padded.slice(0, decimals));
  const carry = padded[decimals] >= "5" ? 1n : 0n;
  const total = keepDigits + carry;
  if (total === 0n) return "0";
  const digits = total.toString().padStart(decimals + 1, "0");
  const intPart = digits.slice(0, digits.length - decimals);
  const fracPart = digits.slice(digits.length - decimals).replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return fracPart ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

/**
 * Compact display quantity for overview lists and flow rows:
 * - Stablecoins / fiat / stocks: max 2 decimal places (trimmed trailing zeros; tiny non-zero falls back to 4 sig figs)
 * - Crypto (BTC/ETH/etc.): >=100 -> 2 decimals, >=1 -> 4 decimals, <1 -> 4 significant fractional digits (e.g. 0.01461 BTC, 0.1019 ETH)
 * Detail views ("总数量") and editors continue using full 12-decimal `formatQuantity`.
 */
export function formatCompactQuantity(
  scaled: bigint | null | undefined,
  asset?: Entity | { data?: { kind?: unknown; symbol?: unknown; quoteId?: unknown; name?: unknown } },
): string {
  if (scaled == null) return "未知";
  if (scaled === 0n) return "0";
  const raw = formatDecimal(scaled, 12);
  const unsigned = raw.startsWith("-") ? raw.slice(1) : raw;
  const [wholeRaw, fracRaw = ""] = unsigned.split(".");
  const kind = typeof asset?.data?.kind === "string" ? asset.data.kind : "";
  const isTwoDecKind =
    kind === "stock" ||
    kind === "fiat" ||
    (asset ? isStablecoinAsset(asset as Entity) : false);

  let rounded: string;
  if (isTwoDecKind) {
    rounded = roundDecimalString(raw, 2);
    if (rounded === "0") {
      const leadZeros = fracRaw.match(/^0*/)?.[0].length ?? 0;
      rounded = roundDecimalString(raw, Math.min(12, leadZeros + 4));
    }
  } else {
    const wholeVal = BigInt(wholeRaw || "0");
    if (wholeVal >= 100n) {
      rounded = roundDecimalString(raw, 2);
    } else if (wholeVal >= 1n) {
      rounded = roundDecimalString(raw, 4);
    } else {
      const leadZeros = fracRaw.match(/^0*/)?.[0].length ?? 0;
      rounded = roundDecimalString(raw, Math.min(12, leadZeros + 4));
    }
  }
  const neg = rounded.startsWith("-");
  const [w, f] = (neg ? rounded.slice(1) : rounded).split(".");
  const grouped = w.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + (f ? `${grouped}.${f}` : grouped);
}

/** Unit label next to asset quantity: numeric stock tickers (e.g. 01810) use "股" so digits never mash together. */
export function assetQuantityUnit(asset?: Entity): string {
  if (!asset) return "";
  const sym = str(asset, "symbol").trim();
  if (asset.data.kind === "stock" && /^\d+$/.test(sym)) return "股";
  return sym;
}

/** Subtle ticker shown next to stock name when symbol is numeric (e.g. 小米 01810). */
export function assetTitleCode(asset?: Entity): string {
  if (!asset) return "";
  const sym = str(asset, "symbol").trim();
  if (asset.data.kind === "stock" && /^\d+$/.test(sym)) return sym;
  return "";
}

export function formatSignedQty(scaled: bigint): string {
  return (scaled < 0n ? "−" : scaled > 0n ? "+" : "") + formatQuantity(scaled < 0n ? -scaled : scaled);
}

/** Single-pass signed decimal normalization: drops one leading `+` without allowing spaces after it. */
export function normalizeSignedDecimal(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;
}

export function isValidSignedDecimal(normalized: string): boolean {
  return SIGNED_DECIMAL_RE.test(normalized);
}

export function isValidUnsignedDecimal(trimmed: string): boolean {
  return UNSIGNED_DECIMAL_RE.test(trimmed);
}

/** Exact scaled multiplication (qty * unitPrice), truncated toward zero at 12 decimals. */
export function multiplyCostDecimal(qtyNormalized: string, unitPriceTrimmed: string): string | null {
  if (!SIGNED_DECIMAL_RE.test(qtyNormalized) || !UNSIGNED_DECIMAL_RE.test(unitPriceTrimmed)) return null;
  const q = parseDecimal(qtyNormalized);
  const p = parseDecimal(unitPriceTrimmed);
  if (q === null || q <= 0n || p === null || p < 0n) return null;
  const total = (q * p) / SCALE;
  const formatted = formatDecimal(total, 12);
  return UNSIGNED_DECIMAL_RE.test(formatted) ? formatted : null;
}

/** Exact scaled division (totalAmount / qty) for pre-filling unit price when editing. */
export function divideCostDecimal(totalStr: string, qtyStr: string): string {
  const total = parseDecimal(totalStr.trim());
  const qty = parseDecimal(qtyStr.trim());
  if (total === null || total < 0n || qty === null || qty <= 0n) return "";
  const unit = (total * SCALE) / qty;
  return formatDecimal(unit, 8);
}

/** Build next `asset.data` for `saveEdit`, atomically setting or clearing all 3 baseline fields. */
export function buildCostBasisData(
  base: Data,
  input: { at: string; quantity: string; amount: string } | null,
): Data {
  const next: Data = { ...base };
  if (!input) {
    delete next.costBasisAt;
    delete next.costBasisQuantity;
    delete next.costBasisAmount;
    return next;
  }
  next.costBasisAt = input.at;
  next.costBasisQuantity = input.quantity;
  next.costBasisAmount = input.amount;
  return next;
}

export function toLocalDateTimeValue(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return toLocalDateTimeValue(new Date().toISOString());
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function fromLocalDateTimeValue(local: string): string {
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
}

export function isValidLocalDateTime(local: string): boolean {
  return Boolean(local.trim()) && Number.isFinite(Date.parse(local));
}

export type CostBasisMode = "holding" | "zero";

export const COST_AUTOMATION_GUIDE: readonly {
  title: string;
  items: readonly string[];
}[] = [
  {
    title: "记账四种方式怎么选",
    items: [
      "买入：加仓时填成交单价或实付总金额（含手续费），系统自动摊算新均价；若为股票拆股、送股、分红再投或链上手动领息，勾选「0 成本增股」即可按 0 成本摊薄均价。",
      "卖出：减仓按当前均价同比例扣减剩余成本；可选填卖出单价或扣费后实得总额，系统自动累计「已实现盈亏」（清仓后仍保留）。",
      "划转：把同一标的从一个钱包/交易所转到另一个时使用，系统原子记一出一入，不影响成本均价。",
      "校对余额：仅用于修正盘点数量差额，不计入买卖成本；日常加减仓请用「买入 / 卖出」。",
    ],
  },
  {
    title: "哪些会自动同步、哪些免计均价",
    items: [
      "按连接设置采集欧易定投、生息或现货成交。空仓起算含该时刻，已有持仓只统计之后的交易。",
      "收益仅含已记录成交。数量相符也可能缺少往返买卖或费用。同步过余额后请选「只补成本」。",
      "法币现金（CNY / USD / HKD 等）与稳定币（USDT / USDC 等）不统计持仓均价与浮盈亏；稳定币仍支持按日汇总 OKX 余币宝利息收益。",
    ],
  },
  {
    title: "什么时候会提示「待核对」",
    items: [
      "同一标的跨钱包合并算总均价；若某钱包发生了未记录成本的现货买卖、充提或直接覆盖余额，导致成本覆盖数量与实际持仓不一致时，会亮起「待核对」并标出真实差额。",
      "出现差额时仍会展示已覆盖持仓的均价与浮盈亏，补记对应买卖或点「校准基线」即可恢复「数量相符」。",
    ],
  },
];

export function formatCostDate(
  iso: string,
  options?: { includeTime?: boolean },
): string {
  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return iso.slice(0, 10);
  const local = businessMinute(instant);
  const start = local.slice(0, 4) === today().slice(0, 4) ? 5 : 0;
  const datePart = local.slice(start, 10).replaceAll("-", "/");
  return options?.includeTime ? datePart + " " + local.slice(11) : datePart;
}

export function isZeroCostBasis(asset: Entity, cost: TreasuryCost): boolean {
  if (!cost.hasBasis) return false;
  return parseDecimal(str(asset, "costBasisQuantity")) === 0n;
}

/** Shared cost-basis editor draft (holding snapshot vs zero-position clean slate). */
export function useCostBasisDraft(asset: Entity, actualQuantity: bigint) {
  const [baseAsset] = useState<Entity>(() => asset);
  const currency = costCurrencyOf(baseAsset);
  const symbol = str(baseAsset, "symbol") || str(baseAsset, "name");
  const initialBasisAt = str(baseAsset, "costBasisAt");
  const hasExisting = Boolean(initialBasisAt);
  const rawInitialQty = hasExisting ? str(baseAsset, "costBasisQuantity") : "";
  const initialQtyScaled = hasExisting && isValidUnsignedDecimal(rawInitialQty)
    ? parseDecimal(rawInitialQty)
    : null;
  const initialMode: CostBasisMode =
    hasExisting && initialQtyScaled === 0n ? "zero" : "holding";
  const initialQty =
    hasExisting && initialQtyScaled !== 0n
      ? rawInitialQty
      : actualQuantity > 0n
        ? formatDecimal(actualQuantity, 12)
        : "";
  const initialAmount = hasExisting && initialQtyScaled !== 0n ? str(baseAsset, "costBasisAmount") : "";
  const initialUnitPrice =
    hasExisting && initialQtyScaled !== 0n ? divideCostDecimal(initialAmount, initialQty) : "";

  const [mode, setMode] = useState<CostBasisMode>(initialMode);
  const [exactAtIso, setExactAtIso] = useState(() =>
    hasExisting ? initialBasisAt : new Date().toISOString(),
  );
  const [atLocal, setAtLocal] = useState(() =>
    toLocalDateTimeValue(hasExisting ? initialBasisAt : exactAtIso),
  );
  const [atTouched, setAtTouched] = useState(false);
  const [unitPrice, setUnitPrice] = useState(initialUnitPrice);
  const [quantity, setQuantity] = useState(initialQty);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const qtyTrim = quantity.trim();
  const priceTrim = unitPrice.trim();
  const parsedQty = isValidUnsignedDecimal(qtyTrim) ? parseDecimal(qtyTrim) : null;
  const unchangedCost =
    mode === "holding" &&
    hasExisting &&
    parsedQty !== null &&
    initialQtyScaled !== null &&
    initialQtyScaled > 0n &&
    parsedQty === initialQtyScaled &&
    priceTrim === initialUnitPrice &&
    Boolean(initialAmount);
  const totalAmountStr =
    mode === "zero"
      ? "0"
      : unchangedCost
        ? initialAmount
        : multiplyCostDecimal(qtyTrim, priceTrim);
  const totalScaled = totalAmountStr ? parseDecimal(totalAmountStr) : null;
  const atValid = !atTouched || (isValidLocalDateTime(atLocal) && Date.parse(atLocal) <= Date.now());
  const valid =
    mode === "zero"
      ? atValid && !saving
      : parsedQty !== null &&
        parsedQty > 0n &&
        isValidUnsignedDecimal(priceTrim) &&
        totalAmountStr !== null &&
        atValid &&
        !saving;

  function onChangeAtLocal(nextLocal: string) {
    setAtLocal(nextLocal);
    setAtTouched(true);
  }

  function fillCurrentHolding() {
    setQuantity(formatDecimal(actualQuantity, 12));
    if (!atTouched) {
      const nowIso = new Date().toISOString();
      setExactAtIso(nowIso);
      setAtLocal(toLocalDateTimeValue(nowIso));
    }
  }

  async function save(): Promise<boolean> {
    if (!valid || !totalAmountStr) return false;
    setSaving(true);
    setError("");
    try {
      const resolvedAt =
        mode === "zero" || atTouched ? fromLocalDateTimeValue(atLocal) : exactAtIso;
      const edited = buildCostBasisData(baseAsset.data, {
        at: resolvedAt,
        quantity: mode === "zero" ? "0" : qtyTrim,
        amount: mode === "zero" ? "0" : totalAmountStr,
      });
      await saveEdit("asset", baseAsset.id, baseAsset.data, edited);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
      setSaving(false);
      return false;
    }
  }

  async function clear(): Promise<boolean> {
    setSaving(true);
    setError("");
    try {
      const edited = buildCostBasisData(baseAsset.data, null);
      await saveEdit("asset", baseAsset.id, baseAsset.data, edited);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "清除失败");
      setSaving(false);
      return false;
    }
  }

  return {
    baseAsset,
    currency,
    symbol,
    hasExisting,
    mode,
    setMode,
    unitPrice,
    setUnitPrice,
    quantity,
    setQuantity,
    atLocal,
    onChangeAtLocal,
    fillCurrentHolding,
    totalScaled,
    valid,
    saving,
    error,
    save,
    clear,
  };
}

export type CostChartPoint = {
  x: string;
  y: number | null;
  label?: string;
};

/**
 * Prepare average-cost curve points.
 * Keeps every basis, buy, sell (including null full-close breaks) and the final point,
 * while collapsing consecutive same-day yield runs without crossing buy/sell/close boundaries.
 */
export function costCurvePoints(cost: TreasuryCost): CostChartPoint[] {
  const raw = cost.points;
  if (!raw.length) return [];

  const dated = raw.map(p => {
    const instant = Date.parse(p.at);
    const local = Number.isFinite(instant) ? businessMinute(instant) : "";
    return { p, local, day: local.slice(0, 10) };
  });
  const selected = dated.filter(({ p, day }, i) => {
    const next = dated[i + 1];
    return !(day && p.kind === "yield" && next?.p.kind === "yield" && next.day === day);
  });
  const nowYear = today().slice(0, 4);
  const dayCounts = new Map<string, number>();
  for (const { day } of selected) dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);

  return selected.map(({ p, local, day }) => {
    const y = p.averageCost === null ? null : Number(formatDecimal(p.averageCost, 12));
    let label = p.at.slice(5, 10);
    if (day) {
      const [year, month, date] = day.split("-");
      const base = year !== nowYear
        ? `${year}/${Number(month)}/${Number(date)}`
        : `${Number(month)}月${Number(date)}日`;
      label = (dayCounts.get(day) ?? 0) > 1 ? base + " " + local.slice(11) : base;
    }
    return {
      x: p.at,
      y: y !== null && Number.isFinite(y) ? y : null,
      label,
    };
  });
}

export type CostHistoryRow = {
  id: string;
  at: string;
  title: string;
  subtitle: string;
  amountText: string;
  badge?: string;
};

/** Build trade/DCA/baseline rows strictly from the events accepted by `treasuryCosts` (excludes Simple Earn yields). */
export function buildCostTradeHistory(
  asset: Entity,
  entries: Entity[],
  cost: TreasuryCost,
): CostHistoryRow[] {
  const symbol = str(asset, "symbol") || str(asset, "name");
  const acceptedIds = new Set(
    cost.points.filter((p) => p.kind !== "basis").map((p) => p.id),
  );
  const rows: CostHistoryRow[] = [];

  const relevant = entries
    .filter((e) => !e.deleted && acceptedIds.has(e.id) && !(e.data.costKind === "yield" && isCostOnlyEntry(e)))
    .sort((a, b) => Date.parse(str(b, "at")) - Date.parse(str(a, "at")) || b.id.localeCompare(a.id));

  for (const e of relevant) {
    const kind = e.data.costKind;
    const pure = isCostOnlyEntry(e);
    const delta = parseDecimal(str(e, "quantity"));
    if (delta === null) continue;
    const q = parseDecimal(str(e, "costQuantity")) ?? (pure ? 0n : delta < 0n ? -delta : delta);
    if (q <= 0n) continue;

    if (kind === "buy" && (pure || delta > 0n)) {
      const amount = parseDecimal(str(e, "costAmount"));
      if (amount === null || amount < 0n) continue;
      const unitAvg = (amount * SCALE) / q;
      const reason = str(e, "reason");
      rows.push({
        id: e.id,
        at: str(e, "at"),
        title: reason || (str(e, "costSourceId").includes(":spot:") ? "现货买入" : e.data.costSourceId ? "自动定投买入" : pure ? "补记买入" : "手动买入"),
        subtitle: `+${formatDecimal(q, 8)} ${symbol} · 单价 ${formatCostScaled(unitAvg, cost.currency, { unitPrice: true })}`,
        amountText: formatCostScaled(amount, cost.currency),
        badge: e.data.costSourceId ? "自动" : undefined,
      });
    } else if (kind === "sell" && (delta < 0n || pure)) {
      const reason = str(e, "reason");
      const proceeds = parseDecimal(str(e, "costAmount"));
      const unitAvg = proceeds !== null && proceeds >= 0n ? (proceeds * SCALE) / q : null;
      rows.push({
        id: e.id,
        at: str(e, "at"),
        title: reason || (e.data.costSourceId ? "现货卖出" : pure ? "补记卖出" : "手动卖出"),
        subtitle: unitAvg !== null
          ? `−${formatDecimal(q, 8)} ${symbol} · 卖出单价 ${formatCostScaled(unitAvg, cost.currency, { unitPrice: true })}`
          : `−${formatDecimal(q, 8)} ${symbol} · 按原均价扣减成本`,
        amountText: proceeds !== null && proceeds >= 0n ? formatCostScaled(proceeds, cost.currency) : "卖出",
      });
    } else if (kind === "yield" && !pure && delta > 0n) {
      const reason = str(e, "reason");
      rows.push({
        id: e.id,
        at: str(e, "at"),
        title: reason || "0 成本增股 / 分红",
        subtitle: `+${formatDecimal(q, 8)} ${symbol} · 按 0 成本摊薄均价`,
        amountText: `${costSign(cost.currency)}0.00`,
        badge: "零成本",
      });
    }
  }

  if (cost.hasBasis) {
    const basisAt = str(asset, "costBasisAt");
    const basisQty = parseDecimal(str(asset, "costBasisQuantity"));
    const basisAmount = parseDecimal(str(asset, "costBasisAmount"));
    if (basisQty !== null && basisAmount !== null) {
      if (basisQty === 0n) {
        rows.push({
          id: `basis:${asset.id}`,
          at: basisAt,
          title: "空仓起算点",
          subtitle: `从 0 ${symbol} 开始统计（含该时刻及之后买入与收益）`,
          amountText: `${costSign(cost.currency)}0.00`,
          badge: "基线",
        });
      } else {
        const unitAvg = (basisAmount * SCALE) / basisQty;
        rows.push({
          id: `basis:${asset.id}`,
          at: basisAt,
          title: "初始 / 校准成本基线",
          subtitle: `${formatDecimal(basisQty, 8)} ${symbol} · 均价 ${formatCostScaled(unitAvg, cost.currency, { unitPrice: true })}`,
          amountText: formatCostScaled(basisAmount, cost.currency),
          badge: "基线",
        });
      }
    }
  }

  return rows;
}

export type EarnYieldDayRow = {
  dayKey: string;
  dateIso: string;
  count: number;
  quantity: bigint;
};

export type EarnYieldSummary = {
  totalCount: number;
  totalQuantity: bigint;
  sinceAt: string;
  presentValueScaled: bigint | null;
  days: EarnYieldDayRow[];
};

/**
 * Build a dedicated daily-grouped Simple Earn summary.
 * Non-stablecoins read strictly from accepted post-baseline `cost.points`;
 * stablecoins skip cost replay and aggregate all server-synced `costKind === "yield"` entries for the asset.
 */
export function buildEarnYieldSummary(
  asset: Entity,
  entries: Entity[],
  cost: TreasuryCost,
  matchingQuotePrice?: string,
): EarnYieldSummary {
  const stablecoin = isStablecoinAsset(asset);
  const acceptedIds = stablecoin
    ? null
    : new Set(cost.points.filter((p) => p.kind === "yield").map((p) => p.id));
  if (acceptedIds && acceptedIds.size === 0) {
    return {
      totalCount: 0,
      totalQuantity: 0n,
      sinceAt: "",
      presentValueScaled: null,
      days: [],
    };
  }

  let totalCount = 0;
  let totalQuantity = 0n;
  let sinceAt = "";
  const byDay = new Map<string, EarnYieldDayRow>();

  for (const e of entries) {
    if (e.deleted || e.data.costKind !== "yield") continue;
    if (acceptedIds) {
      if (!acceptedIds.has(e.id)) continue;
    } else {
      if (
        e.data.assetId !== asset.id ||
        !str(e, "costSourceId").trim() ||
        !isCostOnlyEntry(e) ||
        parseDecimal(str(e, "costAmount")) !== 0n
      ) {
        continue;
      }
    }
    const q = parseDecimal(str(e, "costQuantity"));
    if (q === null || q <= 0n) continue;
    const at = str(e, "at");
    const instant = Date.parse(at);
    if (!Number.isFinite(instant)) continue;
    totalCount += 1;
    totalQuantity += q;
    if (!sinceAt || instant < Date.parse(sinceAt)) sinceAt = at;

    const dayKey = businessMinute(instant).slice(0, 10);
    const existing = byDay.get(dayKey);
    if (existing) {
      existing.count += 1;
      existing.quantity += q;
      if (instant > Date.parse(existing.dateIso)) existing.dateIso = at;
    } else {
      byDay.set(dayKey, { dayKey, dateIso: at, count: 1, quantity: q });
    }
  }

  const price = matchingQuotePrice ? parseQuote(matchingQuotePrice) : null;
  const presentValueScaled =
    price !== null && price >= 0n && totalQuantity > 0n
      ? (totalQuantity * price) / SCALE
      : null;

  const days = [...byDay.values()].sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  return { totalCount, totalQuantity, sinceAt, presentValueScaled, days };
}

const ONE_YUAN_SCALED_PRODUCT = SCALE * SCALE;
const AUTO_SYNC_MATCH_TOLERANCE = 1_000_000n; // 1e-6 (covers minor Simple Earn rounding between syncs)

/**
 * Identify tiny automated balance ticks (< ¥1 CNY) on holding `set` snapshots so they don't flood
 * asset/wallet flow lists. Never hides opening (0/null → +), closing (+ → 0), manual deltas, or
 * entries with a custom user note.
 */
export function isMicroSyncFlowEntry(
  entry: Entity,
  change: { previous: bigint | null; after: bigint; delta: bigint | null } | undefined,
  fallbackPriceCny?: bigint | null,
): boolean {
  if (entry.data.mode !== "set" || !entry.data.assetId) return false;
  if (!change || change.previous === null || change.previous === 0n || change.after === 0n || change.delta === null) {
    return false;
  }
  const reason = str(entry, "reason").trim();
  if (reason !== "" && reason !== "自动同步") return false;
  const price = parseDecimal(str(entry, "unitPrice")) ?? fallbackPriceCny ?? null;
  if (price === null || price <= 0n) return false;
  const absDelta = change.delta < 0n ? -change.delta : change.delta;
  return absDelta * price < ONE_YUAN_SCALED_PRODUCT;
}

export type AutoDcaRow = {
  id: string;
  at: string;
  walletId: string;
  title: string;
  subtitle: string;
  amountText: string;
};

/** Accepted post-baseline OKX recurring buy rows for a specific asset, newest first. */
export function buildAutoDcaRows(
  asset: Entity,
  entries: Entity[],
  cost: TreasuryCost,
): AutoDcaRow[] {
  const symbol = str(asset, "symbol") || str(asset, "name");
  const acceptedBuyIds = new Set(
    cost.points.filter((p) => p.kind === "buy").map((p) => p.id),
  );
  if (acceptedBuyIds.size === 0) return [];

  return entries
    .filter(
      (e) =>
        !e.deleted &&
        acceptedBuyIds.has(e.id) &&
        e.data.costKind === "buy" &&
        Boolean(str(e, "costSourceId").trim()) && !str(e, "costSourceId").includes(":spot:"),
    )
    .sort((a, b) => Date.parse(str(b, "at")) - Date.parse(str(a, "at")) || b.id.localeCompare(a.id))
    .flatMap((e) => {
      const q = parseDecimal(str(e, "costQuantity"));
      const amount = parseDecimal(str(e, "costAmount"));
      if (q === null || q <= 0n || amount === null || amount < 0n) return [];
      const unitAvg = (amount * SCALE) / q;
      const reason = str(e, "reason");
      return [
        {
          id: e.id,
          at: str(e, "at"),
          walletId: str(e, "walletId"),
          title: reason && reason !== "自动同步" ? reason : "自动定投买入",
          subtitle: `+${formatDecimal(q, 8)} ${symbol} · 单价 ${formatCostScaled(unitAvg, cost.currency, { unitPrice: true })}`,
          amountText: formatCostScaled(amount, cost.currency),
        },
      ];
    });
}

/**
 * Find `mode: "set"` balance snapshot IDs on an auto-synced wallet whose delta is already fully
 * explained by accepted post-baseline auto DCA (+ Earn) entries in the same sync window, so the
 * asset's trade+DCA flow does not show duplicate rows for the same DCA purchase.
 */
export function buildAutoSyncMatchedSetIds(
  assetId: string,
  entries: Entity[],
  cost: TreasuryCost,
  entryChanges: Readonly<Record<string, { previous: bigint | null; after: bigint; delta: bigint | null }>>,
): Set<string> {
  const matched = new Set<string>();
  const acceptedAutoIds = new Set(
    cost.points.filter((p) => p.kind === "buy" || p.kind === "yield").map((p) => p.id),
  );
  if (acceptedAutoIds.size === 0) return matched;

  const autoEventsByWallet = new Map<string, { time: number; kind: "buy" | "yield"; qty: bigint }[]>();
  for (const e of entries) {
    if (e.deleted || !acceptedAutoIds.has(e.id) || !str(e, "costSourceId").trim()) continue;
    const kind = e.data.costKind;
    if (kind !== "buy" && kind !== "yield") continue;
    const q = parseDecimal(str(e, "costQuantity"));
    const t = Date.parse(str(e, "at"));
    if (q === null || q <= 0n || !Number.isFinite(t)) continue;
    const wid = str(e, "walletId");
    const list = autoEventsByWallet.get(wid) ?? [];
    list.push({ time: t, kind, qty: q });
    autoEventsByWallet.set(wid, list);
  }
  if (autoEventsByWallet.size === 0) return matched;

  const setsByWallet = new Map<string, { id: string; time: number; reason: string }[]>();
  for (const e of entries) {
    if (e.deleted || e.data.assetId !== assetId || isCostOnlyEntry(e) || e.data.mode !== "set") continue;
    const wid = str(e, "walletId");
    if (!autoEventsByWallet.has(wid)) continue;
    const t = Date.parse(str(e, "at"));
    if (!Number.isFinite(t)) continue;
    const list = setsByWallet.get(wid) ?? [];
    list.push({ id: e.id, time: t, reason: str(e, "reason").trim() });
    setsByWallet.set(wid, list);
  }

  for (const [wid, sets] of setsByWallet) {
    sets.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
    const events = autoEventsByWallet.get(wid) ?? [];
    let prevTime = -Infinity;
    for (const s of sets) {
      const ch = entryChanges[s.id];
      if (
        (s.reason === "" || s.reason === "自动同步") &&
        ch &&
        ch.previous !== null &&
        ch.previous > 0n &&
        ch.after > 0n &&
        ch.delta !== null &&
        ch.delta > 0n
      ) {
        let autoSum = 0n;
        let hasBuy = false;
        for (const ev of events) {
          if (ev.time > prevTime && ev.time <= s.time) {
            autoSum += ev.qty;
            if (ev.kind === "buy") hasBuy = true;
          }
        }
        const diff = ch.delta > autoSum ? ch.delta - autoSum : autoSum - ch.delta;
        if (hasBuy && diff <= AUTO_SYNC_MATCH_TOLERANCE) {
          matched.add(s.id);
        }
      }
      prevTime = s.time;
    }
  }
  return matched;
}

export function formatBasisSummary(asset: Entity, cost: TreasuryCost): string | null {
  if (!cost.hasBasis) return null;
  const symbol = str(asset, "symbol") || str(asset, "name");
  const basisAt = str(asset, "costBasisAt");
  const basisQty = parseDecimal(str(asset, "costBasisQuantity"));
  const basisAmount = parseDecimal(str(asset, "costBasisAmount"));
  if (basisQty === null || basisAmount === null) return null;
  const when = formatCostDate(basisAt, { includeTime: true });
  if (basisQty === 0n) {
    return `空仓起算点：${when} · 从 0 ${symbol} 起算（含该时刻及之后买入与收益）`;
  }
  const unitAvg = (basisAmount * SCALE) / basisQty;
  return `起算基线：${when} · ${formatDecimal(basisQty, 8)} ${symbol} · 均价 ${formatCostScaled(unitAvg, cost.currency, { unitPrice: true })}`;
}
