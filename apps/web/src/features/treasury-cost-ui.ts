import { useState } from "react";
import { saveEdit, type AnyEntity as Entity, type Data } from "../data/entities.ts";
import { str } from "../ui/shared.tsx";
import {
  formatDecimal,
  isCostOnlyEntry,
  parseDecimal,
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

export function formatSignedQty(scaled: bigint): string {
  const abs = scaled < 0n ? -scaled : scaled;
  const num = Number(formatDecimal(abs, 12));
  const text = Number.isFinite(num)
    ? num.toLocaleString("zh-CN", { maximumFractionDigits: 8 })
    : formatDecimal(abs, 12);
  return (scaled < 0n ? "−" : scaled > 0n ? "+" : "") + text;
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

/** Shared cost-basis editor draft (frozen editBase, exact timestamp & unchanged total preservation). */
export function useCostBasisDraft(asset: Entity, actualQuantity: bigint) {
  const [baseAsset] = useState<Entity>(() => asset);
  const currency = costCurrencyOf(baseAsset);
  const symbol = str(baseAsset, "symbol") || str(baseAsset, "name");
  const initialBasisAt = str(baseAsset, "costBasisAt");
  const hasExisting = Boolean(initialBasisAt);
  const initialQty = hasExisting
    ? str(baseAsset, "costBasisQuantity")
    : actualQuantity > 0n
      ? formatDecimal(actualQuantity, 12)
      : "";
  const initialAmount = hasExisting ? str(baseAsset, "costBasisAmount") : "";
  const initialUnitPrice = hasExisting ? divideCostDecimal(initialAmount, initialQty) : "";
  const initialQtyScaled = hasExisting && isValidUnsignedDecimal(initialQty)
    ? parseDecimal(initialQty)
    : null;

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
    hasExisting &&
    parsedQty !== null &&
    initialQtyScaled !== null &&
    parsedQty === initialQtyScaled &&
    priceTrim === initialUnitPrice &&
    Boolean(initialAmount);
  const totalAmountStr = unchangedCost
    ? initialAmount
    : multiplyCostDecimal(qtyTrim, priceTrim);
  const totalScaled = totalAmountStr ? parseDecimal(totalAmountStr) : null;
  const atValid = !atTouched || isValidLocalDateTime(atLocal);
  const valid =
    parsedQty !== null &&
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
    const nowIso = new Date().toISOString();
    setQuantity(formatDecimal(actualQuantity, 12));
    setExactAtIso(nowIso);
    setAtLocal(toLocalDateTimeValue(nowIso));
    setAtTouched(false);
  }

  async function save(): Promise<boolean> {
    if (!valid || !totalAmountStr) return false;
    setSaving(true);
    setError("");
    try {
      const resolvedAt = atTouched ? fromLocalDateTimeValue(atLocal) : exactAtIso;
      const edited = buildCostBasisData(baseAsset.data, {
        at: resolvedAt,
        quantity: qtyTrim,
        amount: totalAmountStr,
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

  const selected: typeof raw = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const next = raw[i + 1];
    if (
      p.kind === "yield" &&
      next &&
      next.kind === "yield" &&
      next.at.slice(0, 10) === p.at.slice(0, 10)
    ) {
      continue;
    }
    selected.push(p);
  }

  const dayCounts = new Map<string, number>();
  for (const p of selected) {
    const d = new Date(p.at);
    const key = Number.isFinite(d.getTime())
      ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      : p.at.slice(0, 10);
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }

  return selected.map((p) => {
    const y = p.averageCost === null ? null : Number(formatDecimal(p.averageCost, 12));
    const d = new Date(p.at);
    let label = p.at.slice(5, 10);
    if (Number.isFinite(d.getTime())) {
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const base = `${d.getMonth() + 1}月${d.getDate()}日`;
      label = (dayCounts.get(key) ?? 0) > 1
        ? `${base} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
        : base;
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
  kind: "basis" | "buy" | "sell" | "yield-summary";
  title: string;
  subtitle: string;
  amountText: string;
  badge?: string;
};

/** Build a compact, read-only cost event list (hourly Earn yields aggregated into one summary row). */
export function buildCostHistory(
  asset: Entity,
  entries: Entity[],
  currency: string,
): CostHistoryRow[] {
  const symbol = str(asset, "symbol") || str(asset, "name");
  const basisAt = str(asset, "costBasisAt");
  const basisQty = parseDecimal(str(asset, "costBasisQuantity"));
  const basisAmount = parseDecimal(str(asset, "costBasisAmount"));
  const basisTime = Date.parse(basisAt);
  const hasBasis =
    Number.isFinite(basisTime) &&
    basisQty !== null &&
    basisQty > 0n &&
    basisAmount !== null &&
    basisAmount >= 0n;

  const rows: CostHistoryRow[] = [];
  let yieldCount = 0;
  let yieldQtyTotal = 0n;
  let latestYieldAt = "";

  const relevant = entries
    .filter((e) => {
      if (e.deleted || e.data.assetId !== asset.id || e.data.mode !== "delta" || !e.data.costKind) {
        return false;
      }
      const t = Date.parse(str(e, "at"));
      if (!Number.isFinite(t)) return false;
      if (hasBasis && t <= basisTime) return false;
      return true;
    })
    .sort((a, b) => str(b, "at").localeCompare(str(a, "at")) || b.id.localeCompare(a.id));

  for (const e of relevant) {
    const kind = e.data.costKind;
    const pure = isCostOnlyEntry(e);
    const delta = parseDecimal(str(e, "quantity"));
    if (delta === null) continue;
    const q = parseDecimal(str(e, "costQuantity")) ?? (pure ? 0n : delta < 0n ? -delta : delta);
    if (q <= 0n) continue;

    if (kind === "yield" && pure && parseDecimal(str(e, "costAmount")) === 0n) {
      yieldCount += 1;
      yieldQtyTotal += q;
      const at = str(e, "at");
      if (at > latestYieldAt) latestYieldAt = at;
      continue;
    }

    if (kind === "buy" && (pure || delta > 0n)) {
      const amount = parseDecimal(str(e, "costAmount"));
      if (amount === null || amount < 0n) continue;
      const unitAvg = (amount * SCALE) / q;
      const reason = str(e, "reason");
      rows.push({
        id: e.id,
        at: str(e, "at"),
        kind: "buy",
        title: reason || (pure ? "自动定投买入" : "手动买入"),
        subtitle: `+${formatDecimal(q, 8)} ${symbol} · 单价 ${formatCostScaled(unitAvg, currency, { unitPrice: true })}`,
        amountText: formatCostScaled(amount, currency),
        badge: e.data.costSourceId ? "自动" : undefined,
      });
    } else if (kind === "sell" && delta < 0n) {
      const reason = str(e, "reason");
      rows.push({
        id: e.id,
        at: str(e, "at"),
        kind: "sell",
        title: reason || "手动卖出",
        subtitle: `−${formatDecimal(q, 8)} ${symbol} · 按原均价扣减成本`,
        amountText: "卖出",
      });
    }
  }

  if (yieldCount > 0) {
    rows.unshift({
      id: `yield-summary:${asset.id}`,
      at: latestYieldAt,
      kind: "yield-summary",
      title: `余币宝零成本收益（共 ${yieldCount} 笔）`,
      subtitle: `+${formatDecimal(yieldQtyTotal, 8)} ${symbol} · 按 0 成本摊薄均价`,
      amountText: `${costSign(currency)}0.00`,
      badge: "自动",
    });
  }

  if (hasBasis && basisQty && basisAmount !== null) {
    const unitAvg = (basisAmount * SCALE) / basisQty;
    rows.push({
      id: `basis:${asset.id}`,
      at: basisAt,
      kind: "basis",
      title: "初始 / 校准成本基线",
      subtitle: `${formatDecimal(basisQty, 8)} ${symbol} · 均价 ${formatCostScaled(unitAvg, currency, { unitPrice: true })}`,
      amountText: formatCostScaled(basisAmount, currency),
      badge: "基线",
    });
  }

  return rows;
}
