import { matchesSymbol } from "../TreasuryAssetTools.tsx";
import { useSettlement } from "../TreasurySettlement.tsx";
import { TreasuryConnections, TreasuryFreshness, FIAT_PRESETS } from "../TreasuryConnections.tsx";
import { useReleaseChannel } from "../workspace-config.ts";
import { translateTreasuryError } from "../../data/treasury-connections.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./mobile-treasury.css";
import {
  isLocalMode,
  useEntities,
  put,
  putKey,
  remove,
  saveEdit,
  type AnyEntity as Entity,
  type Data,
} from "../../data/entities.ts";
import { useQuotes, searchQuotes, fetchQuotes } from "../../data/quotes.ts";
import { Icon } from "../../ui/Icon.tsx";
import { str, perform } from "../../ui/shared.tsx";
import { money } from "../finance-model.ts";
import {
  treasury,
  treasuryTrend,
  treasuryCosts,
  isCostOnlyEntry,
  isStablecoinAsset, skipsCostTracking,
  parseDecimal,
  formatDecimal,
  holdingValueCents,
  type AssetTotal,
  type EntryChange,
  type TreasuryCost,
  type TreasuryReport,
} from "../../../../../modules/treasury/index.ts";
import {
  buildCostTradeHistory,
  buildEarnYieldSummary,
  COST_AUTOMATION_GUIDE,
  costCurrencyOf,
  costCurvePoints,
  divideCostDecimal,
  formatCostDate,
  formatCostNumber,
  formatCostScaled,
  formatReturnPct,
  formatQuantity as showQty,
  formatCompactQuantity as showCompactQty,
  assetQuantityUnit,
  assetTitleCode,
  formatSignedQty,
  isValidLocalDateTime,
  isValidSignedDecimal,
  isValidUnsignedDecimal,
  isZeroCostBasis,
  multiplyCostDecimal,
  normalizeSignedDecimal,
  useCostBasisDraft,
} from "../treasury-cost-ui.ts";
import type { AssetKind, Quote, QuoteMatch } from "../../../../../packages/contracts/quotes.ts";
import {
  InkScreen,
  InkCard,
  InkSectionLabel,
  InkHairline,
  InkFigure,
  InkStatRow,
  InkMeter,
  InkSegmented,
  InkChipBar,
  InkEmpty,
  InkSwitch,
  InkSheet,
  InkActionSheet,
  InkLineChart,
  MobileToolbar,
  MobileSubPage,
  InkNavIcon,
} from "./MobileKit.tsx";

/* ─────────────────────────── Domain & Formatting Helpers ─────────────────────────── */

type Unit = { currency: string; rate: number | null };
type RangeKey = "30" | "90" | "365" | "all";
type DetailRoute =
  | { kind: "asset"; id: string }
  | { kind: "wallet"; id: string }
  | { kind: "account"; id: string };

type SheetState =
  | { kind: "search"; assetKind: AssetKind }
  | { kind: "wallet"; entity?: Entity; mode: "plain" | "account" }
  | { kind: "asset"; entity: Entity }
  | { kind: "costBasis"; assetId: string }
  | { kind: "costGuide" }
  | { kind: "holding"; walletId?: string; assetId?: string; entity?: Entity }
  | { kind: "plainEntry"; walletId: string; initialMode?: "set" | "delta"; entity?: Entity }
  | { kind: "quickMove" }
  | null;

const CNY: Unit = { currency: "CNY", rate: 1 };
const SIGNS: Record<string, string> = {
  CNY: "¥",
  USD: "$",
  HKD: "HK$",
  EUR: "€",
  JPY: "JP¥",
  GBP: "£",
};
const RANGE_ITEMS: readonly { value: RangeKey; label: string }[] = [
  { value: "30", label: "30天" },
  { value: "90", label: "90天" },
  { value: "365", label: "一年" },
  { value: "all", label: "全部" },
];
const DECIMAL_RE = /^-?\d{1,18}(\.\d{1,12})?$/;
const UNSIGNED_DECIMAL_RE = /^\d{1,18}(\.\d{1,12})?$/;

const signOf = (currency: string) => SIGNS[currency] ?? currency + " ";
const isAccount = (w: Entity) =>
  w.data.category === "crypto" || w.data.category === "stock" || w.data.category === "bank";

function showMoney(cents: bigint | null | undefined, unit: Unit = CNY): string {
  if (cents === null || cents === undefined) return "估值未知";
  if (unit.currency === "CNY" || !unit.rate) return money(cents);
  const value = Number(cents) / 100 / unit.rate;
  return (
    (value < 0 ? "−" : "") +
    signOf(unit.currency) +
    Math.abs(value).toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function showCompactCny(cents: bigint): string {
  const abs = cents < 0n ? -cents : cents;
  if (abs >= 1_000_000n) {
    const wan = Number(cents) / 100 / 10_000;
    return `¥${wan.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}万`;
  }
  return money(cents);
}

function showUnitPrice(priceStr: string): string {
  const n = Number(priceStr);
  if (!Number.isFinite(n)) return priceStr;
  return n.toLocaleString("zh-CN", {
    maximumFractionDigits: Math.abs(n) < 1 ? 6 : 2,
  });
}

function formatMonthDay(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return toLocalDateTimeInput(new Date().toISOString());
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function fromLocalDateTimeInput(val: string): string {
  const d = new Date(val);
  return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
}

function assetBadgeText(asset: Entity): string {
  const symbol = str(asset, "symbol").trim();
  if (/[A-Za-z]/.test(symbol)) return symbol.slice(0, 4).toUpperCase();
  return str(asset, "name").slice(0, 2);
}

function formatDeltaEntry(
  entry: Entity,
  change: EntryChange | undefined,
  unitName: string,
  plainWallet: boolean,
  asset?: Entity,
): { title: string; sub: string; figure: string; tone: "up" | "down" | "muted" | "normal" } {
  const set = entry.data.mode === "set";
  const raw = str(entry, "quantity");
  const negative = raw.startsWith("-");
  const absRaw = negative ? raw.slice(1) : raw;
  const parsedRaw = parseDecimal(raw);
  const compactAbsRaw =
    parsedRaw !== null
      ? showCompactQty(parsedRaw < 0n ? -parsedRaw : parsedRaw, asset)
      : absRaw;
  const compactRaw =
    parsedRaw !== null ? showCompactQty(parsedRaw, asset) : raw;
  const reason = str(entry, "reason");
  const timeText = formatDateTime(str(entry, "at"));
  const suffix = unitName ? " " + unitName : "";

  if (set && change && change.delta !== null) {
    const delta = change.delta;
    const afterText = showCompactQty(change.after, asset);
    const deltaAbs = showCompactQty(delta < 0n ? -delta : delta, asset);
    if (delta > 0n) {
      return {
        title: reason || (plainWallet ? `增加 ${deltaAbs} 元` : ""),
        sub: `${timeText} · 余额 ${afterText}${suffix}`,
        figure: `+${deltaAbs}`,
        tone: "up",
      };
    }
    if (delta < 0n) {
      return {
        title: reason || (plainWallet ? `减少 ${deltaAbs} 元` : ""),
        sub: `${timeText} · 余额 ${afterText}${suffix}`,
        figure: `-${deltaAbs}`,
        tone: "down",
      };
    }
    return {
      title: reason || (plainWallet ? "余额未变" : ""),
      sub: `${timeText} · 余额未变（${afterText}${suffix}）`,
      figure: "0",
      tone: "muted",
    };
  }

  if (set) {
    return {
      title: reason || (plainWallet ? `初始设为 ${compactRaw} 元` : ""),
      sub: plainWallet ? timeText : `${timeText} · 初始设定`,
      figure: `= ${compactRaw}`,
      tone: "normal",
    };
  }

  return {
    title: reason || (plainWallet ? (negative ? `减少 ${compactAbsRaw} 元` : `增加 ${compactAbsRaw} 元`) : ""),
    sub: timeText,
    figure: (negative ? "-" : "+") + compactAbsRaw,
    tone: negative ? "down" : "up",
  };
}

/* ─────────────────────────── Main Export ─────────────────────────── */

export function MobileTreasury({
  initialDetail,
}: {
  initialDetail?: { kind: "asset" | "wallet"; id: string };
} = {}) {
  const { entities } = useEntities("wallet", "walletEntry", "asset", "assetPrice");
  const { prices, wallets, entries, assets } = useMemo(
    () => ({
      prices: entities.filter((e) => e.type === "assetPrice"),
      wallets: entities.filter((e) => e.type === "wallet"),
      entries: entities.filter((e) => e.type === "walletEntry"),
      assets: entities
        .filter((e) => e.type === "asset")
        .sort(
          (a, b) =>
            Number(a.data.order ?? 0) - Number(b.data.order ?? 0) ||
            str(a, "name").localeCompare(str(b, "name")),
        ),
    }),
    [entities],
  );

  const quoteIds = useMemo(
    () => assets.map((a) => str(a, "quoteId")).filter(Boolean),
    [assets],
  );
  const { quotes, statusOf, accept } = useQuotes(quoteIds);
  const recentlyUpdated = quoteIds.filter((id) =>
    ["市场报价", "最近获取"].includes(statusOf(id)),
  ).length;
  const quoteOf = (a: Entity): Quote | undefined => quotes[str(a, "quoteId")];
  const livePrices = useMemo(
    () =>
      Object.fromEntries(
        assets.map((a) => [a.id, quotes[str(a, "quoteId")]?.priceCNY]),
      ),
    [assets, quotes],
  );

  const now = useMemo(() => new Date().toISOString(), [wallets, assets, entries, prices, livePrices]);
  const report = useMemo(
    () => treasury({ wallets, assets, entries, prices, live: livePrices, now }),
    [wallets, assets, entries, prices, livePrices, now],
  );
  const costLivePrices = useMemo(
    () =>
      Object.fromEntries(
        assets.flatMap((a) => {
          const q = quotes[str(a, "quoteId")];
          return q && q.currency === costCurrencyOf(a) ? [[a.id, q.price]] : [];
        }),
      ),
    [assets, quotes],
  );
  const costs = useMemo(
    () =>
      treasuryCosts({
        wallets, now, assets,
        entries,
        actualQuantities: Object.fromEntries(
          Object.entries(report.assets).map(([id, total]) => [id, total.quantity]),
        ),
        valuationPrices: Object.fromEntries(Object.entries(report.assets).map(([id, row]) => [id, row.price])),
        livePrices: costLivePrices,
      }),
    [wallets, now, assets, entries, report.assets, costLivePrices],
  );

  const unitOf = (a: Entity): Unit => {
    const q = quoteOf(a);
    return q && Number(q.price) > 0
      ? { currency: q.currency, rate: Number(q.priceCNY) / Number(q.price) }
      : CNY;
  };

  const unitOfAll = (list: Entity[]): Unit => {
    const units = list.map(unitOf);
    return units.length &&
      units.every((u) => u.currency === units[0].currency && u.rate)
      ? units[0]
      : CNY;
  };

  const [range, setRange] = useState<RangeKey>("90");
  const [detail, setDetail] = useState<DetailRoute | null>(null);
  const openedDetailRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialDetail) return;
    const token = `${initialDetail.kind}:${initialDetail.id}`;
    if (openedDetailRef.current === token) return;
    if (initialDetail.kind === "asset") {
      if (!assets.some((a) => a.id === initialDetail.id)) return;
      openedDetailRef.current = token;
      setDetail({ kind: "asset", id: initialDetail.id });
    } else {
      const w = wallets.find((row) => row.id === initialDetail.id);
      if (!w) return;
      openedDetailRef.current = token;
      setDetail({ kind: isAccount(w) ? "account" : "wallet", id: w.id });
    }
  }, [initialDetail, assets, wallets]);
  const { isBeta } = useReleaseChannel();
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState("");

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? "" : cur));
    }, 2800);
  }

  async function recordPrices() {
    if (refreshing) return;
    if (isLocalMode()) {
      showToast("仅本机模式暂不支持联网行情，可在标的详情手动维护参考价");
      return;
    }
    if (!quoteIds.length) {
      showToast("还没有绑定行情的标的");
      return;
    }
    setRefreshing(true);
    try {
      const result = await fetchQuotes(quoteIds);
      accept(result);
      const quoted = assets.filter((a) => result.quotes[str(a, "quoteId")]);
      await Promise.all(
        quoted.map((a) => {
          const { at, priceCNY: price } = result.quotes[str(a, "quoteId")];
          return putKey("assetPrice", a.id + ":" + at, {
            assetId: a.id,
            at,
            price,
          });
        }),
      );
      showToast(
        quoted.length
          ? `已记录 ${quoted.length} 个标的的最新价格`
          : "行情暂时取不到，稍后再试",
      );
    } catch {
      showToast("行情暂时取不到，稍后再试");
    } finally {
      setRefreshing(false);
    }
  }

  const plainWallets = useMemo(
    () => wallets.filter((w) => !isAccount(w)),
    [wallets],
  );
  const accounts = useMemo(() => wallets.filter(isAccount), [wallets]);
  const cnyWallets = useMemo(
    () => plainWallets.filter((w) => w.data.category === "cny"),
    [plainWallets],
  );
  const externalWallets = useMemo(
    () => plainWallets.filter((w) => w.data.category === "external"),
    [plainWallets],
  );
  const cryptoAssets = useMemo(
    () => assets.filter((a) => a.data.kind === "crypto"),
    [assets],
  );
  const fiatAssets = assets.filter(a => a.data.kind === "fiat");
  const stockAssets = useMemo(
    () => assets.filter((a) => a.data.kind === "stock"),
    [assets],
  );

  const sumBig = (values: (bigint | null | undefined)[]) =>
    values.reduce<bigint>((n, v) => n + (v ?? 0n), 0n);

  const cnyTotal = sumBig(cnyWallets.map((w) => report.wallets[w.id]?.value));
  const externalTotal = sumBig(
    externalWallets.map((w) => report.wallets[w.id]?.value),
  );
  const cryptoTotal = sumBig(
    cryptoAssets.map((a) => report.assets[a.id]?.value),
  );
  const fiatTotal = sumBig(fiatAssets.map(a => report.assets[a.id]?.value));
  const stockTotal = sumBig(stockAssets.map((a) => report.assets[a.id]?.value));

  const shareOf = (part: bigint) =>
    report.total > 0n ? Number((part * 1000n) / report.total) / 1000 : 0;

  const lastEntryAt = (walletId: string) =>
    entries
      .filter((e) => e.data.walletId === walletId && !isCostOnlyEntry(e) && !e.data.costSourceId)
      .reduce((at, e) => (str(e, "at") > at ? str(e, "at") : at), "");

  const heldIn = (walletId: string) =>
    assets.filter((a) => (report.assets[a.id]?.byWallet[walletId] ?? 0n) !== 0n);

  const breakdownItems = useMemo(() => {
    const all = [
      { label: "人民币现金", value: cnyTotal, hasItems: cnyWallets.length > 0 },
      { label: "法币", value: fiatTotal, hasItems: fiatAssets.length > 0 },
      { label: "股票", value: stockTotal, hasItems: stockAssets.length > 0 },
      { label: "加密资产", value: cryptoTotal, hasItems: cryptoAssets.length > 0 },
      { label: "外部投资", value: externalTotal, hasItems: externalWallets.length > 0 },
    ];
    const nonZero = all.filter((x) => x.value !== 0n || x.hasItems);
    const chosen = nonZero.length > 0 ? nonZero : all.slice(0, 3);
    return chosen.map((x) => ({
      label: x.label,
      value: showCompactCny(x.value),
    }));
  }, [
    cnyTotal,
    stockTotal,
    cryptoTotal,
    externalTotal,
    cnyWallets.length,
    fiatAssets.length, fiatTotal,
    stockAssets.length,
    cryptoAssets.length,
    externalWallets.length,
  ]);

  const activeAsset =
    detail?.kind === "asset"
      ? assets.find((a) => a.id === detail.id)
      : undefined;
  const activeWallet =
    detail?.kind === "wallet"
      ? wallets.find((w) => w.id === detail.id)
      : undefined;
  const activeAccount =
    detail?.kind === "account"
      ? wallets.find((w) => w.id === detail.id)
      : undefined;

  return (
    <InkScreen>
      {/* Root Toolbar (automatically yields when a MobileSubPage is open) */}
      <MobileToolbar>
        <span className={refreshing ? "mt-spin" : ""}>
          <InkNavIcon
            icon="sync"
            label="刷新行情并记录价格"
            onClick={() => void recordPrices()}
          />
        </span>
        <InkNavIcon
          icon="plus"
          label="添加"
          onClick={() => setAddMenuOpen(true)}
        />
      </MobileToolbar>

      {/* Pushed Detail SubPages */}
      {detail?.kind === "asset" && activeAsset ? (
        <AssetDetailView
          asset={activeAsset}
          wallets={wallets}
          accounts={accounts}
          entries={entries}
          prices={prices}
          livePrices={livePrices}
          cost={costs[activeAsset.id]}
          quote={quoteOf(activeAsset)}
          quoteStatus={
            str(activeAsset, "quoteId")
              ? statusOf(str(activeAsset, "quoteId"))
              : undefined
          }
          unit={unitOf(activeAsset)}
          onBack={() => setDetail(null)}
          onHolding={(walletId, entity) =>
            setSheet({ kind: "holding", walletId, assetId: activeAsset.id, entity })
          }
          onCalibrateCost={() => setSheet({ kind: "costBasis", assetId: activeAsset.id })}
          onOpenCostGuide={() => setSheet({ kind: "costGuide" })}
          onEditAsset={() => setSheet({ kind: "asset", entity: activeAsset })}
          onNewAccount={() => setSheet({ kind: "wallet", mode: "account" })}
        />
      ) : detail?.kind === "wallet" && activeWallet ? (
        <WalletDetailView
          wallet={activeWallet}
          entries={entries}
          onBack={() => setDetail(null)}
          onAddEntry={(initialMode) =>
            setSheet({
              kind: "plainEntry",
              walletId: activeWallet.id,
              initialMode,
            })
          }
          onEditEntry={(entity) =>
            setSheet({
              kind: "plainEntry",
              walletId: activeWallet.id,
              entity,
            })
          }
          onEditWallet={() =>
            setSheet({ kind: "wallet", entity: activeWallet, mode: "plain" })
          }
        />
      ) : detail?.kind === "account" && activeAccount ? (
        <AccountDetailView
          account={activeAccount}
          wallets={wallets}
          assets={assets}
          entries={entries}
          prices={prices}
          livePrices={livePrices}
          quoteOf={quoteOf}
          unitOf={unitOf}
          unitOfAll={unitOfAll}
          onBack={() => setDetail(null)}
          onHolding={(assetId, entity) =>
            setSheet({
              kind: "holding",
              walletId: activeAccount.id,
              assetId,
              entity,
            })
          }
          onOpenAsset={(assetId) => setDetail({ kind: "asset", id: assetId })}
          onEditAccount={() =>
            setSheet({ kind: "wallet", entity: activeAccount, mode: "account" })
          }
        />
      ) : (
        /* Root Treasury View */
        <>
          {/* 1. Net Worth Hero Card */}
          <ValueHeroCard
            title="全部资产"
            report={report}
            range={range}
            onRangeChange={setRange}
            note={
              quoteIds.length
                ? `${recentlyUpdated}/${quoteIds.length} 个标的近期更新`
                : "账本估值"
            }
            breakdown={breakdownItems}
          />

          <TreasuryFreshness wallets={wallets} />
          <TreasuryConnections
            wallets={wallets}
            entries={entries}
            assets={assets}
            variant="mobile"
            onCreateManualWallet={() => setSheet({ kind: "wallet", mode: "account" })}
            onOpenWallet={(id) => {
              const target = wallets.find((w) => w.id === id);
              if (target) setDetail({ kind: isAccount(target) ? "account" : "wallet", id });
            }}
            onLocateAsset={(id) => setDetail({ kind: "asset", id })}
          />
          <details><summary>添加银行币种</summary>
            {[{ symbol: "CNY", name: "人民币" }, ...FIAT_PRESETS].map(({symbol, name}) =>
              <button key={symbol} disabled={assets.some(a => a.data.kind === "fiat" && a.data.symbol === symbol)}
                onClick={() => perform(put("asset", { kind: "fiat", name, symbol, currency: symbol, quoteId: "fx:" + symbol,
                  ...(symbol === "CNY" ? { manualPrice: "1" } : {}) }))}>{name}</button>)}
          </details>

          {/* 2. 标的持仓 (Assets: Crypto & Stock) */}
          <InkSectionLabel
            title="标的持仓"
            aside={`${assets.length} 个标的`}
          />

          {(
            [
              { kind: "crypto" as const, title: "加密资产", list: cryptoAssets, total: cryptoTotal, icon: "sparkles" },
              { kind: "fiat" as const, title: "法币", list: fiatAssets, total: fiatTotal, icon: "metrics" },
              { kind: "stock" as const, title: "股票", list: stockAssets, total: stockTotal, icon: "metrics" },
            ] as const
          ).map((group) => {
            if (group.kind === "fiat" && !group.list.length) return null;
            const groupUnit = unitOfAll(group.list);
            const share = shareOf(group.total);
            const missing = group.list.filter(a => report.assets[a.id]?.value == null && report.assets[a.id]?.quantity !== 0n);
            const unpriced = missing.length > 0 && !group.list.some(a=>report.assets[a.id]?.value != null);
            return (
              <InkCard key={group.kind}>
                <div className="mt-card-head">
                  <span className="mt-card-title">
                    <Icon name={group.icon} size={16} />
                    <span>{group.title}</span>
                  </span>
                  {group.list.length > 0 && (
                    <span className="mt-card-meta">
                      {missing.length ? missing.length + " 项缺价" : (share * 100).toFixed(1) + "%"}
                    </span>
                  )}
                </div>

                {group.list.length === 0 ? (
                  <button
                    type="button"
                    className="mt-add-row-btn"
                    onClick={() =>
                      group.kind !== "fiat" && setSheet({ kind: "search", assetKind: group.kind })
                    }
                  >
                    <Icon name="plus" size={15} />
                    <span>添加第一个标的</span>
                  </button>
                ) : (
                  <>
                    <div className="mt-group-sum">
                      <strong>{unpriced ? "估值未知" : (missing.length ? "已估 " : "") + showMoney(group.total, groupUnit)}</strong>
                      {!unpriced && groupUnit.currency !== "CNY" && (
                        <small>≈ {money(group.total)}</small>
                      )}
                    </div>
                    {!missing.length && <InkMeter progress={share} />}
                    <div className="mt-list">
                      {group.list.map((asset, idx) => {
                        const aTotal = report.assets[asset.id];
                        const q = quoteOf(asset);
                        const aUnit = unitOf(asset);
                        const cost = costs[asset.id];
                        const wCount = Object.values(aTotal?.byWallet ?? {}).filter((q) => q !== 0n).length;
                        const qtyUnit = assetQuantityUnit(asset);
                        const titleCode = assetTitleCode(asset);
                        return (
                          <React.Fragment key={asset.id}>
                            {idx > 0 && <InkHairline inset={44} />}
                            <button
                              type="button"
                              className="mk-row"
                              onClick={() =>
                                setDetail({ kind: "asset", id: asset.id })
                              }
                            >
                              <span className="mt-asset-badge">
                                {assetBadgeText(asset)}
                              </span>
                              <span className="mk-row-main">
                                <span className="mt-title-row">
                                  <span className="mk-row-title clamp-1">
                                    {str(asset, "name")}
                                  </span>
                                  {titleCode && (
                                    <span className="mt-code-tag">{titleCode}</span>
                                  )}
                                  {wCount > 1 && (
                                    <span className="mt-wallet-tag">{wCount} 钱包</span>
                                  )}
                                </span>
                                <span className="mt-sub-inline">
                                  <span>
                                    {showCompactQty(aTotal?.quantity, asset)}
                                    {qtyUnit ? ` ${qtyUnit}` : ""}
                                  </span>
                                  {q?.changePercent !== undefined && (
                                    <span
                                      className={
                                        q.changePercent >= 0
                                          ? "mt-up"
                                          : "mt-down"
                                      }
                                    >
                                      {q.changePercent >= 0 ? "+" : ""}
                                      {q.changePercent.toFixed(2)}%
                                    </span>
                                  )}
                                  {!skipsCostTracking(asset) && cost?.status === "unreconciled" && (
                                    <span className="mt-cost-warn-inline">待核对</span>
                                  )}
                                </span>
                              </span>
                              <span className="mk-row-right">
                                <span
                                  className={
                                    "mk-row-val" +
                                    (aTotal?.value == null ? " mt-muted" : "")
                                  }
                                >
                                  {showMoney(aTotal?.value, aUnit)}
                                </span>
                                <span className="mk-row-chevron">
                                  <Icon name="chevron-right" size={14} />
                                </span>
                              </span>
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </>
                )}
              </InkCard>
            );
          })}

          {/* 3. 现金与账户 (Plain Wallets + Exchange/Brokerage Accounts) */}
          <InkSectionLabel
            title="现金与账户"
            aside={`${wallets.length} 个钱包`}
          />

          {(
            [
              { key: "cny", title: "人民币", list: cnyWallets, total: cnyTotal, icon: "expenses" },
              { key: "external", title: "外部投资", list: externalWallets, total: externalTotal, icon: "folder" },
            ] as const
          ).map((group) => {
            if (group.list.length === 0) return null;
            const share = shareOf(group.total);
            return (
              <InkCard key={group.key}>
                <div className="mt-card-head">
                  <span className="mt-card-title">
                    <Icon name={group.icon} size={16} />
                    <span>{group.title}</span>
                  </span>
                  <span className="mt-card-meta">
                    {(share * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="mt-group-sum">
                  <strong>{money(group.total)}</strong>
                </div>
                <InkMeter progress={share} />
                <div className="mt-list">
                  {group.list.map((wallet, idx) => {
                    const last = lastEntryAt(wallet.id);
                    const val = report.wallets[wallet.id]?.value;
                    return (
                      <React.Fragment key={wallet.id}>
                        {idx > 0 && <InkHairline />}
                        <button
                          type="button"
                          className="mk-row"
                          onClick={() =>
                            setDetail({ kind: "wallet", id: wallet.id })
                          }
                        >
                          <span className="mk-row-main">
                            <span className="mk-row-title clamp-1">
                              {str(wallet, "name")}
                            </span>
                            <span className="mk-row-sub">
                              {last ? `${formatMonthDay(last)} 更新` : "还没有记录"}
                            </span>
                          </span>
                          <span className="mk-row-right">
                            <span
                              className={
                                "mk-row-val" +
                                (val == null ? " mt-muted" : "")
                              }
                            >
                              {showMoney(val)}
                            </span>
                            <span className="mk-row-chevron">
                              <Icon name="chevron-right" size={14} />
                            </span>
                          </span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </InkCard>
            );
          })}

          {plainWallets.length === 0 && (
            <InkCard>
              <div className="mt-card-head">
                <span className="mt-card-title">
                  <Icon name="expenses" size={16} />
                  <span>人民币 / 外部投资</span>
                </span>
              </div>
              <button
                type="button"
                className="mt-add-row-btn"
                onClick={() => setSheet({ kind: "wallet", mode: "plain" })}
              >
                <Icon name="plus" size={15} />
                <span>添加人民币钱包</span>
              </button>
            </InkCard>
          )}

          {/* Exchange / Brokerage Accounts */}
          <InkCard>
            <div className="mt-card-head">
              <span className="mt-card-title">
                <Icon name="treasury" size={16} />
                <span>交易所 / 券商账户</span>
              </span>
              {accounts.length > 0 && (
                <span className="mt-card-meta">{accounts.length}</span>
              )}
            </div>
            {accounts.length > 0 && (
              <div className="mt-list">
                {accounts.map((wallet, idx) => {
                  const held = heldIn(wallet.id);
                  const heldText = held.length
                    ? held
                        .map((a) => {
                          const s = str(a, "symbol");
                          return /[A-Za-z]/.test(s) ? s : str(a, "name");
                        })
                        .join(" · ")
                    : "暂无持仓";
                  const val = report.wallets[wallet.id]?.value;
                  return (
                    <React.Fragment key={wallet.id}>
                      {idx > 0 && <InkHairline />}
                      <button
                        type="button"
                        className="mk-row"
                        onClick={() =>
                          setDetail({ kind: "account", id: wallet.id })
                        }
                      >
                        <span className="mk-row-main">
                          <span className="mk-row-title clamp-1">
                            {str(wallet, "name")}
                          </span>
                          <span className="mk-row-sub">{heldText}</span>
                        </span>
                        <span className="mk-row-right">
                          <span
                            className={
                              "mk-row-val" + (val == null ? " mt-muted" : "")
                            }
                          >
                            {showMoney(val, unitOfAll(held))}
                          </span>
                          <span className="mk-row-chevron">
                            <Icon name="chevron-right" size={14} />
                          </span>
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              className="mt-add-row-btn"
              onClick={() => setSheet({ kind: "wallet", mode: "account" })}
            >
              <Icon name="plus" size={15} />
              <span>添加交易所 / 钱包 / 券商</span>
            </button>
          </InkCard>

          <p className="mt-foot-note">
            加密与股票以标的为主体，数量是所有钱包的合计；估值变化含价格与汇率，不等同投资收益。
          </p>
        </>
      )}

      {/* Action Sheet for Top-Right `+` */}
      <InkActionSheet
        open={addMenuOpen}
        title="国库操作"
        onClose={() => setAddMenuOpen(false)}
        items={[
          {
            label: "记一笔变动",
            icon: "edit",
            onClick: () => setSheet({ kind: "quickMove" }),
          },
          {
            label: "新建标的（股票 / 加密）",
            icon: "metrics",
            onClick: () => setSheet({ kind: "search", assetKind: "stock" }),
          },
          {
            label: "新建账户（交易所 / 券商）",
            icon: "treasury",
            onClick: () => setSheet({ kind: "wallet", mode: "account" }),
          },
          {
            label: "新建现金 / 外部投资钱包",
            icon: "expenses",
            onClick: () => setSheet({ kind: "wallet", mode: "plain" }),
          },
        ]}
      />

      {/* Sheets */}
      {sheet?.kind === "quickMove" && (
        <QuickMoveSheet
          plainWallets={plainWallets}
          accounts={accounts}
          assets={assets}
          onClose={() => setSheet(null)}
          onPickPlain={(walletId) =>
            setSheet({ kind: "plainEntry", walletId })
          }
          onPickHolding={(walletId, assetId) =>
            setSheet({ kind: "holding", walletId, assetId })
          }
          onCreatePlainWallet={() =>
            setSheet({ kind: "wallet", mode: "plain" })
          }
          onCreateAccount={() =>
            setSheet({ kind: "wallet", mode: "account" })
          }
        />
      )}

      {sheet?.kind === "search" && (
        <AssetSearchSheet
          assets={assets}
          beta={isBeta}
          initialKind={sheet.assetKind}
          existingQuoteIds={assets.map((a) => str(a, "quoteId")).filter(Boolean)}
          assetCount={assets.length}
          onClose={() => setSheet(null)}
          onCreated={(id) => {
            setSheet(null);
            setDetail({ kind: "asset", id });
          }}
        />
      )}

      {sheet?.kind === "wallet" && (
        <WalletFormSheet
          entity={sheet.entity}
          mode={sheet.mode}
          onClose={() => setSheet(null)}
          onSaved={(id, isAcc) => {
            setSheet(null);
            setDetail({ kind: isAcc ? "account" : "wallet", id });
          }}
          onDeleted={() => {
            setSheet(null);
            setDetail(null);
          }}
        />
      )}

      {sheet?.kind === "asset" && (
        <AssetEditSheet
          entity={sheet.entity}
          locked={Boolean(sheet.entity.data.costBasisAt || sheet.entity.data.quoteId ||
            [...entries, ...prices].some(row => row.data.assetId === sheet.entity.id))}
          onClose={() => setSheet(null)}
          onDeleted={() => {
            setSheet(null);
            setDetail(null);
          }}
        />
      )}

      {sheet?.kind === "costBasis" && (() => {
        const target = assets.find((a) => a.id === sheet.assetId);
        return target && !skipsCostTracking(target) ? (
          <CostBasisSheet
            asset={target}
            actualQuantity={report.assets[target.id]?.quantity ?? 0n}
            onClose={() => setSheet(null)}
          />
        ) : null;
      })()}

      {sheet?.kind === "costGuide" && (
        <CostAutomationGuideSheet onClose={() => setSheet(null)} />
      )}

      {sheet?.kind === "holding" && (
        <HoldingFormSheet
          entries={entries}
          accounts={accounts}
          assets={assets}
          report={report}
          initialWalletId={sheet.walletId}
          initialAssetId={sheet.assetId}
          entity={sheet.entity}
          showCostFields
          onClose={() => setSheet(null)}
        />
      )}

      {sheet?.kind === "plainEntry" && (
        <PlainEntrySheet
          walletId={sheet.walletId}
          wallet={wallets.find((w) => w.id === sheet.walletId)}
          currentBalance={report.wallets[sheet.walletId]?.quantity}
          hasEntries={entries.some(
            (e) => e.data.walletId === sheet.walletId && !isCostOnlyEntry(e) && !e.data.costSourceId,
          )}
          initialMode={sheet.initialMode}
          entity={sheet.entity}
          onClose={() => setSheet(null)}
        />
      )}

      {toast && (
        <div className="mk-undo-toast" role="status">
          <span>{toast}</span>
        </div>
      )}
    </InkScreen>
  );
}

/* ─────────────────────────── Shared Hero & Chart Card ─────────────────────────── */

function ValueHeroCard({
  title,
  report,
  range,
  onRangeChange,
  note,
  unit = CNY,
  breakdown,
  actions,
}: {
  title: string;
  report: TreasuryReport;
  range: RangeKey;
  onRangeChange: (next: RangeKey) => void;
  note?: string;
  unit?: Unit;
  breakdown?: { label: string; value: string }[];
  actions?: React.ReactNode;
}) {
  const from = useMemo(() => {
    if (range === "all") return "";
    return new Date(Date.now() - Number(range) * 86_400_000).toISOString();
  }, [range, report.points]);

  const rate = 1; // historical prices are already in CNY
  const chartPoints = useMemo(
    () =>
      treasuryTrend(report.points, from, 180).map((p) => ({
        x: p.at,
        y: p.value === null ? null : Number(p.value) / 100 / rate,
        label: formatMonthDay(p.at),
      })),
    [report.points, from, rate],
  );

  const firstY = chartPoints[0]?.y;
  const lastY = chartPoints.at(-1)?.y;
  const change =
    chartPoints.length > 1 && firstY != null && lastY != null
      ? lastY - firstY
      : null;

  const formatChartVal = (v: number) =>
    (v < 0 ? "−" : "") +
    "¥" +
    Math.abs(v).toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <InkCard>
      <div className="mt-hero-eyebrow">
        {title} · {unit.currency === "CNY" ? "折合人民币" : `以${unit.currency}计价`}
        {report.unknown && report.known ? " · 已估" : ""}
        {note ? ` · ${note}` : ""}
      </div>

      <InkFigure value={report.unknown && !report.known ? "估值未知" : showMoney(report.total, unit)} size="lg" />

      {report.known > 0 && unit.currency !== "CNY" && (
        <div className="mt-hero-subval">≈ {money(report.total)}</div>
      )}

      {(change !== null || report.unknown > 0) && (
        <div className="mt-change-row">
          {change !== null && (
            <>
              <span className={change >= 0 ? "mt-up" : "mt-down"}>
                {change >= 0 ? "+" : "−"}
                ¥
                {Math.abs(change).toLocaleString("zh-CN", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <span>{range === "all" ? "全部时间" : `近 ${range} 天`}</span>
            </>
          )}
          {report.unknown > 0 && <span>· {report.unknown} 项估值未知</span>}
        </div>
      )}

      {breakdown && breakdown.length > 0 && (
        <>
          <InkHairline />
          {breakdown.length === 4 ? (
            <>
              <InkStatRow items={breakdown.slice(0, 2)} />
              <InkHairline />
              <InkStatRow items={breakdown.slice(2, 4)} />
            </>
          ) : breakdown.length >= 5 ? (
            <>
              <InkStatRow items={breakdown.slice(0, 3)} />
              <InkHairline />
              <InkStatRow items={breakdown.slice(3)} />
            </>
          ) : (
            <InkStatRow items={breakdown} />
          )}
        </>
      )}

      {chartPoints.filter((p) => p.y !== null).length > 1 && (
        <>
          <InkHairline />
          <InkLineChart
            points={chartPoints}
            label="估值走势"
            formatValue={formatChartVal}
            height={128}
          />
        </>
      )}

      <InkChipBar
        items={RANGE_ITEMS}
        value={range}
        onChange={onRangeChange}
        size="sm"
      />

      {actions}
    </InkCard>
  );
}

/* ─────────────────────────── SubPage 1: Asset Detail ─────────────────────────── */

function AssetDetailView({
  asset,
  wallets,
  accounts,
  entries,
  prices,
  livePrices,
  cost,
  quote,
  quoteStatus,
  unit,
  onBack,
  onHolding,
  onCalibrateCost,
  onOpenCostGuide,
  onEditAsset,
  onNewAccount,
}: {
  asset: Entity;
  wallets: Entity[];
  accounts: Entity[];
  entries: Entity[];
  prices: Entity[];
  livePrices: Record<string, string | undefined>;
  cost?: TreasuryCost;
  quote: Quote | undefined;
  quoteStatus?: string;
  unit: Unit;
  onBack: () => void;
  onHolding: (walletId?: string, entity?: Entity) => void;
  onCalibrateCost: () => void;
  onOpenCostGuide: () => void;
  onEditAsset: () => void;
  onNewAccount: () => void;
}) {
  const [range, setRange] = useState<RangeKey>("90");
  const [flowLimit, setFlowLimit] = useState(50);

  const assetEntries = useMemo(
    () => entries.filter((e) => e.data.assetId === asset.id),
    [entries, asset.id],
  );
  const now = useMemo(() => new Date().toISOString(), [assetEntries, prices, livePrices]);
  const scoped = useMemo(
    () =>
      treasury({
        wallets,
        assets: [asset],
        entries: assetEntries,
        prices,
        live: livePrices,
        now,
      }),
    [wallets, asset, assetEntries, prices, livePrices, now],
  );

  const total: AssetTotal | undefined = scoped.assets[asset.id];
  const symbol = str(asset, "symbol");
  const holders = useMemo(
    () =>
      Object.entries(total?.byWallet ?? {})
        .filter(([, q]) => q !== 0n)
        .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)),
    [total],
  );
  const otherAccounts = useMemo(
    () => accounts.filter((w) => (total?.byWallet[w.id] ?? 0n) === 0n),
    [accounts, total],
  );
  const orderedEntries = useMemo(
    () =>
      assetEntries
        .filter((e) => !isCostOnlyEntry(e) && !e.data.costSourceId)
        .sort(
          (a, b) => str(b, "at").localeCompare(str(a, "at")) || b.id.localeCompare(a.id),
        ),
    [assetEntries],
  );

  const priceDisplay = quote
    ? signOf(quote.currency) + showUnitPrice(quote.price)
    : total?.price != null
      ? "¥" + showUnitPrice(formatDecimal(total.price, 6))
      : "未知";

  const changeDisplay =
    quote?.changePercent !== undefined
      ? (quote.changePercent >= 0 ? "+" : "") + quote.changePercent.toFixed(2) + "%"
      : "—";
  const changeTone: "normal" | "live" | "danger" =
    quote?.changePercent === undefined
      ? "normal"
      : quote.changePercent >= 0
        ? "live"
        : "danger";

  const walletName = (id: unknown) =>
    str(wallets.find((w) => w.id === id), "name", "已删除钱包");

  return (
    <MobileSubPage
      title={str(asset, "name")}
      onBack={onBack}
      right={
        <>
          <InkNavIcon
            icon="plus"
            label="记录持仓"
            onClick={() => onHolding(otherAccounts[0]?.id ?? accounts[0]?.id)}
          />
          <InkNavIcon
            icon="sliders"
            label="编辑标的"
            onClick={onEditAsset}
          />
        </>
      }
    >
      <ValueHeroCard
        title={str(asset, "name")}
        report={scoped}
        range={range}
        onRangeChange={setRange}
        note={quoteStatus ?? "账本估值"}
        unit={unit}
      />

      <InkCard>
        <div className="mk-stat-cell">
          <small>总数量</small>
          <strong style={{ fontSize: "clamp(16px, 5vw, 20px)", overflow: "visible", textOverflow: "clip" }}>
            {showQty(total?.quantity)}{assetQuantityUnit(asset) ? ` ${assetQuantityUnit(asset)}` : ""}
          </strong>
        </div>
        <InkHairline />
        <InkStatRow
          items={[
            { label: "现价", value: priceDisplay },
            { label: "涨跌", value: changeDisplay, tone: changeTone },
          ]}
        />
      </InkCard>

      {cost && asset.data.kind !== "fiat" && (
        <AssetCostCard
          asset={asset}
          cost={cost}
          entries={assetEntries}
          quote={quote}
          onCalibrate={onCalibrateCost}
          onOpenGuide={onOpenCostGuide}
        />
      )}

      <InkSectionLabel
        title="来自哪些钱包"
        aside={holders.length ? `${holders.length} 个` : undefined}
      />
      <InkCard>
        {holders.length > 0 ? (
          <div className="mt-list">
            {holders.map(([walletId, q], idx) => {
              const part =
                total && total.quantity > 0n && q > 0n
                  ? Number((q * 1000n) / total.quantity) / 1000
                  : null;
              const val = holdingValueCents(q, total?.price);
              return (
                <React.Fragment key={walletId}>
                  {idx > 0 && <InkHairline />}
                  <button
                    type="button"
                    className="mt-holding-row"
                    onClick={() => onHolding(walletId)}
                  >
                    <span className="mt-holding-top">
                      <span className="mt-holding-name">
                        {walletName(walletId)}
                      </span>
                      <span className="mt-holding-val">
                        {showMoney(val, unit)}
                      </span>
                    </span>
                    {part !== null && <InkMeter progress={part} />}
                    <span className="mt-holding-meta">
                      {showCompactQty(q, asset)}
                      {assetQuantityUnit(asset) ? ` ${assetQuantityUnit(asset)}` : ""}{part !== null ? ` · ${(part * 100).toFixed(1)}%` : ""}
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <InkEmpty text="还没有钱包持有该标的" />
        )}

        {accounts.length > 0 ? (
          <button
            type="button"
            className="mt-add-row-btn"
            onClick={() => onHolding(otherAccounts[0]?.id ?? accounts[0]?.id)}
          >
            <Icon name="plus" size={15} />
            <span>在钱包中添加 / 调整持仓</span>
          </button>
        ) : (
          <button
            type="button"
            className="mt-add-row-btn"
            onClick={onNewAccount}
          >
            <Icon name="plus" size={15} />
            <span>先新建交易所 / 券商账户</span>
          </button>
        )}
      </InkCard>

      <InkSectionLabel title="流水" aside="点一条可纠正" />
      <InkCard>
        {orderedEntries.length > 0 ? (
          <div className="mt-list">
            {orderedEntries.slice(0, flowLimit).map((entry, idx) => {
              const info = formatDeltaEntry(
                entry,
                scoped.entryChanges[entry.id],
                assetQuantityUnit(asset),
                false,
                asset,
              );
              const wName = walletName(entry.data.walletId);
              const titleText = info.title ? `${wName} · ${info.title}` : wName;
              const costSuffix = (() => {
                if (skipsCostTracking(asset) || entry.data.mode !== "delta") return "";
                const currency = costCurrencyOf(asset);
                if (entry.data.costKind === "buy") {
                  const amt = parseDecimal(str(entry, "costAmount"));
                  return amt !== null ? ` · 买入成本 ${formatCostScaled(amt, currency)}` : "";
                }
                if (entry.data.costKind === "yield") return " · 零成本收益";
                if (entry.data.costKind === "sell") {
                  const proceeds = parseDecimal(str(entry, "costAmount"));
                  return proceeds === null ? " · 未记卖出实收" : " · 卖出实收 " + formatCostScaled(proceeds, currency);
                }
                return "";
              })();
              return (
                <React.Fragment key={entry.id}>
                  {idx > 0 && <InkHairline />}
                  <button
                    type="button"
                    className="mk-row"
                    onClick={() => onHolding(str(entry, "walletId"), entry)}
                  >
                    <span className="mk-row-main">
                      <span className="mk-row-title clamp-1">{titleText}</span>
                      <span className="mk-row-sub">{info.sub}{costSuffix}</span>
                    </span>
                    <span className="mk-row-right">
                      <span
                        className={
                          "mk-row-val" +
                          (info.tone === "up"
                            ? " mt-up"
                            : info.tone === "down"
                              ? " mt-down"
                              : info.tone === "muted"
                                ? " mt-muted"
                                : "")
                        }
                      >
                        {info.figure}
                      </span>
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
            {orderedEntries.length > flowLimit && (
              <>
                <InkHairline />
                <button
                  type="button"
                  className="mt-add-row-btn"
                  onClick={() => setFlowLimit((n) => n + 50)}
                >
                  查看更多流水（余 {orderedEntries.length - flowLimit} 条）
                </button>
              </>
            )}
          </div>
        ) : (
          <InkEmpty text="还没有记录" />
        )}
      </InkCard>
    </MobileSubPage>
  );
}

/* ─────────────────────────── SubPage 2: Plain Wallet Detail ─────────────────────────── */

function WalletDetailView({
  wallet,
  entries,
  onBack,
  onAddEntry,
  onEditEntry,
  onEditWallet,
}: {
  wallet: Entity;
  entries: Entity[];
  onBack: () => void;
  onAddEntry: (mode: "set" | "delta") => void;
  onEditEntry: (entry: Entity) => void;
  onEditWallet: () => void;
}) {
  const [range, setRange] = useState<RangeKey>("90");
  const [flowLimit, setFlowLimit] = useState(50);

  const walletEntries = useMemo(
    () => entries.filter((e) => e.data.walletId === wallet.id),
    [entries, wallet.id],
  );
  const now = useMemo(() => new Date().toISOString(), [walletEntries]);
  const scoped = useMemo(
    () =>
      treasury({
        wallets: [wallet],
        assets: [],
        entries: walletEntries,
        now,
      }),
    [wallet, walletEntries, now],
  );

  const orderedEntries = useMemo(
    () =>
      walletEntries
        .filter((e) => !isCostOnlyEntry(e) && !e.data.costSourceId)
        .sort(
          (a, b) => str(b, "at").localeCompare(str(a, "at")) || b.id.localeCompare(a.id),
        ),
    [walletEntries],
  );

  return (
    <MobileSubPage
      title={str(wallet, "name")}
      onBack={onBack}
      right={
        <>
          <InkNavIcon
            icon="sliders"
            label="编辑账户"
            onClick={onEditWallet}
          />
          <InkNavIcon
            icon="plus"
            label="记录变化"
            onClick={() => onAddEntry(orderedEntries.length ? "delta" : "set")}
          />
        </>
      }
    >
      <ValueHeroCard
        title={str(wallet, "name")}
        report={scoped}
        range={range}
        onRangeChange={setRange}
        actions={
          <div className="mt-quick-actions">
            <button
              type="button"
              className="mk-pill solid"
              onClick={() => onAddEntry("set")}
            >
              校准余额
            </button>
            <button
              type="button"
              className="mk-pill"
              onClick={() => onAddEntry("delta")}
            >
              增减变动
            </button>
          </div>
        }
      />

      <InkCard>
        <InkStatRow
          items={[
            { label: "数量", value: showQty(scoped.wallets[wallet.id]?.quantity) },
            { label: "单价", value: str(wallet, "unitPrice") || "—" },
            { label: "汇率", value: str(wallet, "exchangeRate") || "—" },
          ]}
        />
      </InkCard>

      <InkSectionLabel title="流水 · 点一条可纠正" aside={`${orderedEntries.length} 条`} />
      <InkCard>
        {orderedEntries.length > 0 ? (
          <div className="mt-list">
            {orderedEntries.slice(0, flowLimit).map((entry, idx) => {
              const info = formatDeltaEntry(
                entry,
                scoped.entryChanges[entry.id],
                "元",
                true,
              );
              return (
                <React.Fragment key={entry.id}>
                  {idx > 0 && <InkHairline />}
                  <button
                    type="button"
                    className="mk-row"
                    onClick={() => onEditEntry(entry)}
                  >
                    <span className="mk-row-main">
                      <span className="mk-row-title clamp-1">{info.title}</span>
                      <span className="mk-row-sub">{info.sub}</span>
                    </span>
                    <span className="mk-row-right">
                      <span
                        className={
                          "mk-row-val" +
                          (info.tone === "up"
                            ? " mt-up"
                            : info.tone === "down"
                              ? " mt-down"
                              : info.tone === "muted"
                                ? " mt-muted"
                                : "")
                        }
                      >
                        {info.figure}
                      </span>
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
            {orderedEntries.length > flowLimit && (
              <>
                <InkHairline />
                <button
                  type="button"
                  className="mt-add-row-btn"
                  onClick={() => setFlowLimit((n) => n + 50)}
                >
                  查看更多流水（余 {orderedEntries.length - flowLimit} 条）
                </button>
              </>
            )}
          </div>
        ) : (
          <InkEmpty text="还没有记录变化" />
        )}
      </InkCard>
    </MobileSubPage>
  );
}

/* ─────────────────────────── SubPage 3: Exchange/Brokerage Account Detail ─────────────────────────── */

function AccountDetailView({
  account,
  wallets,
  assets,
  entries,
  prices,
  livePrices,
  quoteOf,
  unitOf,
  unitOfAll,
  onBack,
  onHolding,
  onOpenAsset,
  onEditAccount,
}: {
  account: Entity;
  wallets: Entity[];
  assets: Entity[];
  entries: Entity[];
  prices: Entity[];
  livePrices: Record<string, string | undefined>;
  quoteOf: (a: Entity) => Quote | undefined;
  unitOf: (a: Entity) => Unit;
  unitOfAll: (list: Entity[]) => Unit;
  onBack: () => void;
  onHolding: (assetId?: string, entity?: Entity) => void;
  onOpenAsset: (assetId: string) => void;
  onEditAccount: () => void;
}) {
  const [range, setRange] = useState<RangeKey>("90");
  const [flowLimit, setFlowLimit] = useState(50);

  const accountEntries = useMemo(
    () => entries.filter((e) => e.data.walletId === account.id),
    [entries, account.id],
  );
  const now = useMemo(() => new Date().toISOString(), [entries, prices, livePrices]);
  const scoped = useMemo(
    () =>
      treasury({
        wallets,
        assets,
        entries,
        prices,
        live: livePrices,
        now,
        walletId: account.id,
      }),
    [account.id, wallets, assets, entries, prices, livePrices, now],
  );

  const heldAssets = useMemo(
    () =>
      assets.filter(
        (a) => (scoped.assets[a.id]?.byWallet[account.id] ?? 0n) !== 0n,
      ),
    [assets, scoped, account.id],
  );

  const orderedEntries = useMemo(
    () =>
      accountEntries
        .filter((e) => !isCostOnlyEntry(e) && !e.data.costSourceId)
        .sort(
          (a, b) => str(b, "at").localeCompare(str(a, "at")) || b.id.localeCompare(a.id),
        ),
    [accountEntries],
  );

  return (
    <MobileSubPage
      title={str(account, "name")}
      onBack={onBack}
      right={
        <>
          <InkNavIcon
            icon="sliders"
            label="编辑账户"
            onClick={onEditAccount}
          />
          <InkNavIcon
            icon="plus"
            label="设定持仓"
            onClick={() => onHolding(undefined)}
          />
        </>
      }
    >
      <ValueHeroCard
        title={str(account, "name")}
        report={scoped}
        range={range}
        onRangeChange={setRange}
        unit={unitOfAll(heldAssets)}
      />

      <InkSectionLabel title="持仓 · 点一项可调整" aside={`${heldAssets.length} 个`} />
      <InkCard>
        {heldAssets.length > 0 ? (
          <div className="mt-list">
            {heldAssets.map((asset, idx) => {
              const qty = scoped.assets[asset.id]?.byWallet[account.id] ?? 0n;
              const price = scoped.assets[asset.id]?.price;
              const val = holdingValueCents(qty, price);
              const q = quoteOf(asset);
              const symbol = str(asset, "symbol");
              return (
                <React.Fragment key={asset.id}>
                  {idx > 0 && <InkHairline inset={44} />}
                  <button
                    type="button"
                    className="mk-row"
                    onClick={() => onHolding(asset.id)}
                  >
                    <span
                      className="mt-asset-badge"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAsset(asset.id);
                      }}
                    >
                      {assetBadgeText(asset)}
                    </span>
                    <span className="mk-row-main">
                      <span className="mt-title-row">
                        <span className="mk-row-title clamp-1">
                          {str(asset, "name")}
                        </span>
                        {assetTitleCode(asset) && (
                          <span className="mt-code-tag">{assetTitleCode(asset)}</span>
                        )}
                      </span>
                      <span className="mt-sub-inline">
                        <span>
                          {showCompactQty(qty, asset)}
                          {assetQuantityUnit(asset) ? ` ${assetQuantityUnit(asset)}` : ""}
                        </span>
                        {q?.changePercent !== undefined && (
                          <span
                            className={
                              q.changePercent >= 0 ? "mt-up" : "mt-down"
                            }
                          >
                            {q.changePercent >= 0 ? "+" : ""}
                            {q.changePercent.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="mk-row-right">
                      <span className="mk-row-val">
                        {showMoney(val, unitOf(asset))}
                      </span>
                      <span className="mk-row-chevron">
                        <Icon name="chevron-right" size={14} />
                      </span>
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <InkEmpty text="这个账户还没有持仓" />
        )}
        <button
          type="button"
          className="mt-add-row-btn"
          onClick={() => onHolding(undefined)}
        >
          <Icon name="plus" size={15} />
          <span>设定一个标的的数量</span>
        </button>
      </InkCard>

      <InkSectionLabel title="流水" aside="点一条可纠正" />
      <InkCard>
        {orderedEntries.length > 0 ? (
          <div className="mt-list">
            {orderedEntries.slice(0, flowLimit).map((entry, idx) => {
              const asset = assets.find((a) => a.id === entry.data.assetId);
              const unitName = asset ? assetQuantityUnit(asset) : "";
              const aName = asset ? str(asset, "name") : "标的";
              const info = formatDeltaEntry(
                entry,
                scoped.entryChanges[entry.id],
                unitName,
                false,
                asset,
              );
              const titleText = info.title ? `${aName} · ${info.title}` : aName;
              return (
                <React.Fragment key={entry.id}>
                  {idx > 0 && <InkHairline />}
                  <button
                    type="button"
                    className="mk-row"
                    onClick={() =>
                      onHolding(
                        entry.data.assetId ? str(entry, "assetId") : undefined,
                        entry,
                      )
                    }
                  >
                    <span className="mk-row-main">
                      <span className="mk-row-title clamp-1">{titleText}</span>
                      <span className="mk-row-sub">{info.sub}</span>
                    </span>
                    <span className="mk-row-right">
                      <span
                        className={
                          "mk-row-val" +
                          (info.tone === "up"
                            ? " mt-up"
                            : info.tone === "down"
                              ? " mt-down"
                              : info.tone === "muted"
                                ? " mt-muted"
                                : "")
                        }
                      >
                        {info.figure}
                      </span>
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
            {orderedEntries.length > flowLimit && (
              <>
                <InkHairline />
                <button
                  type="button"
                  className="mt-add-row-btn"
                  onClick={() => setFlowLimit((n) => n + 50)}
                >
                  查看更多流水（余 {orderedEntries.length - flowLimit} 条）
                </button>
              </>
            )}
          </div>
        ) : (
          <InkEmpty text="还没有记录" />
        )}
      </InkCard>
    </MobileSubPage>
  );
}

/* ─────────────────────────── Bottom Sheets ─────────────────────────── */

function QuickMoveSheet({
  plainWallets,
  accounts,
  assets,
  onClose,
  onPickPlain,
  onPickHolding,
  onCreatePlainWallet,
  onCreateAccount,
}: {
  plainWallets: Entity[];
  accounts: Entity[];
  assets: Entity[];
  onClose: () => void;
  onPickPlain: (walletId: string) => void;
  onPickHolding: (walletId?: string, assetId?: string) => void;
  onCreatePlainWallet: () => void;
  onCreateAccount: () => void;
}) {
  return (
    <InkSheet open title="记一笔变动" onClose={onClose} leftLabel="关闭">
      <InkSectionLabel title="现金 / 外部投资钱包" />
      <div className="mk-form-group">
        {plainWallets.length > 0 ? (
          plainWallets.map((w) => (
            <button
              key={w.id}
              type="button"
              className="mt-search-result"
              onClick={() => onPickPlain(w.id)}
            >
              <span className="mk-row-main">
                <span className="mk-row-title clamp-1">{str(w, "name")}</span>
                <span className="mk-row-sub">
                  {w.data.category === "cny" ? "人民币" : "外部投资"}
                </span>
              </span>
              <span className="mk-row-chevron">
                <Icon name="chevron-right" size={14} />
              </span>
            </button>
          ))
        ) : (
          <button
            type="button"
            className="mt-search-result"
            onClick={onCreatePlainWallet}
          >
            <span className="mk-row-title">＋ 先新建人民币钱包</span>
          </button>
        )}
      </div>

      <InkSectionLabel title="交易所 / 券商持仓" />
      <div className="mk-form-group">
        {accounts.length > 0 && assets.length > 0 ? (
          <button
            type="button"
            className="mt-search-result"
            onClick={() => onPickHolding(accounts[0].id, assets[0].id)}
          >
            <span className="mk-row-main">
              <span className="mk-row-title">设定或增减标的持仓</span>
              <span className="mk-row-sub">
                {accounts.length} 个账户 · {assets.length} 个标的
              </span>
            </span>
            <span className="mk-row-chevron">
              <Icon name="chevron-right" size={14} />
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="mt-search-result"
            onClick={onCreateAccount}
          >
            <span className="mk-row-title">＋ 先新建交易所 / 券商账户</span>
          </button>
        )}
      </div>
    </InkSheet>
  );
}

function AssetSearchSheet({
  assets, beta,
  initialKind,
  existingQuoteIds,
  assetCount,
  onClose,
  onCreated,
}: {
  initialKind: AssetKind;
  assets: Entity[]; beta: boolean;
  existingQuoteIds: string[];
  assetCount: number;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [kind, setKind] = useState<AssetKind>(initialKind);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuoteMatch[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [manualPrice, setManualPrice] = useState("");

  async function runSearch(e?: React.FormEvent) {
    e?.preventDefault();
    const q = query.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    try {
      setResults(await searchQuotes(q, kind));
    } catch {
      setError("行情服务暂时不可用，可以先手动添加。");
    } finally {
      setBusy(false);
    }
  }

  async function addMatch(match: QuoteMatch) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const id = await put("asset", {
        name: match.kind === "crypto" && match.symbol.trim() ? match.symbol.trim().toUpperCase() : match.name,
        symbol: match.symbol,
        kind: match.kind,
        quoteId: match.quoteId,
        currency: match.currency,
        order: assetCount,
      });
      void fetchQuotes([match.quoteId]).catch(() => undefined);
      onCreated(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  async function addManual() {
    if (busy) return;
    const name = query.trim();
    if (!name) return;
    if (assets.some(a=>matchesSymbol(a,kind,code.trim()||name))) return setError("已有相同代码，请在原标的中记录。");
    const data: Data = { name, kind, order: assetCount, ...(beta && code.trim() ? {symbol:code.trim().toUpperCase()} : {}) };
    const price = manualPrice.trim();
    if (price) {
      if (!UNSIGNED_DECIMAL_RE.test(price)) {
        setError("备用价格需为非负数字");
        return;
      }
      data.manualPrice = price;
    }
    setBusy(true);
    setError("");
    try {
      const id = await put("asset", data);
      onCreated(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <InkSheet open title="添加标的" onClose={onClose}>
      <InkSegmented
        onCard
        options={[
          { value: "stock" as const, label: "股票 / 基金" },
          { value: "crypto" as const, label: "加密货币" },
        ]}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setResults(null);
          setError("");
        }}
      />

      <form className="mt-search-bar" onSubmit={(e) => void runSearch(e)}>
        <input
          type="text"
          className="mk-field-input"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            kind === "stock"
              ? "英伟达、NVDA、小米、00700"
              : "Bitcoin、ETH、SOL"
          }
        />
        <button
          type="submit"
          className="mk-pill solid"
          disabled={busy || !query.trim()}
        >
          {busy ? "…" : "搜索"}
        </button>
      </form>

      {error && <div className="mt-warn-note">{error}</div>}

      {results && (
        <>
          <InkSectionLabel title="搜索结果" aside={`${results.length} 项`} />
          <div className="mk-form-group">
            {results.length > 0 ? (
              results.map((match) => {
                const added = existingQuoteIds.includes(match.quoteId) || assets.some(a=>matchesSymbol(a,kind,match.symbol));
                return (
                  <button
                    key={match.quoteId}
                    type="button"
                    className="mt-search-result"
                    disabled={added || busy}
                    onClick={() => void addMatch(match)}
                  >
                    <span className="mk-row-main">
                      <span className="mk-row-title clamp-1">{match.name}</span>
                      <span className="mk-row-sub">
                        {match.symbol} · {match.market} · {match.currency}
                      </span>
                    </span>
                    <span className="mk-pill sm">
                      {added ? "已添加" : "添加"}
                    </span>
                  </button>
                );
              })
            ) : (
              <InkEmpty text="没有找到，换个写法试试或下方手动添加" />
            )}
          </div>
        </>
      )}

      {query.trim() && (
        <>
          <InkSectionLabel title="手动添加" />
          <div className="mk-form-group">
            {beta && (
              <div className="mk-form-row">
                <span className="mk-form-label">标的代码</span>
                <input
                  type="text"
                  className="mk-form-input right"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="例如 BTC"
                />
              </div>
            )}
            <div className="mk-form-row">
              <span className="mk-form-label">备用价 (¥)</span>
              <input
                type="text"
                inputMode="decimal"
                className="mk-form-input right"
                placeholder="可选，稍后也可填写"
                value={manualPrice}
                onChange={(e) => setManualPrice(e.target.value)}
              />
            </div>
          </div>
          <button
            type="button"
            className="mk-pill full"
            disabled={busy}
            onClick={() => void addManual()}
          >
            手动添加「{query.trim()}」
          </button>
        </>
      )}
    </InkSheet>
  );
}

function WalletFormSheet({
  entity,
  mode,
  onClose,
  onSaved,
  onDeleted,
}: {
  entity?: Entity;
  mode: "plain" | "account";
  onClose: () => void;
  onSaved: (id: string, isAcc: boolean) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(entity ? str(entity, "name") : "");
  const [category, setCategory] = useState<string>(
    entity
      ? str(entity, "category")
      : mode === "plain"
        ? "cny"
        : "crypto",
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const canSave = name.trim().length > 0 && !saving;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const isAcc = category === "crypto" || category === "stock" || category === "bank";
      const base: Data = entity
        ? { ...entity.data }
        : isAcc
          ? { currency: "CNY" }
          : {
              currency: "CNY",
              asset: category === "cny" ? "人民币" : "",
              unitPrice: "1",
              exchangeRate: "1",
            };
      base.name = name.trim();
      base.category = category;
      if (!base.currency) base.currency = "CNY";
      const id = await put("wallet", base, entity);
      onSaved(id, isAcc);
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  const categoryOptions =
    mode === "plain"
      ? [
          { value: "cny", label: "人民币" },
          { value: "external", label: "外部投资" },
        ]
      : [
          { value: "crypto", label: "加密资产" },
          { value: "stock", label: "股票券商" },
          { value: "bank", label: "多币种银行" },
        ];

  return (
    <InkSheet
      open
      title={
        entity
          ? "编辑账户"
          : mode === "plain"
            ? "新建现金钱包"
            : "新建交易所 / 券商"
      }
      onClose={onClose}
      rightLabel={saving ? "保存中…" : "保存"}
      rightDisabled={!canSave}
      onRight={() => void save()}
    >
      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">名称</span>
          <input
            type="text"
            className="mk-form-input right"
            autoFocus={!entity}
            placeholder={
              mode === "plain"
                ? "如 招行、支付宝、余额宝"
                : "如 币安、OKX、冷钱包、富途"
            }
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="mk-form-row col">
          <span className="mk-form-label">
            {mode === "plain" ? "类别" : "主要持有"}
          </span>
          <InkSegmented
            options={categoryOptions}
            value={category}
            onChange={setCategory}
          />
        </div>
      </div>

      {error && <div className="mt-form-error">{error}</div>}

      {entity && (
        <div className="mt-danger-zone">
          {confirmDelete ? (
            <div className="mt-confirm-row">
              <button
                type="button"
                className="mk-pill"
                onClick={() => setConfirmDelete(false)}
              >
                保留
              </button>
              <button
                type="button"
                className="mk-pill danger"
                onClick={() => {
                  perform(remove(entity).then(() => onDeleted()));
                }}
              >
                确认移入回收站
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mk-pill danger full"
              onClick={() => setConfirmDelete(true)}
            >
              移入回收站
            </button>
          )}
        </div>
      )}
    </InkSheet>
  );
}

function AssetEditSheet({
  entity, locked,
  onClose,
  onDeleted,
}: {
  entity: Entity;
  locked: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [baseEntity] = useState<Entity>(() => entity);
  const [name, setName] = useState(str(baseEntity, "name"));
  const [symbol, setSymbol] = useState(str(baseEntity, "symbol"));
  const [manualPrice, setManualPrice] = useState(str(baseEntity, "manualPrice"));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const priceTrimmed = manualPrice.trim();
  const priceValid = !priceTrimmed || UNSIGNED_DECIMAL_RE.test(priceTrimmed);
  const canSave = name.trim().length > 0 && priceValid && !saving;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const next: Data = {
        ...baseEntity.data,
        name: name.trim(),
        symbol: symbol.trim(),
      };
      if (priceTrimmed) {
        next.manualPrice = priceTrimmed;
      } else {
        delete next.manualPrice;
      }
      await saveEdit("asset", baseEntity.id, baseEntity.data, next);
      onClose();
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  return (
    <InkSheet
      open
      title="编辑标的"
      onClose={onClose}
      rightLabel={saving ? "保存中…" : "保存"}
      rightDisabled={!canSave}
      onRight={() => void save()}
    >
      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">名称</span>
          <input
            type="text"
            className="mk-form-input right"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">{locked ? "代码（已有行情或历史）" : "代码"}</span>
          <input
            type="text"
            className="mk-form-input right"
            placeholder="如 BTC、NVDA"
            disabled={locked}
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
          />
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">备用价 (¥)</span>
          <input
            type="text"
            inputMode="decimal"
            className="mk-form-input right"
            placeholder="行情不可用时使用"
            value={manualPrice}
            onChange={(e) => setManualPrice(e.target.value)}
          />
        </div>
      </div>

      {!priceValid && (
        <div className="mt-form-error">备用价格需为非负数字，最多 12 位小数</div>
      )}
      {error && <div className="mt-form-error">{error}</div>}

      <div className="mt-danger-zone">
        {confirmDelete ? (
          <div className="mt-confirm-row">
            <button
              type="button"
              className="mk-pill"
              onClick={() => setConfirmDelete(false)}
            >
              保留
            </button>
            <button
              type="button"
              className="mk-pill danger"
              onClick={() => {
                perform(remove(entity).then(() => onDeleted()));
              }}
            >
              确认移入回收站
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="mk-pill danger full"
            onClick={() => setConfirmDelete(true)}
          >
            移入回收站
          </button>
        )}
      </div>
    </InkSheet>
  );
}

function HoldingFormSheet({
  entries,
  accounts,
  assets,
  report,
  initialWalletId,
  initialAssetId,
  entity,
  showCostFields,
  onClose,
}: {
  accounts: Entity[];
  entries: Entity[];
  assets: Entity[];
  report: TreasuryReport;
  initialWalletId?: string;
  initialAssetId?: string;
  entity?: Entity;
  showCostFields: boolean;
  onClose: () => void;
}) {
  const [baseEntity] = useState<Entity | undefined>(() => entity);
  const initialQtyRaw = baseEntity ? str(baseEntity, "quantity") : "";
  const initialQtyScaled =
    baseEntity && isValidSignedDecimal(initialQtyRaw) ? parseDecimal(initialQtyRaw) : null;
  const initialAssetIdVal = baseEntity
    ? str(baseEntity, "assetId")
    : initialAssetId ?? assets[0]?.id ?? "";
  const initialCostKind = baseEntity?.data.mode === "delta" ? str(baseEntity, "costKind") : "";
  const initialCostAmount = initialCostKind === "buy" || initialCostKind === "sell" ? str(baseEntity, "costAmount") : "";
  const initialCostQuantity = baseEntity ? str(baseEntity, "costQuantity") : "";
  const initialBuyPrice =
    initialCostKind === "buy"
      ? divideCostDecimal(initialCostAmount, initialCostQuantity || initialQtyRaw)
      : "";

  const [walletId, setWalletId] = useState(
    baseEntity ? str(baseEntity, "walletId") : initialWalletId ?? accounts[0]?.id ?? "",
  );
  const [assetId, setAssetId] = useState(initialAssetIdVal);
  const [mode, setMode] = useState<"set" | "delta">(
    baseEntity ? (baseEntity.data.mode === "delta" ? "delta" : "set") : "set",
  );

  const initialQty = (() => {
    if (baseEntity) {
      return baseEntity.data.mode === "delta" && initialQtyRaw.startsWith("-")
        ? initialQtyRaw.slice(1)
        : initialQtyRaw;
    }
    if (walletId && assetId) {
      const cur = report.assets[assetId]?.byWallet[walletId];
      if (cur !== undefined) return formatDecimal(cur, 12);
    }
    return "";
  })();

  const [negative, setNegative] = useState(
    baseEntity ? baseEntity.data.mode === "delta" && initialQtyRaw.startsWith("-") : false,
  );
  const [quantity, setQuantity] = useState(initialQty);
  const [reason, setReason] = useState(baseEntity ? str(baseEntity, "reason") : "");
  const [exactAtIso] = useState(() =>
    baseEntity ? str(baseEntity, "at") : new Date().toISOString(),
  );
  const [atLocal, setAtLocal] = useState(() => toLocalDateTimeInput(exactAtIso));
  const [atTouched, setAtTouched] = useState(false);
  const [buyPrice, setBuyPrice] = useState(initialBuyPrice);
  const [recordSell, setRecordSell] = useState(() => !baseEntity || initialCostKind === "sell");
  const [sellAmount, setSellAmount] = useState(initialCostKind === "sell" ? initialCostAmount : "");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const currentHolding =
    walletId && assetId ? report.assets[assetId]?.byWallet[walletId] : undefined;
  const selectedAsset = assets.find((a) => a.id === assetId);
  const allowCostFields = showCostFields && !(selectedAsset ? skipsCostTracking(selectedAsset) : false);
  const currency = selectedAsset ? costCurrencyOf(selectedAsset) : "USD";

  const finalQty = (() => {
    const t = quantity.trim();
    if (!t) return "";
    if (t.startsWith("-") || t.startsWith("+")) return normalizeSignedDecimal(t);
    return mode === "delta" && negative ? "-" + t : t;
  })();

  const qtyValid = isValidSignedDecimal(finalQty);
  const parsedQty = qtyValid ? parseDecimal(finalQty) : null;
  const sameEntryQty =
    parsedQty !== null && initialQtyScaled !== null && parsedQty === initialQtyScaled;
  const showBuyCost = allowCostFields && mode === "delta" && Boolean(selectedAsset) && parsedQty !== null && parsedQty > 0n;
  const showSellCost = allowCostFields && mode === "delta" && Boolean(selectedAsset) && parsedQty !== null && parsedQty < 0n;
  const buyPriceTrim = buyPrice.trim();
  const preserveCostQuantity =
    Boolean(baseEntity) &&
    assetId === initialAssetIdVal &&
    sameEntryQty &&
    Boolean(initialCostQuantity);
  const effectiveBuyQty =
    preserveCostQuantity && initialCostKind === "buy" ? initialCostQuantity : finalQty;
  const unchangedBuyCost =
    Boolean(baseEntity) &&
    initialCostKind === "buy" &&
    assetId === initialAssetIdVal &&
    sameEntryQty &&
    buyPriceTrim === initialBuyPrice &&
    Boolean(initialCostAmount);
  const buyTotalStr = showBuyCost && buyPriceTrim
    ? unchangedBuyCost
      ? initialCostAmount
      : multiplyCostDecimal(effectiveBuyQty, buyPriceTrim)
    : null;
  const buyTotalScaled = buyTotalStr ? parseDecimal(buyTotalStr) : null;
  const settlement = useSettlement({ accounts, assets, entries, walletId, assetId, currency,
    enabled: !baseEntity && (showBuyCost || (showSellCost && recordSell)), sell: showSellCost,
    amount: showSellCost ? sellAmount.trim() : buyTotalStr });
  const buyPriceValid = !showBuyCost || !buyPriceTrim || (isValidUnsignedDecimal(buyPriceTrim) && buyTotalStr !== null);
  const atValid = !atTouched || isValidLocalDateTime(atLocal);
  const isServerManaged = Boolean(baseEntity?.data.costSourceId);

  const valid =
    !isServerManaged &&
    Boolean(walletId) &&
    Boolean(assetId) &&
    qtyValid &&
    parsedQty !== null &&
    buyPriceValid &&
    (!showSellCost || !recordSell || !sellAmount.trim() || isValidUnsignedDecimal(sellAmount.trim())) &&
    atValid &&
    !saving;

  async function save() {
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const data: Data = baseEntity ? { ...baseEntity.data } : {};
      data.walletId = walletId;
      data.assetId = assetId;
      data.mode = mode;
      data.quantity = finalQty;
      data.at = atTouched ? fromLocalDateTimeInput(atLocal) : exactAtIso;
      if (reason.trim()) {
        data.reason = reason.trim();
      } else {
        delete data.reason;
      }
      if (!baseEntity && !atTouched) {
        const price = report.assets[assetId]?.price;
        if (price != null) {
          data.unitPrice = formatDecimal(price, 12);
          data.exchangeRate = "1";
        }
      } else if (assetId !== initialAssetIdVal) {
        delete data.unitPrice;
        delete data.exchangeRate;
      }
      const preserveOriginal = mode === "delta" && sameEntryQty && assetId === initialAssetIdVal &&
        ((initialCostKind === "yield" && !buyPriceTrim) || (initialCostKind === "sell" && recordSell && sellAmount.trim() === initialCostAmount));
      if (allowCostFields && !preserveOriginal) {
        delete data.costKind;
        delete data.costAmount;
        delete data.costQuantity;
        delete data.costSourceId;
        if (showBuyCost && buyTotalStr) {
          data.costKind = "buy";
          data.costAmount = buyTotalStr;
          if (preserveCostQuantity && initialCostKind === "buy") {
            data.costQuantity = initialCostQuantity;
          }
        } else if (showSellCost && recordSell) {
          data.costKind = "sell";
          if (sellAmount.trim()) data.costAmount = sellAmount.trim();
          if (preserveCostQuantity && initialCostKind === "sell") {
            data.costQuantity = initialCostQuantity;
          }
        }
      } else {
        const keepHiddenCost =
          Boolean(baseEntity) &&
          mode === "delta" &&
          assetId === initialAssetIdVal &&
          sameEntryQty &&
          ((initialCostKind === "buy" && parsedQty !== null && parsedQty > 0n && Boolean(initialCostAmount)) ||
            (initialCostKind === "yield" && parsedQty !== null && parsedQty > 0n) ||
            (initialCostKind === "sell" && parsedQty !== null && parsedQty < 0n));
        if (!keepHiddenCost) {
          delete data.costKind;
          delete data.costAmount;
          delete data.costQuantity;
          delete data.costSourceId;
        }
      }
      if (baseEntity) {
        await saveEdit("walletEntry", baseEntity.id, baseEntity.data, data);
      } else {
        await settlement.create(data);
      }
      onClose();
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  return (
    <InkSheet
      open
      title={entity ? "纠正持仓记录" : "持仓变动"}
      onClose={onClose}
      rightLabel={saving ? "保存中…" : "保存"}
      rightDisabled={!valid}
      onRight={() => void save()}
    >
      <InkSegmented
        onCard
        options={[
          { value: "set" as const, label: "设定数量" },
          { value: "delta" as const, label: "增加 / 减少" },
        ]}
        value={mode}
        onChange={(next) => {
          setMode(next);
          if (next === "set") setNegative(false);
        }}
      />

      <div className="mt-big-amount-box">
        <div className="mt-big-amount-row">
          {mode === "delta" && (
            <button
              type="button"
              className={"mt-sign-btn " + (negative ? "minus" : "plus")}
              aria-label={negative ? "减少（点击切换为增加）" : "增加（点击切换为减少）"}
              onClick={() => setNegative((v) => !v)}
            >
              {negative ? "−" : "+"}
            </button>
          )}
          <input
            type="text"
            inputMode="decimal"
            className="mt-big-amount-input"
            autoFocus={!entity}
            placeholder={mode === "set" ? "现在持有多少" : "变动数量"}
            value={quantity}
            onChange={(e) => {
              const v = e.target.value;
              if (mode === "delta" && v.startsWith("-")) {
                setNegative(true);
                setQuantity(v.slice(1));
              } else if (mode === "delta" && v.startsWith("+")) {
                setNegative(false);
                setQuantity(v.slice(1));
              } else {
                setQuantity(v);
              }
            }}
          />
        </div>
        {currentHolding !== undefined && (
          <div className="mt-big-amount-hint">
            当前持有 {showQty(currentHolding)}
          </div>
        )}
      </div>

      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">钱包</span>
          <select
            className="mk-form-select"
            value={walletId}
            onChange={(e) => setWalletId(e.target.value)}
          >
            <option value="">请选择</option>
            {accounts.map((w) => (
              <option key={w.id} value={w.id}>
                {str(w, "name")}
              </option>
            ))}
          </select>
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">标的</span>
          <select
            className="mk-form-select"
            value={assetId}
            onChange={(e) => {
              setAssetId(e.target.value);
              setBuyPrice("");
            }}
          >
            <option value="">请选择</option>
            {assets.map((a) => {
              const name = str(a, "name").trim();
              const sym = str(a, "symbol").trim();
              return (
                <option key={a.id} value={a.id}>
                  {sym && sym.toLowerCase() !== name.toLowerCase() ? `${name} ${sym}` : name}
                </option>
              );
            })}
          </select>
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">说明</span>
          <input
            type="text"
            className="mk-form-input right"
            placeholder="可选"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">时间</span>
          <input
            type="datetime-local"
            className="mk-form-input mt-datetime-input"
            value={atLocal}
            onChange={(e) => {
              setAtLocal(e.target.value);
              setAtTouched(true);
            }}
          />
        </div>
        {settlement.field}
        {showBuyCost && (
          <div className="mk-form-row">
            <span className="mk-form-label">买入均价 ({currency})</span>
            <input
              type="text"
              inputMode="decimal"
              className="mk-form-input right"
              placeholder="可选，留空不计均价"
              value={buyPrice}
              onChange={(e) => setBuyPrice(e.target.value)}
            />
          </div>
        )}
        {showSellCost && (
          <div className="mk-form-row">
            <span className="mk-form-label">按卖出扣减成本</span>
            <InkSwitch
              checked={recordSell}
              onChange={setRecordSell}
              label="按卖出同比例扣减成本"
            />
          </div>
        )}
        {showSellCost && recordSell && (
          <div className="mk-form-row">
            <span className="mk-form-label">净实收（{currency}）</span>
            <input
              type="text"
              inputMode="decimal"
              className="mk-form-input right"
              value={sellAmount}
              placeholder="扣费后，可留空"
              onChange={(e) => setSellAmount(e.target.value)}
            />
          </div>
        )}
      </div>

      {showBuyCost && buyTotalScaled !== null && (
        <div className="mt-cost-note">
          折算本次投入：{formatCostScaled(buyTotalScaled, currency)}
        </div>
      )}
      {showBuyCost && !buyPriceValid && (
        <div className="mt-form-error">买入均价需为非负数字，最多 12 位小数</div>
      )}
      {showSellCost && (
        <div className="mt-cost-note">
          开启后按原均价同比例扣减累计投入；如仅钱包间划转请保持关闭。
        </div>
      )}

      {baseEntity?.data.transferPeerId && (
        <div className="mt-cost-note">
          关联流水仅允许修改备注；如需调整金额或时间，请撤销关联的两笔流水后重录。
        </div>
      )}
      {error && <div className="mt-form-error">{error}</div>}

      {entity && !isServerManaged && (
        <div className="mt-danger-zone">
          {confirmDelete ? (
            <div className="mt-confirm-row">
              <button
                type="button"
                className="mk-pill"
                onClick={() => setConfirmDelete(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="mk-pill danger"
                onClick={() => {
                  perform(remove(entity).then(() => onClose()));
                }}
              >
                {entity.data.transferPeerId ? "确认撤销关联的两笔流水" : "确认删除"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mk-pill danger full"
              onClick={() => setConfirmDelete(true)}
            >
              删除这条记录
            </button>
          )}
        </div>
      )}
    </InkSheet>
  );
}

function PlainEntrySheet({
  walletId,
  wallet,
  currentBalance,
  hasEntries,
  initialMode,
  entity,
  onClose,
}: {
  walletId: string;
  wallet?: Entity;
  currentBalance?: bigint | null;
  hasEntries: boolean;
  initialMode?: "set" | "delta";
  entity?: Entity;
  onClose: () => void;
}) {
  const [baseEntity] = useState<Entity | undefined>(() => entity);
  const [mode, setMode] = useState<"set" | "delta">(() => {
    if (baseEntity) return baseEntity.data.mode === "set" ? "set" : "delta";
    if (initialMode) return initialMode;
    return hasEntries ? "delta" : "set";
  });

  const [negative, setNegative] = useState(
    baseEntity ? baseEntity.data.mode !== "set" && str(baseEntity, "quantity").startsWith("-") : false,
  );
  const [quantity, setQuantity] = useState(() => {
    if (!baseEntity) return "";
    const raw = str(baseEntity, "quantity");
    return baseEntity.data.mode !== "set" && raw.startsWith("-") ? raw.slice(1) : raw;
  });
  const [reason, setReason] = useState(baseEntity ? str(baseEntity, "reason") : "");
  const [exactAtIso] = useState(() =>
    baseEntity ? str(baseEntity, "at") : new Date().toISOString(),
  );
  const [atLocal, setAtLocal] = useState(() => toLocalDateTimeInput(exactAtIso));
  const [atTouched, setAtTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const finalQty = (() => {
    const t = quantity.trim();
    if (!t) return "";
    if (t.startsWith("-") || t.startsWith("+")) return normalizeSignedDecimal(t);
    return mode === "delta" && negative ? "-" + t : t;
  })();

  const atValid = !atTouched || isValidLocalDateTime(atLocal);
  const valid = isValidSignedDecimal(finalQty) && atValid && !saving;

  async function save() {
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const data: Data = baseEntity ? { ...baseEntity.data } : {};
      data.walletId = walletId;
      data.mode = mode;
      data.quantity = finalQty;
      data.at = atTouched ? fromLocalDateTimeInput(atLocal) : exactAtIso;
      if (reason.trim()) {
        data.reason = reason.trim();
      } else {
        delete data.reason;
      }
      delete data.assetId;
      delete data.costKind;
      delete data.costAmount;
      delete data.costQuantity;
      delete data.costSourceId;
      if (baseEntity) {
        await saveEdit("walletEntry", baseEntity.id, baseEntity.data, data);
      } else {
        await put("walletEntry", data);
      }
      onClose();
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  return (
    <InkSheet
      open
      title={entity ? "纠正记录" : `${str(wallet, "name", "钱包")} · 变动`}
      onClose={onClose}
      rightLabel={saving ? "保存中…" : "保存"}
      rightDisabled={!valid}
      onRight={() => void save()}
    >
      <InkSegmented
        onCard
        options={[
          { value: "set" as const, label: "校准余额" },
          { value: "delta" as const, label: "增加 / 减少" },
        ]}
        value={mode}
        onChange={(next) => {
          setMode(next);
          if (next === "set") setNegative(false);
        }}
      />

      <div className="mt-big-amount-box">
        <div className="mt-big-amount-row">
          {mode === "delta" && (
            <button
              type="button"
              className={"mt-sign-btn " + (negative ? "minus" : "plus")}
              aria-label={negative ? "减少（点击切换为增加）" : "增加（点击切换为减少）"}
              onClick={() => setNegative((v) => !v)}
            >
              {negative ? "−" : "+"}
            </button>
          )}
          <input
            type="text"
            inputMode="decimal"
            className="mt-big-amount-input"
            autoFocus={!entity}
            placeholder={mode === "set" ? "现在的余额" : "变动金额"}
            value={quantity}
            onChange={(e) => {
              const v = e.target.value;
              if (mode === "delta" && v.startsWith("-")) {
                setNegative(true);
                setQuantity(v.slice(1));
              } else if (mode === "delta" && v.startsWith("+")) {
                setNegative(false);
                setQuantity(v.slice(1));
              } else {
                setQuantity(v);
              }
            }}
          />
        </div>
        {currentBalance != null && (
          <div className="mt-big-amount-hint">
            当前余额 ¥{showQty(currentBalance)}
          </div>
        )}
      </div>

      <div className="mk-form-group">
        <div className="mk-form-row">
          <span className="mk-form-label">说明</span>
          <input
            type="text"
            className="mk-form-input right"
            placeholder="可选"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="mk-form-row">
          <span className="mk-form-label">时间</span>
          <input
            type="datetime-local"
            className="mk-form-input mt-datetime-input"
            value={atLocal}
            onChange={(e) => {
              setAtLocal(e.target.value);
              setAtTouched(true);
            }}
          />
        </div>
      </div>

      {error && <div className="mt-form-error">{error}</div>}

      {baseEntity && (
        <div className="mt-danger-zone">
          {confirmDelete ? (
            <div className="mt-confirm-row">
              <button
                type="button"
                className="mk-pill"
                onClick={() => setConfirmDelete(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="mk-pill danger"
                onClick={() => {
                  perform(remove(baseEntity).then(() => onClose()));
                }}
              >
                确认删除
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mk-pill danger full"
              onClick={() => setConfirmDelete(true)}
            >
              删除这条记录
            </button>
          )}
        </div>
      )}
    </InkSheet>
  );
}

/* ─────────────────────────── Cost Basis Card & Sheet ─────────────────────────── */

function AssetCostCard({
  asset,
  cost,
  entries,
  quote,
  onCalibrate,
  onOpenGuide,
}: {
  asset: Entity;
  cost: TreasuryCost;
  entries: Entity[];
  quote: Quote | undefined;
  onCalibrate: () => void;
  onOpenGuide: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [showAllYieldDays, setShowAllYieldDays] = useState(false);
  const symbol = str(asset, "symbol") || str(asset, "name");
  const stablecoin = skipsCostTracking(asset);
  const curvePoints = useMemo(() => (stablecoin ? [] : costCurvePoints(cost)), [stablecoin, cost]);
  const validCurveCount = useMemo(
    () => curvePoints.filter((p) => p.y !== null).length,
    [curvePoints],
  );
  const tradeHistory = useMemo(
    () => (stablecoin ? [] : buildCostTradeHistory(asset, entries, cost)),
    [stablecoin, asset, entries, cost],
  );
  const matchingQuote = quote && quote.currency === cost.currency ? quote : undefined;
  const earnSummary = useMemo(
    () => buildEarnYieldSummary(asset, entries, cost, matchingQuote?.price),
    [asset, entries, cost, matchingQuote?.price],
  );

  const waitingFirstBuy =
    isZeroCostBasis(asset, cost) && cost.coveredQuantity === 0n && cost.points.length <= 1;
  const showCoveredPnl =
    cost.status === "unreconciled" && !cost.oversold && cost.coveredQuantity > 0n;
  const displayedPnl = showCoveredPnl ? cost.coveredUnrealizedPnl : cost.unrealizedPnl;
  const displayedReturnPct = showCoveredPnl
    ? cost.coveredUnrealizedReturnPct
    : cost.unrealizedReturnPct;

  const statusLabel =
    cost.status === "reconciled"
      ? "数量相符"
      : cost.status === "unreconciled"
        ? "待核对"
        : "未设置";
  const pnlTone: "normal" | "live" | "danger" =
    displayedPnl === null ? "normal" : displayedPnl >= 0n ? "live" : "danger";
  const retTone: "normal" | "live" | "danger" =
    displayedReturnPct === null ? "normal" : displayedReturnPct >= 0n ? "live" : "danger";
  const visibleHistory = showAll ? tradeHistory : tradeHistory.slice(0, 6);
  const visibleYieldDays = showAllYieldDays ? earnSummary.days : earnSummary.days.slice(0, 5);

  return (
    <>
      {!stablecoin && (
        <>
          <InkSectionLabel
            title={`成本与均价（${cost.currency}）`}
        aside={
          <span className="mt-cost-aside">
            <button
              type="button"
              className="mt-cost-help-btn"
              aria-label="自动化记均价说明"
              onClick={onOpenGuide}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M6.1 6.15a1.95 1.95 0 0 1 3.78.65c0 1.25-1.88 1.55-1.88 2.85"
                  stroke="currentColor"
                  strokeWidth="1.55"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="8" cy="12.35" r="0.95" fill="currentColor" />
              </svg>
            </button>
            <span className={`mt-cost-status ${cost.status}`}>{statusLabel}</span>
          </span>
        }
      />
      <InkCard>
        {!cost.hasCost ? (
          <>
            <div className="mt-cost-note">
              按标的本币（{cost.currency}）记录平均成本。设置起算基线后，仅统计起算点之后的定投买入与余币宝生息，不会混入历史旧账。
            </div>
            <button
              type="button"
              className="mk-pill solid full"
              onClick={onCalibrate}
            >
              设置成本基线
            </button>
          </>
        ) : (
          <>
            {cost.missingSalePrices > 0 && <small>已实现盈亏仅统计有售价的卖出，缺少 {cost.missingSalePrices} 笔售价</small>}
            {cost.realizedPnl !== null && <div>已实现盈亏 {formatCostScaled(cost.realizedPnl, cost.currency)}</div>}
            {cost.status === "unreconciled" && (
              <div className="mt-cost-alert" role="status">
                {!cost.oversold && cost.unreconciledDelta === 0n
                ? "持仓数量相符，交易所仍有未核对的交易或费用。请等下一次完整核对。"
                : cost.oversold ? (
                  "成本待核对：已记录卖出数量超过当前持仓，已暂停展示浮盈亏，请核对买卖记录后校准基线。"
                ) : (
                  <>
                    成本待核对：已记录成本覆盖 {showQty(cost.coveredQuantity)} {symbol}，实际持仓{" "}
                    {showQty(cost.actualQuantity)} {symbol}（差 {formatSignedQty(cost.unreconciledDelta)}{" "}
                    {symbol}）。
                    {showCoveredPnl
                      ? "下方浮盈亏按已覆盖持仓计算；若为漏记现货买卖或跨钱包变动，请补记或校准基线。"
                      : "请核对定投或转入记录后再校准基线，系统不会按零成本摊薄。"}
                  </>
                )}
              </div>
            )}

            <div className="mt-cost-hero">
              <div>
                <div className="mt-hero-eyebrow">当前均价（{cost.currency}）</div>
                <InkFigure
                  value={
                    cost.averageCost === null
                      ? waitingFirstBuy
                        ? "待首笔买入"
                        : "已清仓"
                      : formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })
                  }
                  size="md"
                />
              </div>
              {matchingQuote && (
                <span className="mt-cost-hero-sub">
                  现价 {signOf(matchingQuote.currency)}
                  {showUnitPrice(matchingQuote.price)}
                </span>
              )}
            </div>

            <InkHairline />
            <div className="mt-cost-stats">
              <InkStatRow
                items={[
                  {
                    label: "持仓成本",
                    value: formatCostScaled(cost.totalCost, cost.currency),
                  },
                  {
                    label: showCoveredPnl ? "覆盖浮盈亏" : "浮盈亏",
                    value: formatCostScaled(displayedPnl, cost.currency, { signed: true }),
                    tone: pnlTone,
                  },
                  {
                    label: showCoveredPnl ? "覆盖收益" : "收益率",
                    value: formatReturnPct(displayedReturnPct),
                    tone: retTone,
                  },
                ]}
              />
            </div>

            <InkHairline />
            {validCurveCount >= 2 ? (
              <InkLineChart
                points={curvePoints}
                label={`当前均价曲线（${cost.currency}）`}
                formatValue={(v) =>
                  formatCostNumber(v, cost.currency, { unitPrice: true })
                }
                height={128}
              />
            ) : (
              <div className="mt-cost-note">
                {cost.averageCost !== null
                  ? `已记录当前均价 ${formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}，下一笔买入、定投或生息后自动生成均价曲线。`
                  : waitingFirstBuy
                    ? "已设空仓起算点；首笔定投或买入入账后自动计算均价与曲线。"
                    : "当前已清仓；下次买入或设置基线后重新开始记录均价曲线。"}
              </div>
            )}

            {tradeHistory.length > 0 && (
              <>
                <InkHairline />
                <div className="mt-cost-subhead">定投 / 买卖记录</div>
                <div className="mt-list">
                  {visibleHistory.map((item, idx) => (
                    <React.Fragment key={item.id}>
                      {idx > 0 && <InkHairline />}
                      <div className="mt-cost-history-row">
                        <span className="mk-row-main">
                          <span className="mk-row-title clamp-1">
                            {item.title}
                            {item.badge && (
                              <span className="mt-cost-tag">{item.badge}</span>
                            )}
                          </span>
                          <span className="mk-row-sub">
                            {formatCostDate(item.at, { includeTime: true })} · {item.subtitle}
                          </span>
                        </span>
                        <span className="mk-row-right">
                          <span className="mk-row-val">{item.amountText}</span>
                        </span>
                      </div>
                    </React.Fragment>
                  ))}
                  {tradeHistory.length > 6 && (
                    <>
                      <InkHairline />
                      <button
                        type="button"
                        className="mt-add-row-btn"
                        onClick={() => setShowAll((v) => !v)}
                      >
                        {showAll ? "收起记录" : `查看全部定投 / 买卖记录（共 ${tradeHistory.length} 条）`}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              className="mt-add-row-btn"
              onClick={onCalibrate}
            >
              <Icon name="edit" size={15} />
              <span>{cost.hasBasis ? "校准成本基线" : "设置成本基线"}</span>
            </button>
          </>
        )}
      </InkCard>
        </>
      )}

      {earnSummary.totalCount > 0 && (
        <>
          <InkSectionLabel
            title={`余币宝利息（${symbol}）`}
            aside={`共 ${earnSummary.totalCount} 笔`}
          />
          <InkCard>
            <div className="mt-cost-stats">
              <InkStatRow
                items={[
                  {
                    label: stablecoin ? "累计余币宝生息" : "起算后累计生息",
                    value: `+${formatDecimal(earnSummary.totalQuantity, 12)} ${symbol}`,
                    tone: "live",
                  },
                  {
                    label: "按现价折合",
                    value:
                      earnSummary.presentValueScaled !== null
                        ? formatCostScaled(earnSummary.presentValueScaled, cost.currency)
                        : "—",
                  },
                ]}
              />
            </div>
            <div className="mt-cost-note">
              {stablecoin
                ? `${formatCostDate(earnSummary.sinceAt)} 起按日汇总展示 OKX 余币宝利息收益（稳定币不计持仓均价）。`
                : `${formatCostDate(earnSummary.sinceAt)} 起按 0 成本摊薄上方持仓均价，下方按日汇总展示。`}
            </div>
            <InkHairline />
            <div className="mt-list">
              {visibleYieldDays.map((d, idx) => (
                <React.Fragment key={d.dayKey}>
                  {idx > 0 && <InkHairline />}
                  <div className="mt-cost-history-row">
                    <span className="mk-row-main">
                      <span className="mk-row-title clamp-1">
                        {formatCostDate(d.dateIso)}
                        <span className="mt-cost-tag">{d.count} 笔</span>
                      </span>
                      <span className="mk-row-sub">
                        {stablecoin ? "OKX 余币宝按日汇总" : "余币宝按日汇总 · 0 成本摊薄"}
                      </span>
                    </span>
                    <span className="mk-row-right">
                      <span className="mk-row-val live">+{formatDecimal(d.quantity, 12)}</span>
                    </span>
                  </div>
                </React.Fragment>
              ))}
              {earnSummary.days.length > 5 && (
                <>
                  <InkHairline />
                  <button
                    type="button"
                    className="mt-add-row-btn"
                    onClick={() => setShowAllYieldDays((v) => !v)}
                  >
                    {showAllYieldDays
                      ? "收起按日明细"
                      : `查看全部 ${earnSummary.days.length} 天余币宝收益`}
                  </button>
                </>
              )}
            </div>
          </InkCard>
        </>
      )}
    </>
  );
}

function CostAutomationGuideSheet({ onClose }: { onClose: () => void }) {
  return (
    <InkSheet open title="均价统计与手动记录说明" onClose={onClose} rightLabel="知道了" onRight={onClose}>
      <div className="mt-cost-guide">
        {COST_AUTOMATION_GUIDE.map((section) => (
          <div key={section.title} className="mt-cost-guide-sec">
            <div className="mt-cost-guide-title">{section.title}</div>
            {section.items.map((item) => (
              <p key={item} className="mt-cost-guide-item">
                • {item}
              </p>
            ))}
          </div>
        ))}
      </div>
    </InkSheet>
  );
}

function CostBasisSheet({
  asset,
  actualQuantity,
  onClose,
}: {
  asset: Entity;
  actualQuantity: bigint;
  onClose: () => void;
}) {
  const draft = useCostBasisDraft(asset, actualQuantity);
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <InkSheet
      open
      title={draft.hasExisting ? "校准成本基线" : "设置成本基线"}
      onClose={onClose}
      rightLabel={draft.saving ? "保存中…" : "保存"}
      rightDisabled={!draft.valid}
      onRight={() => void draft.save().then((ok) => { if (ok) onClose(); })}
    >
      <InkSegmented
        onCard
        value={draft.mode}
        onChange={draft.setMode}
        options={[
          { value: "holding", label: "从现有持仓开始" },
          { value: "zero", label: "从空仓开始" },
        ]}
      />

      {draft.mode === "holding" ? (
        <>
          <div className="mt-big-amount-box">
            <div className="mt-big-amount-hint">
              {str(draft.baseAsset, "name")} · 当前平均成本（{draft.currency}）
            </div>
            <div className="mt-big-amount-row">
              <input
                type="text"
                inputMode="decimal"
                className="mt-big-amount-input"
                autoFocus
                placeholder="如 60000"
                value={draft.unitPrice}
                onChange={(e) => draft.setUnitPrice(e.target.value)}
              />
            </div>
            {draft.totalScaled !== null && (
              <div className="mt-big-amount-hint">
                折算总成本 {formatCostScaled(draft.totalScaled, draft.currency)}
              </div>
            )}
          </div>

          <div className="mk-form-group">
            <div className="mk-form-row col">
              <div className="mt-form-row-head">
                <span className="mk-form-label">持仓数量 ({draft.symbol})</span>
                {actualQuantity > 0n && (
                  <button
                    type="button"
                    className="mt-cost-fill-btn"
                    onClick={draft.fillCurrentHolding}
                  >
                    当前持仓
                  </button>
                )}
              </div>
              <input
                type="text"
                inputMode="decimal"
                className="mk-form-input"
                placeholder="当时持有数量"
                value={draft.quantity}
                onChange={(e) => draft.setQuantity(e.target.value)}
              />
            </div>
            <div className="mk-form-row">
              <span className="mk-form-label">基准时间</span>
              <input
                type="datetime-local"
                className="mk-form-input mt-datetime-input"
                value={draft.atLocal}
                onChange={(e) => draft.onChangeAtLocal(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-cost-note">
            请确认数量、均价与时间属于同一次核对，仅统计该时刻之后的买入、定投与零成本收益。
          </div>
        </>
      ) : (
        <>
          <div className="mt-cost-note">
            从 0 {draft.symbol} 开始记录，无需手算均价。包含起算时刻及之后的定投、买入与余币宝收益，之前旧账全部忽略。
          </div>
          <div className="mk-form-group">
            <div className="mk-form-row">
              <span className="mk-form-label">起算时间</span>
              <input
                type="datetime-local"
                className="mk-form-input mt-datetime-input"
                value={draft.atLocal}
                onChange={(e) => draft.onChangeAtLocal(e.target.value)}
              />
            </div>
          </div>
        </>
      )}

      {draft.error && <div className="mt-form-error">{draft.error}</div>}

      {draft.hasExisting && (
        <div className="mt-danger-zone">
          {confirmClear ? (
            <div className="mt-confirm-row">
              <button
                type="button"
                className="mk-pill"
                onClick={() => setConfirmClear(false)}
              >
                保留
              </button>
              <button
                type="button"
                className="mk-pill danger"
                disabled={draft.saving}
                onClick={() => void draft.clear().then((ok) => { if (ok) onClose(); })}
              >
                确认清除基线
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mk-pill danger full"
              onClick={() => setConfirmClear(true)}
            >
              清除成本基线
            </button>
          )}
        </div>
      )}
    </InkSheet>
  );
}
