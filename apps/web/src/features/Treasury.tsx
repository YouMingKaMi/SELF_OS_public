import { TreasuryAssetTools, matchesSymbol } from "./TreasuryAssetTools.tsx";
import { useSettlement } from "./TreasurySettlement.tsx";
import { TreasuryConnections, TreasuryFreshness, FIAT_PRESETS } from "./TreasuryConnections.tsx";
import { translateTreasuryError } from "../data/treasury-connections.ts";
import { useDiscoveryTarget } from "./discovery-target.ts";
import React, { useEffect, useMemo, useState } from "react";
import "./treasury.css";
import { useEntities, put, putKey, remove, saveEdit, enqueueTogether, type AnyEntity as Entity, type Data } from "../data/entities.ts";
import { useQuotes, searchQuotes, fetchQuotes } from "../data/quotes.ts";
import { Heading, Panel, Empty, RecordForm, Stats, Chart, str, perform } from "../ui/shared.tsx";
import { useMobileDetail } from "../ui/mobile-detail.ts";
import { money } from "./finance-model.ts";
import {
  treasury,
  treasuryTrend,
  treasuryCosts,
  isCostOnlyEntry,
  isStablecoinAsset,
  skipsCostTracking,
  parseDecimal,
  formatDecimal,
  holdingValueCents,
  type TreasuryCost,
} from "../../../../modules/treasury/index.ts";
import {
  buildAutoDcaRows,
  buildAutoSyncMatchedSetIds,
  buildEarnYieldSummary,
  COST_AUTOMATION_GUIDE,
  costCurrencyOf,
  costCurvePoints,
  divideCostDecimal,
  formatBasisSummary,
  formatCostDate,
  formatCostScaled,
  formatReturnPct,
  formatQuantity as qty,
  formatSignedQty,
  fromLocalDateTimeValue,
  isMicroSyncFlowEntry,
  isValidLocalDateTime,
  isValidSignedDecimal,
  isValidUnsignedDecimal,
  isZeroCostBasis,
  multiplyCostDecimal,
  normalizeSignedDecimal,
  toLocalDateTimeValue,
  useCostBasisDraft,
} from "./treasury-cost-ui.ts";
import type { AssetKind, Quote, QuoteMatch } from "../../../../packages/contracts/quotes.ts";

type Selection =
  | { kind: "all" }
  | { kind: "group"; key: Group }
  | { kind: "wallet"; id: string }
  | { kind: "asset"; id: string };
type Group = "crypto" | "stock" | "fiat" | "cny" | "external" | "accounts";
const groupNames: Record<Group, string> = {
  crypto: "加密资产",
  stock: "股票",
  fiat: "外币",
  cny: "人民币",
  external: "外部投资",
  accounts: "钱包与账户",
};
const CURRENCY_OPTIONS = [
  ["CNY", "人民币 CNY"],
  ["USD", "美元 USD"],
  ["HKD", "港币 HKD"],
  ["EUR", "欧元 EUR"],
  ["JPY", "日元 JPY"],
  ["GBP", "英镑 GBP"],
] as const;
type TreasuryAssetKind = AssetKind | "fiat";
type AddAssetMatch = Omit<QuoteMatch, "kind"> & { kind: TreasuryAssetKind };

const BUILTIN_CNY_ASSET_KEY = "__builtin_cny__";
const isCnyFiatAsset = (a: Entity) =>
  a.data.kind === "fiat" &&
  (str(a, "quoteId") === "fx:CNY" ||
    str(a, "symbol").trim().toUpperCase() === "CNY" ||
    str(a, "currency").trim().toUpperCase() === "CNY");
/** Exchange, brokerage and multi-currency bank wallets hold assets; 人民币 and 外部投资 wallets hold one balance. */
const isAccount = (w: Entity) =>
  w.data.category === "crypto" || w.data.category === "stock" || w.data.category === "bank";

/** A display currency and how many yuan one unit is worth (null when unknown). */
type Unit = { currency: string; rate: number | null };
const CNY: Unit = { currency: "CNY", rate: 1 };
const signs: Record<string, string> = { CNY: "¥", USD: "$", HKD: "HK$", EUR: "€", JPY: "JP¥", GBP: "£" };
const sign = (currency: string) => signs[currency] ?? currency + " ";
/** Yuan cents shown in `unit`. Overall totals stay in yuan; a single market shows its own currency. */
function show(cents: bigint | null | undefined, unit: Unit = CNY) {
  if (cents === null || cents === undefined) return "估值未知";
  if (unit.currency === "CNY" || !unit.rate) return money(cents);
  const value = Number(cents) / 100 / unit.rate;
  return (
    (value < 0 ? "−" : "") +
    sign(unit.currency) +
    Math.abs(value).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}
const day = (iso: string) => new Date(iso).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
const pct = (n: number | undefined) =>
  n === undefined ? null : <span className={n >= 0 ? "up" : "down"}>{(n >= 0 ? "+" : "") + n.toFixed(2)}%</span>;

export function Treasury() {
  const { entities } = useEntities("wallet", "walletEntry", "asset", "assetPrice");
  const { prices, wallets, entries, assets } = useMemo(() => ({
    prices: entities.filter((e) => e.type === "assetPrice"),
    wallets: entities.filter((e) => e.type === "wallet"),
    entries: entities.filter((e) => e.type === "walletEntry"),
    assets: entities.filter((e) => e.type === "asset")
      .sort((a, b) => Number(a.data.order ?? 0) - Number(b.data.order ?? 0) || str(a, "name").localeCompare(str(b, "name"))),
  }), [entities]);
  const quoteIds = assets.map((a) => str(a, "quoteId")).filter(Boolean);
  const { quotes, statusOf, accept } = useQuotes(quoteIds);
  const recentlyUpdated = quoteIds.filter((id) => ["市场报价", "最近获取"].includes(statusOf(id))).length;
  const quoteOf = (a: Entity): Quote | undefined => quotes[str(a, "quoteId")];
  const livePrices = useMemo(
    () => Object.fromEntries(assets.map((a) => [a.id, quotes[str(a, "quoteId")]?.priceCNY])),
    [assets, quotes],
  );
  const now = new Date().toISOString();
  const report = useMemo(
    () => treasury({ wallets, assets, entries, prices, live: livePrices, now }),
    [wallets, assets, entries, prices, livePrices],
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
  /** An asset's own market currency, when a live quote tells us the rate. */
  const unitOf = (a: Entity): Unit => {
    const q = quoteOf(a);
    return q && Number(q.price) > 0 ? { currency: q.currency, rate: Number(q.priceCNY) / Number(q.price) } : CNY;
  };
  /** A set of assets shares a currency only if every one of them is quoted in it. */
  const unitOfAll = (list: Entity[]): Unit => {
    const units = list.map(unitOf);
    return units.length && units.every((u) => u.currency === units[0].currency && u.rate) ? units[0] : CNY;
  };

  const result = useDiscoveryTarget("treasury");
  const [sel, setSel] = useState<Selection>(() =>
    result?.type === "asset" ? { kind: "asset", id: result.id } :
    result?.type === "wallet" ? { kind: "wallet", id: result.id } :
    result?.type === "walletEntry" ? { kind: "wallet", id: str(result, "walletId") } : { kind: "all" });
  const [days, setDays] = useState("90");
  const [chartUnit, setChartUnit] = useState<"fiat" | "qty">("fiat");
  const [showMicroFlow, setShowMicroFlow] = useState(false);
  const [modal, setModal] = useState<
    | { kind: "wallet"; entity?: Entity; category: string }
    | { kind: "asset"; entity?: Entity }
    | { kind: "costBasis"; assetId: string }
    | { kind: "costGuide" }
    | { kind: "search" }
    | { kind: "entry"; walletId: string; assetId?: string; entity?: Entity }
    | null
  >(null);
  const close = () => setModal(null);
  // One click: fetch fresh quotes and keep one price observation per quoted asset, so history follows the market.
  const [refreshing, setRefreshing] = useState("");
  async function recordPrices() {
    setRefreshing("正在刷新…");
    try {
      const result = await fetchQuotes(quoteIds);
      accept(result);
      const quoted = assets.filter((a) => result.quotes[str(a, "quoteId")]);
      await Promise.all(quoted.map((a) => {
        const { at, priceCNY: price } = result.quotes[str(a, "quoteId")];
        return putKey("assetPrice", a.id + ":" + at, { assetId: a.id, at, price });
      }));
      setRefreshing(quoted.length ? `已记录 ${quoted.length} 个标的的价格` : "本次没有返回报价");
    } catch {
      setRefreshing("行情暂时取不到");
    }
    setTimeout(() => setRefreshing(""), 2500);
  }

  const plain = wallets.filter((w) => !isAccount(w));
  const accounts = wallets.filter(isAccount);
  const assetsOf = (kind: TreasuryAssetKind) =>
    kind === "fiat"
      ? assets.filter((a) => a.data.kind === "fiat" && !isCnyFiatAsset(a))
      : assets.filter((a) => a.data.kind === kind);
  const sum = (values: (bigint | null | undefined)[]) => values.reduce<bigint>((n, v) => n + (v ?? 0n), 0n);
  const cnyFiatAssets = assets.filter(isCnyFiatAsset);
  const cnyFiatAssetIds = new Set(cnyFiatAssets.map((a) => a.id));
  const cnyBankHoldings = accounts.flatMap((w) => {
    const cents = sum(
      cnyFiatAssets.map((a) => {
        const q = report.assets[a.id]?.byWallet[w.id] ?? 0n;
        return q !== 0n ? holdingValueCents(q, report.assets[a.id]?.price) : null;
      }),
    );
    const hasCny = cnyFiatAssets.some((a) => (report.assets[a.id]?.byWallet[w.id] ?? 0n) !== 0n);
    return hasCny ? [{ wallet: w, value: cents }] : [];
  });
  const heldIn = (walletId: string) => assets.filter((a) => (report.assets[a.id]?.byWallet[walletId] ?? 0n) !== 0n);
  const walletsHolding = (assetId: string) => Object.values(report.assets[assetId]?.byWallet ?? {}).filter((q) => q !== 0n).length;
  const lastEntry = (walletId: string) =>
    entries
      .filter((e) => e.data.walletId === walletId && !isCostOnlyEntry(e) && !e.data.costSourceId)
      .reduce((at, e) => (str(e, "at") > at ? str(e, "at") : at), "");
  const knownAccounts = sum(assets.map(a=>report.assets[a.id]?.value));
  const missing = (items: Entity[]) => items.filter(a=>report.assets[a.id]?.value === null && report.assets[a.id]?.quantity !== 0n).length;
  const groupMissing = (key:Group)=>key==="accounts"?missing(assets):key==="crypto"||key==="fiat"||key==="stock"?missing(assetsOf(key)):0;
  const groupValue: Record<Group, bigint> = {
    crypto: sum(assetsOf("crypto").map((a) => report.assets[a.id]?.value)),
    stock: sum(assetsOf("stock").map((a) => report.assets[a.id]?.value)),
    fiat: sum(assetsOf("fiat").map((a) => report.assets[a.id]?.value)),
    cny: sum([
      ...plain.filter((w) => w.data.category === "cny").map((w) => report.wallets[w.id]?.value),
      ...cnyFiatAssets.map((a) => report.assets[a.id]?.value),
    ]),
    external: sum(plain.filter((w) => w.data.category === "external").map((w) => report.wallets[w.id]?.value)),
    accounts: knownAccounts,
  };
  const share = (part: bigint) => (report.total > 0n ? Number((part * 1000n) / report.total) / 10 : 0);

  // The selection decides what the hero, chart and flow describe, and in which currency.
  const scope = useMemo(() => {
    if (sel.kind === "asset") {
      const a = assets.find((x) => x.id === sel.id);
      return { name: a ? str(a, "name") : "标的", unit: a ? unitOf(a) : CNY, filter: (e: Entity) => e.data.assetId === sel.id, wallets, assets: a ? [a] : [] };
    }
    if (sel.kind === "wallet") {
      const w = wallets.find((x) => x.id === sel.id);
      return {
        name: w ? str(w, "name") : "钱包",
        unit: w && isAccount(w) ? unitOfAll(heldIn(w.id)) : CNY,
        filter: (e: Entity) => e.data.walletId === sel.id,
        wallets: w ? [w] : [],
        assets,
      };
    }
    if (sel.kind === "group") {
      const name = groupNames[sel.key];
      if (sel.key === "crypto" || sel.key === "stock" || sel.key === "fiat") {
        const list = assetsOf(sel.key);
        return { name, unit: unitOfAll(list), filter: (e: Entity) => list.some((a) => a.id === e.data.assetId), wallets, assets: list };
      }
      if (sel.key === "cny") {
        const cnyPlain = plain.filter((w) => w.data.category === "cny");
        const cnyPlainIds = new Set(cnyPlain.map((w) => w.id));
        return {
          name,
          unit: CNY,
          filter: (e: Entity) =>
            (e.data.assetId ? cnyFiatAssetIds.has(str(e, "assetId")) : cnyPlainIds.has(str(e, "walletId"))),
          wallets: cnyFiatAssets.length ? [...cnyPlain, ...accounts] : cnyPlain,
          assets: cnyFiatAssets,
        };
      }
      const list = sel.key === "accounts" ? accounts : plain.filter((w) => w.data.category === sel.key);
      return { name, unit: CNY, filter: (e: Entity) => list.some((w) => w.id === e.data.walletId), wallets: list, assets };
    }
    return { name: "全部资产", unit: CNY, filter: () => true, wallets, assets };
  }, [sel, wallets, assets, quotes, report]);
  const scoped = useMemo(() => {
    if (sel.kind === "all") return report;
    if (sel.kind === "wallet") {
      return treasury({ wallets, assets, entries, prices, live: livePrices, now, walletId: sel.id });
    }
    return treasury({ wallets: scope.wallets, assets: scope.assets, entries: entries.filter(scope.filter), prices, live: livePrices, now });
  }, [sel, report, scope, wallets, assets, entries, prices, livePrices, now]);
  const from = useMemo(() => days === "all" ? "" : new Date(Date.now() - Number(days) * 86400000).toISOString(), [days, scoped.points]);
  const toUnit = (cents: bigint) => Number(cents) / 100;
  const points = useMemo(() => treasuryTrend(scoped.points, from).map((p) => ({
    x: p.at, y: p.value === null ? null : toUnit(p.value),
  })), [scoped.points, from, scope.unit.rate]);
  const firstPoint = points[0]?.y, lastPoint = points.at(-1)?.y;
  const change = points.length > 1 && firstPoint != null && lastPoint != null ? lastPoint - firstPoint : null;

  const selectedAsset = sel.kind === "asset" ? assets.find((a) => a.id === sel.id) : undefined;
  const selectedWallet = sel.kind === "wallet" ? wallets.find((w) => w.id === sel.id) : undefined;
  const qtyPoints = useMemo(() => {
    if (!selectedAsset) return [];
    const liveWallets = new Set(wallets.filter((w) => !w.deleted).map((w) => w.id));
    const ordered = entries
      .filter((e) => !e.deleted && !isCostOnlyEntry(e) && e.data.assetId === selectedAsset.id && liveWallets.has(str(e, "walletId")))
      .map((e) => ({ e, t: Date.parse(str(e, "at")) }))
      .filter(({ t }) => Number.isFinite(t))
      .sort((a, b) => a.t - b.t || a.e.id.localeCompare(b.e.id));
    const byWallet = new Map<string, bigint>();
    let total = 0n;
    const raw: { at: string; value: bigint }[] = [];
    for (const { e } of ordered) {
      const q = parseDecimal(str(e, "quantity"));
      if (q === null) continue;
      const wid = str(e, "walletId");
      const prev = byWallet.get(wid) ?? 0n;
      const after = e.data.mode === "set" ? q : prev + q;
      byWallet.set(wid, after);
      total += after - prev;
      raw.push({ at: str(e, "at"), value: total });
    }
    const last = raw.at(-1);
    if (last && Date.parse(now) >= Date.parse(last.at)) {
      raw.push({ at: now, value: total });
    }
    return treasuryTrend(raw, from).map((p) => ({
      x: p.at,
      y: p.value === null ? null : Number(formatDecimal(p.value, 12)),
    }));
  }, [selectedAsset, wallets, entries, from, now]);
  const showQtyChart = Boolean(selectedAsset && chartUnit === "qty");
  const qtyFirst = qtyPoints[0]?.y, qtyLast = qtyPoints.at(-1)?.y;
  const qtyChange = qtyPoints.length > 1 && qtyFirst != null && qtyLast != null ? qtyLast - qtyFirst : null;
  const selectedSymbol = selectedAsset ? (str(selectedAsset, "symbol") || str(selectedAsset, "name")) : "";
  const flowAll = entries
    .filter((e) => !isCostOnlyEntry(e) && !e.data.costSourceId && scope.filter(e))
    .sort((a, b) => str(b, "at").localeCompare(str(a, "at")));
  const { visibleFlow, hiddenMicroCount } = useMemo(() => {
    const nonMicro: Entity[] = [];
    let hidden = 0;
    for (const e of flowAll) {
      const aid = str(e, "assetId");
      const fallbackPrice = aid ? report.assets[aid]?.price ?? null : null;
      if (isMicroSyncFlowEntry(e, report.entryChanges[e.id], fallbackPrice)) {
        hidden += 1;
        if (showMicroFlow) nonMicro.push(e);
      } else {
        nonMicro.push(e);
      }
    }
    return { visibleFlow: nonMicro, hiddenMicroCount: hidden };
  }, [flowAll, report.assets, report.entryChanges, showMicroFlow]);
  const walletName = (id: unknown) => str(wallets.find((w) => w.id === id), "name", "已删除钱包");
  const assetOf = (id: unknown) => assets.find((a) => a.id === id);

  const mobileDetail = useMobileDetail(scope.name);
  const selectScope = (next: Selection) => {
    setSel(next);
    setShowMicroFlow(false);
    mobileDetail.openDetail();
  };

  const row = (key: string, active: boolean, onClick: () => void, title: React.ReactNode, meta: React.ReactNode, value: string) => (
    <button key={key} className={"asset-wallet" + (active ? " selected" : "")} onClick={onClick}>
      <span className="row-main">
        <span>{title}</span>
        <small>{meta}</small>
      </span>
      <span className="mono">{value}</span>
    </button>
  );
  const groupHeader = (key: Group, count: string, unit: Unit = CNY) => (
    <button
      className={"asset-category" + (sel.kind === "group" && sel.key === key ? " selected" : "")}
      onClick={() => selectScope({ kind: "group", key })}
    >
      <span className="row-main">
        <strong>{groupNames[key]}</strong>
        <small>
          {count}
          {groupMissing(key) ? ` · ${groupMissing(key)} 项缺价` : key === "accounts" ? "" : ` · 占 ${share(groupValue[key]).toFixed(1)}%`}
        </small>
      </span>
      <strong className="mono">{groupMissing(key) ? (groupValue[key] === 0n ? "估值未知" : "已估 " + show(groupValue[key],unit)) : show(groupValue[key], unit)}</strong>
      {key !== "accounts" && !groupMissing(key) && <i className="share" style={{ "--value": share(groupValue[key]) / 100 } as React.CSSProperties} />}
    </button>
  );

  return (
    <>
      {mobileDetail.showList && (
      <Heading
        eyebrow="TREASURY · YOUR RESOURCES"
        title="国库"
        description="加密与股票以标的为主体，跨钱包累加；人民币按钱包。总额折合人民币，单一市场按其本币显示。"
      >
        <button
          type="button"
          className="cost-help-btn heading-help-btn"
          aria-label="自动化记均价说明"
          title="均价统计与手动记录说明"
          onClick={() => setModal({ kind: "costGuide" })}
        >
          <CostHelpIcon size={14} />
        </button>
        <button onClick={() => setModal({ kind: "wallet", category: "cny" })}>＋ 人民币钱包</button>
        <button onClick={() => setModal({ kind: "wallet", category: "bank" })}>
          ＋ 银行卡 / 交易所 / 券商
        </button>
        <button className="primary" onClick={() => setModal({ kind: "search" })}>
          ＋ 添加标的
        </button>
      </Heading>
      )}
      <TreasuryFreshness wallets={wallets} />
      {mobileDetail.showList && (
        <TreasuryConnections
          wallets={wallets}
          entries={entries}
          assets={assets}
          onCreateManualWallet={() => setModal({ kind: "wallet", category: "bank" })}
          onOpenWallet={(id) => selectScope({ kind: "wallet", id })}
          onLocateAsset={(id) => selectScope({ kind: "asset", id })}
        />
      )}
      <div className="columns treasury">
        {mobileDetail.showList && (
        <Panel className="flush asset-tree" title="资产结构">
          <button className={"asset-root" + (sel.kind === "all" ? " selected" : "")} onClick={() => selectScope({ kind: "all" })}>
            <span>全部资产 · 折合人民币</span>
            <strong>{report.unknown && !report.known ? "估值未知" : (report.unknown ? "已估 " : "") + money(report.total)}</strong>
          </button>
          {(["crypto", "stock", "fiat"] as const).map((kind) => {
            const list = assetsOf(kind);
            if (kind === "fiat" && !list.length) return null;
            return (
              <section key={kind} className="asset-group">
                {groupHeader(kind, `${list.length} 个${kind === "fiat" ? "币种" : "标的"}`, unitOfAll(list))}
                {list.map((a) => {
                  const t = report.assets[a.id];
                  const n = walletsHolding(a.id);
                  const cost = costs[a.id];
                  return row(
                    a.id,
                    sel.kind === "asset" && sel.id === a.id,
                    () => selectScope({ kind: "asset", id: a.id }),
                    str(a, "name"),
                    <>
                      {qty(t?.quantity)} {str(a, "symbol")}
                      {n > 0 ? ` · ${n} 个钱包` : " · 未持有"}
                      {quoteOf(a) && quoteOf(a)!.changePercent !== undefined && <> · {pct(quoteOf(a)!.changePercent)}</>}
                      {!skipsCostTracking(a) && cost?.status === "unreconciled" && <> · <span className="cost-warn">待核对</span></>}
                    </>,
                    show(t?.value, unitOf(a)),
                  );
                })}
                {!list.length && (
                  <button className="asset-wallet empty" onClick={() => setModal({ kind: "search" })}>
                    <span className="row-main">
                      <small>＋ 添加{kind === "crypto" ? "加密货币" : "股票"}</small>
                    </span>
                  </button>
                )}
              </section>
            );
          })}
          {(["cny", "external"] as const).map((category) => {
            const list = plain.filter((w) => w.data.category === category);
            const bankRows = category === "cny" ? cnyBankHoldings : [];
            if (!list.length && !bankRows.length) return null;
            return (
              <section key={category} className="asset-group">
                {groupHeader(category, `${list.length + bankRows.length} 个钱包`)}
                {list.map((w) => {
                  const last = lastEntry(w.id);
                  return row(
                    w.id,
                    sel.kind === "wallet" && sel.id === w.id,
                    () => selectScope({ kind: "wallet", id: w.id }),
                    str(w, "name"),
                    last ? `${day(last)} 更新` : "还没有记录",
                    show(report.wallets[w.id]?.value),
                  );
                })}
                {bankRows.map(({ wallet: w, value }) => {
                  const last = lastEntry(w.id);
                  return row(
                    `${w.id}:cny`,
                    sel.kind === "wallet" && sel.id === w.id,
                    () => selectScope({ kind: "wallet", id: w.id }),
                    str(w, "name"),
                    last ? `人民币余额 · ${day(last)} 更新` : "人民币余额",
                    show(value),
                  );
                })}
              </section>
            );
          })}
          <section className="asset-group">
            {groupHeader("accounts", `${accounts.length} 个 · 已计入上方标的`)}
            {accounts.map((w) => {
              const held = heldIn(w.id);
              return row(
                w.id,
                sel.kind === "wallet" && sel.id === w.id,
                () => selectScope({ kind: "wallet", id: w.id }),
                str(w, "name"),
                held.length ? held.map((a) => str(a, "symbol") || str(a, "name")).join(" · ") : "暂无持仓",
                show(report.wallets[w.id]?.value, unitOfAll(held)),
              );
            })}
          </section>
        </Panel>
        )}
        {mobileDetail.showDetail && (
        <div className="stack">
          <section className="treasury-hero">
            <div>
              <small>
                {scope.name} · {scope.unit.currency === "CNY" ? "折合人民币" : `以${scope.unit.currency}计价`} ·{" "}
                {quoteIds.length
                  ? `${recentlyUpdated}/${quoteIds.length} 个标的近期更新`
                  : "账本估值"}
                <button
                  className="ghost hero-refresh"
                  title="刷新行情，并把当前价格记入历史"
                  disabled={refreshing === "正在刷新…" || !assets.length}
                  onClick={() => void recordPrices()}
                >
                  ↻ {refreshing || "刷新行情"}
                </button>
              </small>
              <strong>{scoped.unknown && !scoped.known ? "估值未知" : (scoped.unknown ? "已估 " : "") + show(scoped.total, scope.unit)}</strong>
              {scoped.known > 0 && scope.unit.currency !== "CNY" && <span className="pill">≈ {money(scoped.total)}</span>}
              {scoped.unknown > 0 && <span className="pill">{scoped.unknown} 项估值未知</span>}
            </div>
            <div className="hero-side">
              <span>{days === "all" ? "全部时间" : "近 " + days + " 天"}{showQtyChart ? "数量变化" : "变化"}</span>
              {showQtyChart ? (
                <>
                  <strong className={qtyChange === null ? "" : qtyChange >= 0 ? "up" : "down"}>
                    {qtyChange === null
                      ? "—"
                      : `${qtyChange >= 0 ? "+" : "−"}${Math.abs(qtyChange).toLocaleString("zh-CN", { maximumFractionDigits: 8 })} ${selectedSymbol}`}
                  </strong>
                  <small>纯持仓数量变化（不含价格与汇率波动）</small>
                </>
              ) : (
                <>
                  <strong className={change === null ? "" : change >= 0 ? "up" : "down"}>
                    {change === null
                      ? "—"
                      : (change >= 0 ? "+" : "−") +
                        "¥" +
                        Math.abs(change).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                  <small>含数量、价格与汇率变化，不等同投资收益</small>
                </>
              )}
            </div>
          </section>
          <Panel
            title={showQtyChart ? `${scope.name} · 数量历史` : "资产变化 · 人民币"}
            aside={
              <span className="row-tools">
                {selectedAsset && (
                  <div className="segmented">
                    <button
                      type="button"
                      className={chartUnit === "fiat" ? "active" : ""}
                      onClick={() => setChartUnit("fiat")}
                    >
                      法币
                    </button>
                    <button
                      type="button"
                      className={chartUnit === "qty" ? "active" : ""}
                      onClick={() => setChartUnit("qty")}
                    >
                      {selectedAsset.data.kind === "stock" ? "股数" : "币本位"}
                    </button>
                  </div>
                )}
                <div className="segmented">
                  {[
                    ["30", "30 天"],
                    ["90", "90 天"],
                    ["365", "一年"],
                    ["all", "全部"],
                  ].map(([key, label]) => (
                    <button key={key} className={days === key ? "active" : ""} onClick={() => setDays(key)}>
                      {label}
                    </button>
                  ))}
                </div>
              </span>
            }
          >
            {showQtyChart ? (
              <Chart label={`${scope.name} 持仓数量`} unit={` ${selectedSymbol}`} points={qtyPoints} />
            ) : (
              <Chart label={scope.name + "变化"} unit=" CNY" points={points} />
            )}
          </Panel>

          {selectedAsset && (
            <>
              <AssetDetail
                asset={selectedAsset}
                total={report.assets[selectedAsset.id]}
                quote={quoteOf(selectedAsset)}
                quoteStatus={str(selectedAsset, "quoteId") ? statusOf(str(selectedAsset, "quoteId")) : undefined}
                unit={unitOf(selectedAsset)}
                accounts={accounts}
                walletName={walletName}
                onRecord={(walletId) => setModal({ kind: "entry", walletId, assetId: selectedAsset.id })}
                onEdit={() => setModal({ kind: "asset", entity: selectedAsset })}
                onNewAccount={() => setModal({ kind: "wallet", category: "crypto" })}
              />
              {!skipsCostTracking(selectedAsset) && costs[selectedAsset.id] && (
                <AssetCostPanel
                  asset={selectedAsset}
                  cost={costs[selectedAsset.id]}
                  quote={quoteOf(selectedAsset)}
                  onCalibrate={() => setModal({ kind: "costBasis", assetId: selectedAsset.id })}
                  onOpenGuide={() => setModal({ kind: "costGuide" })}
                />
              )}
            </>
          )}
          {selectedWallet && isAccount(selectedWallet) && (
            <Panel
              title={str(selectedWallet, "name") + " · 持仓"}
              aside={
                <span className="row-tools">
                  <button onClick={() => setModal({ kind: "wallet", entity: selectedWallet, category: "crypto" })}>编辑</button>
                  <button className="primary" onClick={() => setModal({ kind: "entry", walletId: selectedWallet.id })}>
                    ＋ 设定持仓
                  </button>
                </span>
              }
            >
              <div className="dense-list holdings">
                {heldIn(selectedWallet.id).map((a) => {
                  const q = report.assets[a.id].byWallet[selectedWallet.id];
                  const price = report.assets[a.id].price;
                  const value = holdingValueCents(q, price);
                  return (
                    <div key={a.id}>
                      <span className="row-main">
                        <strong>{str(a, "name")}</strong>
                        <small>
                          {qty(q)} {str(a, "symbol")}
                          {quoteOf(a) && <> · {pct(quoteOf(a)!.changePercent)}</>}
                        </small>
                      </span>
                      <strong className="mono">{show(value, unitOf(a))}</strong>
                      <span className="row-tools">
                        <button onClick={() => setModal({ kind: "entry", walletId: selectedWallet.id, assetId: a.id })}>调整</button>
                      </span>
                    </div>
                  );
                })}
                {!heldIn(selectedWallet.id).length && <Empty text="这个账户还没有持仓。点右上角设定某个标的的数量。" />}
              </div>
            </Panel>
          )}

          {selectedAsset && selectedAsset.data.kind !== "fiat" && costs[selectedAsset.id] ? (
            <AssetFlowAndEarnPanel
              key={selectedAsset.id}
              asset={selectedAsset}
              cost={costs[selectedAsset.id]}
              entries={entries}
              flowAll={flowAll}
              entryChanges={report.entryChanges}
              assetPriceCny={report.assets[selectedAsset.id]?.price ?? null}
              quote={quoteOf(selectedAsset)}
              walletName={walletName}
              onEditEntry={(e) =>
                setModal({
                  kind: "entry",
                  walletId: str(e, "walletId"),
                  assetId: e.data.assetId ? str(e, "assetId") : undefined,
                  entity: e,
                })
              }
            />
          ) : (
            <Panel
              className="grow"
              title={scope.name + " · 流水"}
              aside={
                selectedWallet && !isAccount(selectedWallet) ? (
                  <span className="row-tools">
                    <button onClick={() => setModal({ kind: "wallet", entity: selectedWallet, category: "cny" })}>编辑</button>
                    <button className="primary" onClick={() => setModal({ kind: "entry", walletId: selectedWallet.id })}>
                      ＋ 记录余额变化
                    </button>
                  </span>
                ) : (
                  <small>点「纠正」可修改或删除</small>
                )
              }
            >
              <div className="dense-list flow">
                {visibleFlow.slice(0, 200).map((e) => {
                  const a = assetOf(e.data.assetId);
                  const unitName = a ? str(a, "symbol") || str(a, "name") : "元";
                  const amount = str(e, "quantity");
                  const set = e.data.mode === "set";
                  const change = report.entryChanges[e.id];
                  const hasSetDelta = set && change !== undefined && change.delta !== null;
                  const setDelta = hasSetDelta ? change.delta! : null;
                  const deltaAbs = setDelta !== null ? formatDecimal(setDelta < 0n ? -setDelta : setDelta, 12) : "";
                  const afterText = change ? formatDecimal(change.after, 12) : amount;
                  const reason = str(e, "reason");
                  const costNote = (() => {
                    if (!a || skipsCostTracking(a) || e.data.mode !== "delta") return "";
                    const currency = costCurrencyOf(a);
                    if (e.data.costKind === "buy") {
                      const amt = parseDecimal(str(e, "costAmount"));
                      return amt !== null ? ` · 买入成本 ${formatCostScaled(amt, currency)}` : "";
                    }
                    if (e.data.costKind === "yield") return " · 零成本收益";
                    if (e.data.costKind === "sell") {
                      const proceeds = parseDecimal(str(e, "costAmount"));
                      return proceeds === null ? " · 未记卖出实收" : " · 卖出实收 " + formatCostScaled(proceeds, currency);
                    }
                    return "";
                  })();
                  const desc = set
                    ? hasSetDelta
                      ? setDelta! > 0n
                        ? `增加 ${deltaAbs} ${unitName}（余额 ${afterText} ${unitName}）`
                        : setDelta! < 0n
                          ? `减少 ${deltaAbs} ${unitName}（余额 ${afterText} ${unitName}）`
                          : `余额未变（${afterText} ${unitName}）`
                      : `初始设为 ${amount} ${unitName}`
                    : `${amount.startsWith("-") ? "减少" : "增加"} ${amount.replace("-", "")} ${unitName}`;
                  const qtyClass = set
                    ? hasSetDelta
                      ? setDelta! > 0n
                        ? " up"
                        : setDelta! < 0n
                          ? " down"
                          : ""
                      : ""
                    : amount.startsWith("-")
                      ? " down"
                      : " up";
                  const qtyText = set
                    ? hasSetDelta
                      ? setDelta! > 0n
                        ? "+" + deltaAbs
                        : setDelta! < 0n
                          ? "-" + deltaAbs
                          : "0"
                      : "= " + amount
                    : (amount.startsWith("-") ? "" : "+") + amount;
                  return (
                    <div key={e.id}>
                      <span className="mono when">
                        {formatCostDate(str(e, "at"), { includeTime: true })}
                      </span>
                      <span className="row-main">
                        <strong>{a ? `${str(a, "name")} · ${walletName(e.data.walletId)}` : walletName(e.data.walletId)}</strong>
                        <small>
                          {desc}
                          {costNote}
                          {reason ? " · " + reason : ""}
                        </small>
                      </span>
                      <strong className={"mono qty" + qtyClass}>
                        {qtyText}
                      </strong>
                      <span className="row-tools">
                        <button
                          onClick={() =>
                            setModal({ kind: "entry", walletId: str(e, "walletId"), assetId: e.data.assetId ? str(e, "assetId") : undefined, entity: e })
                          }
                        >
                          纠正
                        </button>
                      </span>
                    </div>
                  );
                })}
                {!visibleFlow.length && <Empty text="还没有记录变化" />}
              </div>
              {hiddenMicroCount > 0 && (
                <button
                  type="button"
                  className="ghost flow-micro-toggle"
                  onClick={() => setShowMicroFlow((v) => !v)}
                >
                  {showMicroFlow
                    ? "隐藏微额利息同步（< ¥1）"
                    : `已隐藏 ${hiddenMicroCount} 条微额利息同步（< ¥1）· 点击查看`}
                </button>
              )}
            </Panel>
          )}
        </div>
        )}
      </div>

      {modal && (
        <div className="modal-backdrop">
          <div className="modal">
            <header>
              <h2>
                {modal.kind === "wallet"
                  ? modal.category === "cny" ? "人民币 / 外部投资钱包" : "交易所 / 钱包 / 券商"
                  : modal.kind === "asset"
                    ? "标的"
                    : modal.kind === "costBasis"
                      ? "设置 / 校准成本基线"
                      : modal.kind === "costGuide"
                        ? "均价统计与手动记录说明"
                        : modal.kind === "search"
                          ? "添加标的"
                          : modal.assetId ? "设定持仓" : "记录变化"}
              </h2>
              <button onClick={close}>×</button>
            </header>
            {modal.kind === "wallet" &&
              (modal.category === "cny" ? (
                <RecordForm
                  type="wallet"
                  entity={modal.entity}
                  defaults={{ name: "", category: "cny", currency: "CNY", asset: "人民币", unitPrice: "1", exchangeRate: "1" }}
                  fields={[
                    { key: "name", label: "钱包名称", required: true },
                    { key: "category", label: "类别", type: "select", options: [["cny", "人民币"], ["external", "外部投资"]] },
                  ]}
                  onSaved={(id) => {
                    setSel({ kind: "wallet", id });
                    close();
                  }}
                  onCancel={close}
                />
              ) : (
                <RecordForm
                  type="wallet"
                  entity={modal.entity}
                  defaults={{ name: "", category: modal.category === "bank" ? "bank" : "crypto", currency: "CNY" }}
                  fields={[
                    { key: "name", label: "名称（如 招商银行、中银香港、欧易、富途）", required: true },
                    {
                      key: "category",
                      label: "账户类型",
                      type: "select",
                      options: [
                        ["bank", "银行卡 / 多币种账户"],
                        ["crypto", "加密交易所 / 钱包"],
                        ["stock", "证券 / 券商账户"],
                      ],
                    },
                  ]}
                  onSaved={(id) => {
                    setSel({ kind: "wallet", id });
                    close();
                  }}
                  onCancel={close}
                />
              ))}
            {modal.kind === "asset" && modal.entity && (
              <AssetEditForm
                entity={modal.entity}
                locked={Boolean(modal.entity.data.quoteId || modal.entity.data.costBasisAt ||
                  [...entries, ...prices].some(e => e.data.assetId === modal.entity?.id))}
                allowCurrencyEdit
                onLocateAsset={(id) => selectScope({ kind: "asset", id })}
                onSaved={close}
                onCancel={close}
              />
            )}
            {modal.kind === "search" && (
              <AssetSearch
                assets={assets}
                existing={assets.map((a) => str(a, "quoteId"))}
                allowFiatAndCurrency
                onAdd={async (match) => {
                  const id = await put("asset", {
                    name: match.kind === "crypto" && match.symbol.trim() ? match.symbol.trim().toUpperCase() : match.name,
                    symbol: match.symbol,
                    kind: match.kind,
                    quoteId: match.quoteId,
                    currency: match.currency,
                    order: assets.length,
                  });
                  setSel({ kind: "asset", id });
                  close();
                }}
                onManual={async (name, kind, currency, symbol) => {
                  const id = await put("asset", {
                    name,
                    kind,
                    ...(currency ? { currency } : {}),
                    ...(symbol ? { symbol } : {}),
                    order: assets.length,
                  });
                  setSel({ kind: "asset", id });
                  close();
                }}
              />
            )}
            {modal.kind === "costBasis" && (() => {
              const target = assets.find((a) => a.id === modal.assetId);
              return target && !skipsCostTracking(target) ? (
                <CostBasisModal
                  asset={target}
                  actualQuantity={report.assets[target.id]?.quantity ?? 0n}
                  onSaved={close}
                  onCancel={close}
                />
              ) : null;
            })()}
            {modal.kind === "costGuide" && (
              <CostAutomationGuideModal onClose={close} />
            )}
            {modal.kind === "entry" && (
              <TreasuryEntryForm
                wallets={wallets}
                accounts={accounts}
                assets={assets}
                entries={entries}
                report={report}
                initialWalletId={modal.walletId}
                initialAssetId={modal.assetId}
                entity={modal.entity}
                showCostFields
                onSaved={close}
                onCancel={close}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}

function AssetDetail({
  asset,
  total,
  quote,
  quoteStatus,
  unit,
  accounts,
  walletName,
  onRecord,
  onEdit,
  onNewAccount,
}: {
  asset: Entity;
  total: ReturnType<typeof treasury>["assets"][string] | undefined;
  quote: Quote | undefined;
  quoteStatus?: string;
  unit: Unit;
  accounts: Entity[];
  walletName: (id: unknown) => string;
  onRecord: (walletId: string) => void;
  onEdit: () => void;
  onNewAccount: () => void;
}) {
  const symbol = str(asset, "symbol");
  const byWallet = Object.entries(total?.byWallet ?? {}).filter(([, q]) => q !== 0n).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const priceCents = total?.price != null ? (total.price * 100n) / 10n ** 12n : null;
  const assetTitle = (() => {
    const name = str(asset, "name").trim();
    const sym = symbol.trim();
    return sym && sym.toLowerCase() !== name.toLowerCase() ? `${name} ${sym}` : name;
  })();
  return (
    <Panel
      title={`${assetTitle} · 来自哪些钱包`}
      aside={
        <span className="row-tools">
          <button onClick={onEdit}>编辑</button>
          <button
            onClick={() => {
              const preferred = byWallet[0]?.[0] ?? accounts[0]?.id;
              if (preferred) onRecord(preferred);
              else onNewAccount();
            }}
          >
            ＋ 记一笔
          </button>
        </span>
      }
    >
      <Stats
        items={[
          [symbol ? `总数量（${symbol}）` : "总数量", qty(total?.quantity)],
          [
            quote?.changePercent !== undefined ? (
              <>
                {quoteStatus ?? "价格"} · {pct(quote.changePercent)}
              </>
            ) : !quote && priceCents !== null ? (
              `${quoteStatus ?? "价格"}（最近记录）`
            ) : (
              quoteStatus ?? "价格"
            ),
            quote
              ? sign(quote.currency) +
                Number(quote.price).toLocaleString("zh-CN", { maximumFractionDigits: Number(quote.price) < 1 ? 6 : 2 })
              : priceCents !== null
                ? show(priceCents)
                : "未知",
          ],
          ["市值", show(total?.value, unit)],
          ["折合人民币", show(total?.value)],
        ]}
      />
      <div className="dense-list holdings">
        {byWallet.map(([walletId, q]) => {
          const value = holdingValueCents(q, total?.price);
          const part = total && total.quantity > 0n && q > 0n ? Number((q * 1000n) / total.quantity) / 10 : null;
          return (
            <div key={walletId}>
              <span className="row-main">
                <strong>{walletName(walletId)}</strong>
                <small>
                  {qty(q)} {symbol}{part !== null ? ` · 占 ${part.toFixed(1)}%` : ""}
                </small>
              </span>
              <strong className="mono">{show(value, unit)}</strong>
              <span className="row-tools">
                <button onClick={() => onRecord(walletId)}>调整</button>
              </span>
            </div>
          );
        })}
        {!byWallet.length && <Empty text="还没有钱包持有它。用右上角选择钱包添加数量。" />}
      </div>
    </Panel>
  );
}

function AssetSearch({
  assets, existing,
  allowFiatAndCurrency,
  onAdd,
  onManual,
}: {
  assets: Entity[];
  existing: string[];
  allowFiatAndCurrency: boolean;
  onAdd: (match: AddAssetMatch) => void;
  onManual: (name: string, kind: AssetKind, currency?: string, symbol?: string) => void;
}) {
  const [kind, setKind] = useState<TreasuryAssetKind>("stock");
  const [q, setQ] = useState("");
  const [manualSymbol, setManualSymbol] = useState("");
  const [manualCurrency, setManualCurrency] = useState("CNY");
  const [results, setResults] = useState<QuoteMatch[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(event: React.FormEvent) {
    event.preventDefault();
    if (!q.trim() || kind === "fiat") return;
    setBusy(true);
    setError("");
    try {
      setResults(await searchQuotes(q.trim(), kind));
    } catch {
      setError("行情服务暂时不可用，可以先手动添加。");
    }
    setBusy(false);
  }
  const tabs: [TreasuryAssetKind, string][] = allowFiatAndCurrency
    ? [
        ["stock", "股票 / 基金"],
        ["crypto", "加密货币"],
        ["fiat", "外币"],
      ]
    : [
        ["stock", "股票 / 基金"],
        ["crypto", "加密货币"],
      ];
  return (
    <form className="asset-search" onSubmit={run}>
      <div className="segmented">
        {tabs.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={kind === key ? "active" : ""}
            onClick={() => {
              setKind(key);
              setManualSymbol("");
              setResults(null);
              if (key === "crypto") setManualCurrency("USD");
              else if (key === "stock") setManualCurrency("CNY");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {kind === "fiat" ? (
        <div className="dense-list">
          {FIAT_PRESETS.map((r) => {
            const added = existing.includes(r.quoteId);
            return (
              <div key={r.quoteId}>
                <span className="row-main">
                  <strong>{r.name}</strong>
                  <small>{r.symbol} · 自动实时汇率折合人民币 · 免计均价</small>
                </span>
                <span className="row-tools">
                  <button type="button" disabled={added} onClick={() => onAdd(r)}>
                    {added ? "已添加" : "添加"}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div className="asset-search-bar">
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={kind === "stock" ? "名称或代码：英伟达、NVDA、CRCL、小米、00700…" : "名称或代码：Bitcoin、ETH、SOL…"}
            />
            <button className="primary" disabled={busy || !q.trim()}>
              {busy ? "搜索中…" : "搜索"}
            </button>
          </div>
          {error && <small className="pairing-error">{error}</small>}
          {results && (
            <div className="dense-list">
              {results.map((r) => {
                const added = existing.includes(r.quoteId) || assets.some(a => matchesSymbol(a, r.kind, r.symbol));
                return (
                  <div key={r.quoteId}>
                    <span className="row-main">
                      <strong>{r.name}</strong>
                      <small>
                        {r.symbol} · {r.market} · {r.currency}
                      </small>
                    </span>
                    <span className="row-tools">
                      <button type="button" disabled={added} onClick={() => onAdd(r)}>
                        {added ? "已添加" : "添加"}
                      </button>
                    </span>
                  </div>
                );
              })}
              {!results.length && <Empty text="没有找到；可以换个写法，或手动添加。" />}
            </div>
          )}
          {q.trim() && (
            <div className="cost-qty-row">
              {allowFiatAndCurrency && <input aria-label="标的代码" placeholder="代码，如 BTC" value={manualSymbol} onChange={e => setManualSymbol(e.target.value)} />}
              {allowFiatAndCurrency && (
                <select
                  aria-label="计价币种"
                  value={manualCurrency}
                  onChange={(e) => setManualCurrency(e.target.value)}
                >
                  {CURRENCY_OPTIONS.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  const code = manualSymbol.trim().toUpperCase();
                  if (assets.some(a=>matchesSymbol(a,kind,code||q))) return setError("已有相同代码，请在原标的中记录。");
                  onManual(q.trim(), kind, allowFiatAndCurrency ? manualCurrency : undefined, code);
                }}
              >
                找不到？手动添加「{q.trim()}」
              </button>
            </div>
          )}
        </>
      )}
    </form>
  );
}

function CostHelpIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.1 6.15a1.95 1.95 0 0 1 3.78.65c0 1.25-1.88 1.55-1.88 2.85"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="12.35" r="0.9" fill="currentColor" />
    </svg>
  );
}

function AssetCostPanel({
  asset,
  cost,
  quote,
  onCalibrate,
  onOpenGuide,
}: {
  asset: Entity;
  cost: TreasuryCost;
  quote: Quote | undefined;
  onCalibrate: () => void;
  onOpenGuide: () => void;
}) {
  const symbol = str(asset, "symbol") || str(asset, "name");
  const assetTitle = (() => {
    const name = str(asset, "name").trim();
    const sym = str(asset, "symbol").trim();
    return sym && sym.toLowerCase() !== name.toLowerCase() ? `${name} ${sym}` : name;
  })();

  const curvePoints = useMemo(() => costCurvePoints(cost), [cost]);
  const validCurveCount = useMemo(
    () => curvePoints.filter((p) => p.y !== null).length,
    [curvePoints],
  );
  const matchingQuote = quote && quote.currency === cost.currency ? quote : undefined;
  const basisSummary = useMemo(() => formatBasisSummary(asset, cost), [asset, cost]);

  const waitingFirstBuy =
    isZeroCostBasis(asset, cost) && cost.coveredQuantity === 0n && cost.points.length <= 1;
  const showCoveredPnl =
    cost.status === "unreconciled" && !cost.oversold && cost.coveredQuantity > 0n;
  const displayedPnl = showCoveredPnl ? cost.coveredUnrealizedPnl : cost.unrealizedPnl;
  const displayedReturnPct = showCoveredPnl
    ? cost.coveredUnrealizedReturnPct
    : cost.unrealizedReturnPct;

  const statusText =
    cost.status === "reconciled"
      ? "数量相符"
      : cost.status === "unreconciled"
        ? "待核对"
        : "未设置基线";
  const pnlClass =
    displayedPnl === null ? "" : displayedPnl >= 0n ? "up" : "down";
  const retClass =
    displayedReturnPct === null ? "" : displayedReturnPct >= 0n ? "up" : "down";

  return (
    <Panel
      title={`成本与均价（${cost.currency}）`}
      aside={
        <span className="row-tools cost-panel-tools">
          <button
            type="button"
            className="cost-help-btn"
            aria-label="自动化记均价说明"
            title="查看哪些会自动统计、哪些需手动记录"
            onClick={onOpenGuide}
          >
            <CostHelpIcon />
          </button>
          <small>全库均价 · 盈亏仅含已记录成交</small><span className={`cost-status-pill ${cost.status}`}>{statusText}</span>
          <button onClick={onCalibrate}>
            {cost.hasBasis ? "校准基线" : "设置基线"}
          </button>
        </span>
      }
    >
      {!cost.hasCost ? (
        <div className="cost-empty-cta">
          <span>
            按标的本币（{cost.currency}）记录平均成本。请在账户连接中单独开启需要追踪的币种。
          </span>
          <button className="primary" onClick={onCalibrate}>
            设置成本基线
          </button>
        </div>
      ) : (
        <>
          {cost.status === "unreconciled" && (
            <div className="cost-alert" role="status">
              {!cost.oversold && cost.unreconciledDelta === 0n
                ? "持仓数量相符，交易所仍有未核对的交易或费用。请等下一次完整核对。"
                : cost.oversold ? (
                <>
                  成本待核对：已记录的卖出数量超过当前持仓，系统已暂停展示浮盈亏，请核对买卖记录后校准基线。
                </>
              ) : (
                <>
                  成本待核对：已记录成本覆盖 {qty(cost.coveredQuantity)} {symbol}，当前实际持仓{" "}
                  {qty(cost.actualQuantity)} {symbol}（差 {formatSignedQty(cost.unreconciledDelta)}{" "}
                  {symbol}）。
                  {showCoveredPnl
                    ? "下方浮盈亏按已覆盖持仓计算；若为漏记现货买卖或跨钱包变动，请补记或校准基线。"
                    : "请核对起点后的买入、转入或历史变动后再校准基线，系统不会将其按零成本摊薄。"}
                </>
              )}
            </div>
          )}

          <div className="cost-metrics">
            <div>
              <small>当前均价（{cost.currency}）</small>
              <strong>
                {cost.averageCost === null
                  ? waitingFirstBuy
                    ? "待首笔买入"
                    : "已清仓"
                  : formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}
              </strong>
            </div>
            <div>
              <small>剩余持仓成本</small>
              <strong>{formatCostScaled(cost.totalCost, cost.currency)}</strong>
            </div>
            <div>
              <small>{showCoveredPnl ? "已覆盖浮盈亏" : "持仓浮盈亏"}</small>
              <strong className={pnlClass}>
                {formatCostScaled(displayedPnl, cost.currency, { signed: true })}
              </strong>
            </div>
            <div>
              <small>{showCoveredPnl ? "已覆盖收益率" : "收益率"}</small>
              <strong className={retClass}>{formatReturnPct(displayedReturnPct)}</strong>
            </div>
            {cost.missingSalePrices > 0 && <small>已实现盈亏仅统计有售价的卖出，缺少 {cost.missingSalePrices} 笔售价</small>}
            {cost.realizedPnl !== null && (
              <div>
                <small>已实现盈亏</small>
                <strong className={cost.realizedPnl >= 0n ? "up" : "down"}>
                  {formatCostScaled(cost.realizedPnl, cost.currency, { signed: true })}
                </strong>
              </div>
            )}
          </div>

          <div className="cost-curve-box">
            {validCurveCount >= 2 ? (
              <>
                <div className="cost-curve-head">
                  <span>当前均价曲线（{cost.currency}）</span>
                  {matchingQuote ? (
                    <span className="mono">
                      现价 {sign(matchingQuote.currency)}
                      {Number(matchingQuote.price).toLocaleString("zh-CN", {
                        maximumFractionDigits: Number(matchingQuote.price) < 1 ? 6 : 2,
                      })}
                    </span>
                  ) : cost.currency === "CNY" && str(asset, "manualPrice") ? (
                    <span className="mono">手动价 ¥{str(asset, "manualPrice")}</span>
                  ) : null}
                </div>
                <Chart
                  label={`${assetTitle} 均价`}
                  unit={` ${cost.currency}`}
                  points={curvePoints}
                />
              </>
            ) : (
              <div className="cost-curve-note">
                {cost.averageCost !== null
                  ? `已记录当前均价 ${formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}，后续买入、定投或生息后将自动绘制均价曲线。`
                  : waitingFirstBuy
                    ? "已设空仓起算点；起算后的首笔定投或买入入账后将自动计算均价并绘制曲线。"
                    : "当前持仓已清仓；下次买入或设置基线后重新开始计算均价曲线。"}
              </div>
            )}
          </div>

          {basisSummary && <div className="cost-basis-foot">{basisSummary}</div>}
        </>
      )}
    </Panel>
  );
}

type AssetFlowTab = "trades" | "earn";
type TradeFilter = "all" | "dca" | "manual";

function AssetFlowAndEarnPanel({
  asset,
  cost,
  entries,
  flowAll,
  entryChanges,
  assetPriceCny,
  quote,
  walletName,
  onEditEntry,
}: {
  asset: Entity;
  cost: TreasuryCost;
  entries: Entity[];
  flowAll: Entity[];
  entryChanges: ReturnType<typeof treasury>["entryChanges"];
  assetPriceCny: bigint | null;
  quote: Quote | undefined;
  walletName: (id: unknown) => string;
  onEditEntry: (entry: Entity) => void;
}) {
  const [tab, setTab] = useState<AssetFlowTab>("trades");
  const [tradeFilter, setTradeFilter] = useState<TradeFilter>("all");
  const [showFoldedSync, setShowFoldedSync] = useState(false);
  const [showAllYieldDays, setShowAllYieldDays] = useState(false);

  const symbol = str(asset, "symbol") || str(asset, "name");
  const stablecoin = isStablecoinAsset(asset);
  const matchingQuote = quote && quote.currency === cost.currency ? quote : undefined;
  const earnSummary = useMemo(
    () => buildEarnYieldSummary(asset, entries, cost, matchingQuote?.price),
    [asset, entries, cost, matchingQuote?.price],
  );
  const autoDcaRows = useMemo(
    () => (stablecoin ? [] : buildAutoDcaRows(asset, entries, cost)),
    [stablecoin, asset, entries, cost],
  );
  const autoMatchedSetIds = useMemo(
    () => (stablecoin ? new Set<string>() : buildAutoSyncMatchedSetIds(asset.id, entries, cost, entryChanges)),
    [stablecoin, asset.id, entries, cost, entryChanges],
  );
  const showEarnTab = asset.data.kind === "crypto" || earnSummary.totalCount > 0;
  const basisAt = str(asset, "costBasisAt");
  const effectiveFilter: TradeFilter = stablecoin ? "manual" : tradeFilter;

  const { manualRows, foldedCount } = useMemo(() => {
    const visible: Entity[] = [];
    let folded = 0;
    for (const e of flowAll) {
      const ch = entryChanges[e.id];
      const isFolded =
        isMicroSyncFlowEntry(e, ch, assetPriceCny) || autoMatchedSetIds.has(e.id);
      if (isFolded) {
        folded += 1;
        if (showFoldedSync) visible.push(e);
      } else {
        visible.push(e);
      }
    }
    return { manualRows: visible, foldedCount: folded };
  }, [flowAll, entryChanges, assetPriceCny, autoMatchedSetIds, showFoldedSync]);

  type UnifiedTradeRow =
    | { kind: "dca"; id: string; at: string; row: ReturnType<typeof buildAutoDcaRows>[number] }
    | { kind: "manual"; id: string; at: string; entry: Entity };

  const unifiedRows = useMemo<UnifiedTradeRow[]>(() => {
    const out: UnifiedTradeRow[] = [];
    if (effectiveFilter === "all" || effectiveFilter === "dca") {
      for (const row of autoDcaRows) out.push({ kind: "dca", id: `dca:${row.id}`, at: row.at, row });
    }
    if (effectiveFilter === "all" || effectiveFilter === "manual") {
      for (const entry of manualRows) out.push({ kind: "manual", id: entry.id, at: str(entry, "at"), entry });
    }
    out.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    return out;
  }, [effectiveFilter, autoDcaRows, manualRows]);

  const visibleYieldDays = showAllYieldDays ? earnSummary.days : earnSummary.days.slice(0, 14);

  return (
    <Panel
      className="grow asset-flow-panel"
      title={showEarnTab ? `${str(asset, "name")} · 流水与收益` : `${str(asset, "name")} · 买卖与定投流水`}
      aside={
        tab === "trades" ? (
          stablecoin ? (
            <small>点「纠正」可修改或删除</small>
          ) : (
            <div className="segmented compact" role="tablist" aria-label="交易流水筛选">
              {(
                [
                  ["all", "全部"],
                  ["dca", "仅定投"],
                  ["manual", "仅手动"],
                ] as [TradeFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={tradeFilter === key ? "active" : ""}
                  onClick={() => setTradeFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          )
        ) : (
          <span className="cost-status-pill">
            {earnSummary.totalCount > 0 ? `共 ${earnSummary.totalCount} 笔` : stablecoin ? "暂无收益" : "暂无新增"}
          </span>
        )
      }
    >
      {showEarnTab && (
        <div className="asset-flow-tabs">
          <div className="segmented" role="tablist" aria-label="标的流水视图">
            <button
              type="button"
              className={tab === "trades" ? "active" : ""}
              onClick={() => setTab("trades")}
            >
              {stablecoin ? "资产流水" : "买卖与定投"}
            </button>
            <button
              type="button"
              className={tab === "earn" ? "active" : ""}
              onClick={() => setTab("earn")}
            >
              余币宝利息{earnSummary.totalCount > 0 ? ` (${earnSummary.totalCount})` : ""}
            </button>
          </div>
        </div>
      )}

      {tab === "trades" ? (
        <>
          <div className="dense-list flow asset-trade-flow">
            {unifiedRows.slice(0, 200).map((item) => {
              if (item.kind === "dca") {
                const { row } = item;
                return (
                  <div key={item.id}>
                    <span className="mono when">{formatCostDate(row.at, { includeTime: true })}</span>
                    <span className="row-main">
                      <strong>
                        {row.title}
                        <span className="cost-tag">自动定投</span>
                      </strong>
                      <small>
                        {walletName(row.walletId)} · {row.subtitle}
                      </small>
                    </span>
                    <strong className="mono qty up">{row.amountText}</strong>
                    <span className="row-tools" />
                  </div>
                );
              }

              const e = item.entry;
              const amount = str(e, "quantity");
              const set = e.data.mode === "set";
              const change = entryChanges[e.id];
              const hasSetDelta = set && change !== undefined && change.delta !== null;
              const setDelta = hasSetDelta ? change.delta! : null;
              const deltaAbs = setDelta !== null ? formatDecimal(setDelta < 0n ? -setDelta : setDelta, 12) : "";
              const afterText = change ? formatDecimal(change.after, 12) : amount;
              const reason = str(e, "reason");
              const costNote = (() => {
                if (stablecoin || e.data.mode !== "delta") return "";
                if (e.data.costKind === "buy") {
                  const amt = parseDecimal(str(e, "costAmount"));
                  return amt !== null ? ` · 买入成本 ${formatCostScaled(amt, cost.currency)}` : "";
                }
                if (e.data.costKind === "sell") return " · 按原均价扣减成本";
                return "";
              })();
              const desc = set
                ? hasSetDelta
                  ? setDelta! > 0n
                    ? `增加 ${deltaAbs} ${symbol}（余额 ${afterText} ${symbol}）`
                    : setDelta! < 0n
                      ? `减少 ${deltaAbs} ${symbol}（余额 ${afterText} ${symbol}）`
                      : `余额未变（${afterText} ${symbol}）`
                  : `初始设为 ${amount} ${symbol}`
                : `${amount.startsWith("-") ? "减少" : "增加"} ${amount.replace("-", "")} ${symbol}`;
              const qtyClass = set
                ? hasSetDelta
                  ? setDelta! > 0n
                    ? " up"
                    : setDelta! < 0n
                      ? " down"
                      : ""
                  : ""
                : amount.startsWith("-")
                  ? " down"
                  : " up";
              const qtyText = set
                ? hasSetDelta
                  ? setDelta! > 0n
                    ? "+" + deltaAbs
                    : setDelta! < 0n
                      ? "-" + deltaAbs
                      : "0"
                  : "= " + amount
                : (amount.startsWith("-") ? "" : "+") + amount;
              const tagLabel =
                e.data.mode === "delta"
                  ? stablecoin
                    ? "手动变动"
                    : e.data.costKind === "buy"
                      ? "手动买入"
                      : e.data.costKind === "sell"
                        ? "手动卖出"
                        : "手动变动"
                  : "持仓记录";

              return (
                <div key={item.id}>
                  <span className="mono when">{formatCostDate(str(e, "at"), { includeTime: true })}</span>
                  <span className="row-main">
                    <strong>
                      {walletName(e.data.walletId)}
                      <span className="cost-tag">{tagLabel}</span>
                    </strong>
                    <small>
                      {desc}
                      {costNote}
                      {reason ? " · " + reason : ""}
                    </small>
                  </span>
                  <strong className={"mono qty" + qtyClass}>{qtyText}</strong>
                  <span className="row-tools">
                    <button onClick={() => onEditEntry(e)}>纠正</button>
                  </span>
                </div>
              );
            })}
            {!unifiedRows.length && (
              <Empty
                text={
                  stablecoin
                    ? "暂无资产流水记录"
                    : tradeFilter === "dca"
                      ? cost.hasBasis
                        ? `起算点 ${formatCostDate(basisAt, { includeTime: true })} 之后暂无新的自动定投记录，请核对账户连接中的追踪币种。`
                        : "请先设置成本起算基线，并在账户连接中开启定投追踪。"
                      : tradeFilter === "manual"
                        ? "暂无手动买卖或持仓调整记录"
                        : "暂无交易与定投流水"
                }
              />
            )}
          </div>
          {effectiveFilter !== "dca" && foldedCount > 0 && (
            <button
              type="button"
              className="ghost flow-micro-toggle"
              onClick={() => setShowFoldedSync((v) => !v)}
            >
              {stablecoin
                ? showFoldedSync
                  ? "隐藏微额余额同步（< ¥1）"
                  : `已折叠 ${foldedCount} 条微额余额同步（< ¥1）· 点击查看`
                : showFoldedSync
                  ? "隐藏微额利息与已匹配同步快照"
                  : `已折叠 ${foldedCount} 条微额利息 / 自动同步快照 · 点击查看`}
            </button>
          )}
        </>
      ) : earnSummary.totalCount > 0 ? (
        <>
          <div className="earn-summary-grid">
            <div>
              <small>{stablecoin ? "累计余币宝生息" : "起算后累计生息"}</small>
              <strong className="up">+{formatDecimal(earnSummary.totalQuantity, 12)} {symbol}</strong>
            </div>
            <div>
              <small>累计收益按现价折合</small>
              <strong>
                {earnSummary.presentValueScaled !== null
                  ? formatCostScaled(earnSummary.presentValueScaled, cost.currency)
                  : "—"}
              </strong>
            </div>
            <div>
              <small>生息区间</small>
              <strong>
                {formatCostDate(earnSummary.sinceAt)} 起 · {earnSummary.days.length} 天
              </strong>
            </div>
          </div>
          <div className="earn-summary-note">
            {stablecoin
              ? "稳定币不计持仓均价，以下按日汇总展示 OKX 余币宝利息收益。"
              : "起算后零成本生息收益，已按 0 成本摊薄上方持仓均价；下方按日合并展示。"}
          </div>
          <div className="cost-history earn-history">
            <div className="dense-list">
              {visibleYieldDays.map((d) => (
                <div key={d.dayKey}>
                  <span className="mono when">{formatCostDate(d.dateIso)}</span>
                  <span className="row-main">
                    <strong>
                      余币宝按日汇总
                      <span className="cost-tag">{d.count} 笔</span>
                    </strong>
                    <small>{stablecoin ? "OKX 余币宝按日汇总" : "按 0 成本计入持仓摊薄均价"}</small>
                  </span>
                  <strong className="mono up">+{formatDecimal(d.quantity, 12)} {symbol}</strong>
                </div>
              ))}
            </div>
            {earnSummary.days.length > 14 && (
              <button
                type="button"
                className="ghost"
                onClick={() => setShowAllYieldDays((v) => !v)}
              >
                {showAllYieldDays ? "收起按日明细" : `展开全部 ${earnSummary.days.length} 天`}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="earn-empty-box">
          <strong>
            {stablecoin
              ? "暂未同步到余币宝利息"
              : cost.hasBasis
                ? `起算点 ${formatCostDate(basisAt, { includeTime: true })} 之后暂无新到账的余币宝利息`
                : "尚未设置成本起算基线"}
          </strong>
          <small>
            {stablecoin
              ? "稳定币不计持仓均价；若该币种在 OKX 存有余币宝，在同步配置中启用生息追踪后将自动按日汇总展示。"
              : cost.hasBasis
                ? "下次整点结息同步后，这里将按日自动汇总展示新增余币宝收益；起算前的历史旧利息已自动隔离，不再污染均价。"
                : "在上方「成本与均价」中设置起算基线后，系统会自动按日汇总起算点之后的余币宝收益。"}
          </small>
        </div>
      )}
    </Panel>
  );
}

function CostAutomationGuideModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="cost-guide-body">
      {COST_AUTOMATION_GUIDE.map((section) => (
        <section key={section.title} className="cost-guide-section">
          <h3>{section.title}</h3>
          <ul>
            {section.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      <div className="form-actions">
        <button type="button" className="primary" onClick={onClose}>
          知道了
        </button>
      </div>
    </div>
  );
}

function CostBasisModal({
  asset,
  actualQuantity,
  onSaved,
  onCancel,
}: {
  asset: Entity;
  actualQuantity: bigint;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const draft = useCostBasisDraft(asset, actualQuantity);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (await draft.save()) onSaved();
  }

  async function clearBaseline() {
    if (await draft.clear()) onSaved();
  }

  return (
    <form className="record-form cost-basis-form" onSubmit={(e) => void submit(e)}>
      <div className="segmented">
        <button
          type="button"
          className={draft.mode === "holding" ? "active" : ""}
          onClick={() => draft.setMode("holding")}
        >
          从现有持仓开始
        </button>
        <button
          type="button"
          className={draft.mode === "zero" ? "active" : ""}
          onClick={() => draft.setMode("zero")}
        >
          从空仓开始
        </button>
      </div>

      {draft.mode === "holding" ? (
        <>
          <label>
            <span>当前平均成本（{draft.currency}）</span>
            <input
              autoFocus
              type="text"
              inputMode="decimal"
              required
              placeholder={`输入 ${draft.currency} 均价，如 60000`}
              value={draft.unitPrice}
              onChange={(e) => draft.setUnitPrice(e.target.value)}
            />
          </label>
          <label>
            <span>基准持仓数量（{draft.symbol}）</span>
            <div className="cost-qty-row">
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="当时持有的总数量"
                value={draft.quantity}
                onChange={(e) => draft.setQuantity(e.target.value)}
              />
              {actualQuantity > 0n && (
                <button type="button" onClick={draft.fillCurrentHolding}>
                  填入当前持仓
                </button>
              )}
            </div>
          </label>
          {draft.totalScaled !== null && (
            <div className="cost-form-preview">
              折算总成本：{formatCostScaled(draft.totalScaled, draft.currency)}（仅统计该时间点之后的买入与收益）
            </div>
          )}
        </>
      ) : (
        <div className="cost-zero-hint">
          从 0 {draft.symbol} 开始记录，无需手算均价。包含下方起算时刻及之后的定投、买入与余币宝收益；该时刻之前的陈年旧账全部忽略。
        </div>
      )}

      <label>
        <span>{draft.mode === "zero" ? "起算时间（含该时刻）" : "基准时间（请与持仓快照对应）"}</span>
        <input
          type="datetime-local"
          required
          value={draft.atLocal}
          onChange={(e) => draft.onChangeAtLocal(e.target.value)}
        />
      </label>
      {draft.mode === "holding" && (
        <div className="cost-form-preview">
          请确认数量、均价与时间属于同一次核对，避免漏计或重复计入刚成交的订单。
        </div>
      )}
      {draft.error && (
        <p role="alert" className="inline-error">
          {draft.error}
        </p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={!draft.valid}>
          {draft.saving ? "保存中…" : "保存基线"}
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
        {draft.hasExisting && (
          <button
            type="button"
            className="muted"
            disabled={draft.saving}
            onClick={() => void clearBaseline()}
          >
            清除基线
          </button>
        )}
      </div>
    </form>
  );
}

type EntryAction = "buy" | "sell" | "transfer" | "set";
type PriceInputMode = "unit" | "total";

function TreasuryEntryForm({
  wallets,
  accounts,
  assets,
  entries,
  report,
  initialWalletId,
  initialAssetId,
  entity,
  showCostFields,
  onSaved,
  onCancel,
}: {
  wallets: Entity[];
  accounts: Entity[];
  assets: Entity[];
  entries: Entity[];
  report: ReturnType<typeof treasury>;
  initialWalletId: string;
  initialAssetId?: string;
  entity?: Entity;
  showCostFields: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [baseEntity] = useState<Entity | undefined>(() => entity);
  const initialQtyStr = baseEntity ? str(baseEntity, "quantity") : "";
  const initialQtyScaled =
    baseEntity && isValidSignedDecimal(initialQtyStr) ? parseDecimal(initialQtyStr) : null;
  const initialAssetIdVal = baseEntity ? str(baseEntity, "assetId") : initialAssetId ?? "";
  const initialCostKind = baseEntity?.data.mode === "delta" ? str(baseEntity, "costKind") : "";
  const initialCostAmount =
    initialCostKind === "buy" || initialCostKind === "sell" ? str(baseEntity, "costAmount") : "";
  const initialCostQuantity = baseEntity ? str(baseEntity, "costQuantity") : "";
  const initialAbsQtyStr =
    initialQtyStr.startsWith("-") ? initialQtyStr.slice(1) : initialQtyStr;
  const initialBuyPrice =
    initialCostKind === "buy"
      ? divideCostDecimal(initialCostAmount, initialCostQuantity || initialAbsQtyStr)
      : "";
  const initialSellPrice =
    initialCostKind === "sell" && initialCostAmount
      ? divideCostDecimal(initialCostAmount, initialCostQuantity || initialAbsQtyStr)
      : "";

  const [walletId, setWalletId] = useState(
    baseEntity ? str(baseEntity, "walletId") : initialWalletId,
  );
  const [targetWalletId, setTargetWalletId] = useState(() => {
    const other = accounts.find((w) => w.id !== (baseEntity ? str(baseEntity, "walletId") : initialWalletId));
    return other?.id ?? "";
  });
  const [assetId, setAssetId] = useState(initialAssetIdVal);
  const wallet = wallets.find((w) => w.id === walletId);
  const accountMode = wallet ? isAccount(wallet) : false;
  const existingCnyFiat = assets.find(isCnyFiatAsset);
  const isBuiltinCny = assetId === BUILTIN_CNY_ASSET_KEY;
  const selectedAsset = isBuiltinCny ? undefined : assets.find((a) => a.id === assetId);
  const skipCost = isBuiltinCny || (selectedAsset ? skipsCostTracking(selectedAsset) : false);
  const useActionTabs = showCostFields && accountMode && !baseEntity;

  const [action, setAction] = useState<EntryAction>(() => {
    if (!useActionTabs) return "set";
    return "buy";
  });
  const [mode, setMode] = useState<"set" | "delta">(() => {
    if (baseEntity) return baseEntity.data.mode === "delta" ? "delta" : "set";
    if (initialAssetId) return "set";
    return entries.some((e) => e.data.walletId === initialWalletId && !isCostOnlyEntry(e)) ? "delta" : "set";
  });
  const [quantity, setQuantity] = useState(() => {
    if (baseEntity) return initialQtyStr;
    if (useActionTabs) return "";
    if (initialAssetId) {
      return formatDecimal(report.assets[initialAssetId]?.byWallet[initialWalletId] ?? 0n, 12);
    }
    return "";
  });
  const [exactAtIso] = useState(() =>
    baseEntity ? str(baseEntity, "at") : new Date().toISOString(),
  );
  const [atLocal, setAtLocal] = useState(() => toLocalDateTimeValue(exactAtIso));
  const [atTouched, setAtTouched] = useState(false);
  const [reason, setReason] = useState(baseEntity ? str(baseEntity, "reason") : "");
  const [priceMode, setPriceMode] = useState<PriceInputMode>("unit");
  const [buyPrice, setBuyPrice] = useState(initialBuyPrice);
  const [buyTotalInput, setBuyTotalInput] = useState(initialCostKind === "buy" ? initialCostAmount : "");
  const [zeroCostYield, setZeroCostYield] = useState(() => initialCostKind === "yield");
  const [recordSell, setRecordSell] = useState(() => !baseEntity || initialCostKind === "sell");
  const [sellPrice, setSellPrice] = useState(initialSellPrice);
  const [sellTotalInput, setSellTotalInput] = useState(initialCostKind === "sell" ? initialCostAmount : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function holdingInWallet(wId: string, aId: string): bigint {
    if (!wId || !aId) return 0n;
    const lookupId = aId === BUILTIN_CNY_ASSET_KEY ? existingCnyFiat?.id : aId;
    if (!lookupId) return 0n;
    return report.assets[lookupId]?.byWallet[wId] ?? 0n;
  }

  function switchAction(next: EntryAction) {
    setAction(next);
    setError("");
    let activeWallet = walletId;
    if (((next === "sell" && !accounts.find(w => w.id === walletId)?.data.syncAccount) || next === "transfer") && assetId && holdingInWallet(walletId, assetId) <= 0n) {
      const holder = accounts.find((w) => holdingInWallet(w.id, assetId) > 0n);
      if (holder) {
        activeWallet = holder.id;
        setWalletId(holder.id);
      }
    }
    if (next === "set" && assetId) {
      setQuantity(formatDecimal(holdingInWallet(activeWallet, assetId), 12));
    } else if (action === "set") {
      setQuantity("");
    }
    if (next === "sell") setRecordSell(true);
    if (next === "transfer" && (!targetWalletId || targetWalletId === activeWallet)) {
      setTargetWalletId(accounts.find((w) => w.id !== activeWallet)?.id ?? "");
    }
  }

  const allowCostFields = showCostFields && !skipCost;
  const currency = selectedAsset ? costCurrencyOf(selectedAsset) : "USD";
  const qtyNormalized = normalizeSignedDecimal(quantity);
  const isTransfer = useActionTabs && action === "transfer";
  const effectiveMode: "set" | "delta" = useActionTabs
    ? action === "set"
      ? "set"
      : "delta"
    : mode;

  // In beta action-tab mode, Buy / Sell / Transfer take positive quantities (Sell negates on save);
  // Fiat/stablecoin "增减" accepts signed decimal directly.
  const requirePositiveQty =
    useActionTabs && (action === "transfer" || action === "sell" || (action === "buy" && !skipCost));
  const qtyValid = requirePositiveQty
    ? isValidUnsignedDecimal(qtyNormalized) && (parseDecimal(qtyNormalized) ?? 0n) > 0n
    : isValidSignedDecimal(qtyNormalized);
  const parsedRawQty = qtyValid ? parseDecimal(qtyNormalized) : null;
  const effectiveQtyStr =
    useActionTabs && action === "sell" && qtyValid ? `-${qtyNormalized}` : qtyNormalized;
  const parsedQty =
    parsedRawQty === null
      ? null
      : useActionTabs && action === "sell"
        ? -parsedRawQty
        : parsedRawQty;

  const sameEntryQty =
    parsedQty !== null && initialQtyScaled !== null && parsedQty === initialQtyScaled;
  const showBuyCost =
    allowCostFields &&
    accountMode &&
    !isTransfer &&
    effectiveMode === "delta" &&
    Boolean(selectedAsset) &&
    (useActionTabs ? action === "buy" : parsedQty !== null && parsedQty > 0n);
  const showSellCost =
    allowCostFields &&
    accountMode &&
    !isTransfer &&
    effectiveMode === "delta" &&
    Boolean(selectedAsset) &&
    (useActionTabs ? action === "sell" : parsedQty !== null && parsedQty < 0n);

  const absQtyStr =
    parsedQty !== null ? formatDecimal(parsedQty < 0n ? -parsedQty : parsedQty, 12) : "";
  const preserveCostQuantity =
    Boolean(baseEntity) &&
    assetId === initialAssetIdVal &&
    sameEntryQty &&
    Boolean(initialCostQuantity);
  const effectiveBuyQty =
    preserveCostQuantity && initialCostKind === "buy" ? initialCostQuantity : absQtyStr;
  const buyPriceTrim = buyPrice.trim();
  const buyTotalTrim = buyTotalInput.trim();
  const unchangedBuyCost =
    Boolean(baseEntity) &&
    initialCostKind === "buy" &&
    assetId === initialAssetIdVal &&
    sameEntryQty &&
    priceMode === "unit" &&
    buyPriceTrim === initialBuyPrice &&
    Boolean(initialCostAmount);
  const buyTotalStr =
    showBuyCost && !zeroCostYield
      ? priceMode === "total"
        ? buyTotalTrim && isValidUnsignedDecimal(buyTotalTrim)
          ? buyTotalTrim
          : null
        : buyPriceTrim
          ? unchangedBuyCost
            ? initialCostAmount
            : effectiveBuyQty
              ? multiplyCostDecimal(effectiveBuyQty, buyPriceTrim)
              : null
          : null
      : null;
  const buyPriceValid =
    !showBuyCost ||
    zeroCostYield ||
    (priceMode === "total"
      ? !buyTotalTrim || isValidUnsignedDecimal(buyTotalTrim)
      : !buyPriceTrim || (isValidUnsignedDecimal(buyPriceTrim) && buyTotalStr !== null));
  const buyTotalScaled = buyTotalStr ? parseDecimal(buyTotalStr) : null;
  const buyImpliedUnit =
    priceMode === "total" && buyTotalStr && absQtyStr ? divideCostDecimal(buyTotalStr, absQtyStr) : "";

  const sellPriceTrim = sellPrice.trim();
  const sellTotalTrim = sellTotalInput.trim();
  const effectiveSellQty =
    preserveCostQuantity && initialCostKind === "sell" ? initialCostQuantity : absQtyStr;
  const sellTotalStr =
    showSellCost && recordSell
      ? priceMode === "total"
        ? sellTotalTrim && isValidUnsignedDecimal(sellTotalTrim)
          ? sellTotalTrim
          : null
        : initialCostKind === "sell" && sameEntryQty && assetId === initialAssetIdVal &&
            sellPriceTrim === initialSellPrice && initialCostAmount
          ? initialCostAmount
          : sellPriceTrim
          ? effectiveSellQty
            ? multiplyCostDecimal(effectiveSellQty, sellPriceTrim)
            : null
          : null
      : null;
  const sellPriceValid =
    !showSellCost ||
    !recordSell ||
    (priceMode === "total"
      ? !sellTotalTrim || isValidUnsignedDecimal(sellTotalTrim)
      : !sellPriceTrim || (isValidUnsignedDecimal(sellPriceTrim) && sellTotalStr !== null));
  const sellTotalScaled = sellTotalStr ? parseDecimal(sellTotalStr) : null;
  const sellImpliedUnit =
    priceMode === "total" && sellTotalStr && absQtyStr ? divideCostDecimal(sellTotalStr, absQtyStr) : "";

  const transferValid =
    !isTransfer || (Boolean(targetWalletId) && targetWalletId !== walletId && accounts.length >= 2);
  const currentWalletHolding = accountMode ? holdingInWallet(walletId, assetId) : 0n;
  const settlement = useSettlement({accounts, entries, assets, walletId, assetId, currency,
    enabled: !baseEntity && ((showBuyCost && !zeroCostYield) || (showSellCost && recordSell)),
    sell: showSellCost, amount: showSellCost ? sellTotalStr : buyTotalStr});
  const needsBalanceCheck = !settlement.pure && accountMode && Boolean(assetId) && (isTransfer || (useActionTabs && action === "sell"));
  const balanceExceeded =
    needsBalanceCheck &&
    (currentWalletHolding <= 0n || (parsedRawQty !== null && parsedRawQty > currentWalletHolding));
  const atValid = !atTouched || isValidLocalDateTime(atLocal);
  const isServerManaged = Boolean(baseEntity?.data.costSourceId);
  const isLinkedTransfer = Boolean(baseEntity?.data.transferPeerId);

  const valid =
    !isServerManaged &&
    Boolean(walletId) &&
    (!accountMode || Boolean(assetId)) &&
    qtyValid &&
    parsedQty !== null &&
    !balanceExceeded &&
    buyPriceValid &&
    sellPriceValid &&
    transferValid &&
    atValid &&
    !saving;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const atIso = atTouched ? fromLocalDateTimeValue(atLocal) : exactAtIso;
      const resolvedAssetId =
        isBuiltinCny
          ? existingCnyFiat?.id ??
            (await put("asset", {
              name: "人民币",
              symbol: "CNY",
              kind: "fiat",
              quoteId: "fx:CNY",
              currency: "CNY",
              order: assets.length,
            }))
          : assetId;
      if (entries.some(row => row.id !== baseEntity?.id && row.data.walletId === walletId &&
          str(row, "assetId") === (resolvedAssetId || "") && Date.parse(str(row, "at")) === Date.parse(atIso) &&
          (row.data.mode === "set" || effectiveMode === "set") && !row.data.costSourceId) && (atTouched || !baseEntity))
        throw new Error("同一时间已有余额或增减记录，请错开时间，避免先后顺序不明确。");
      if (isTransfer && resolvedAssetId) {
        const fromName = str(accounts.find((w) => w.id === walletId), "name");
        const toName = str(accounts.find((w) => w.id === targetWalletId), "name");
        const note = reason.trim();
        const fromId = crypto.randomUUID(), toId = crypto.randomUUID();
        const instant = Date.parse(atIso);
        const affected = entries.filter(row => row.data.assetId === resolvedAssetId &&
          [walletId, targetWalletId].includes(str(row, "walletId")) && !row.deleted);
        if (affected.some(row => row.data.mode === "set" && Date.parse(str(row, "at")) >= instant))
          throw new Error("划转时间之后有余额盘点，单边会被覆盖。请先核对两边盘点记录。");
        const atSource = treasury({ wallets, assets, entries, until: atIso }).assets[resolvedAssetId]?.byWallet[walletId] ?? 0n;
        if (atSource < (parsedRawQty ?? 0n)) throw new Error("划转当时持仓不足，请核对时间和数量。");
        const priceSnap: Data = isBuiltinCny
          ? { unitPrice: "1", exchangeRate: "1" }
          : !atTouched && report.assets[resolvedAssetId]?.price != null
            ? { unitPrice: formatDecimal(report.assets[resolvedAssetId].price!, 12), exchangeRate: "1" }
            : {};
        await enqueueTogether([
          {
            type: "walletEntry",
            id: fromId,
            action: "put",
            data: {
              transferPeerId: toId, walletId,
              assetId: resolvedAssetId,
              mode: "delta",
              quantity: `-${qtyNormalized}`,
              at: atIso,
              reason: note || `划转至 ${toName}`,
              ...priceSnap,
            },
          },
          {
            type: "walletEntry",
            id: toId,
            action: "put",
            data: {
              transferPeerId: fromId, walletId: targetWalletId,
              assetId: resolvedAssetId,
              mode: "delta",
              quantity: qtyNormalized,
              at: atIso,
              reason: note || `划转自 ${fromName}`,
              ...priceSnap,
            },
          },
        ]);
        onSaved();
        return;
      }

      const data: Data = baseEntity ? { ...baseEntity.data } : {};
      data.walletId = walletId;
      if (accountMode && resolvedAssetId) {
        data.assetId = resolvedAssetId;
      } else {
        delete data.assetId;
      }
      data.mode = effectiveMode;
      data.quantity = effectiveQtyStr;
      data.at = atIso;
      if (reason.trim()) {
        data.reason = reason.trim();
      } else {
        delete data.reason;
      }

      // Preserve CNY valuation snapshot for newly created account entries; never carry old asset's snapshot across asset switches.
      if (!baseEntity && accountMode && isBuiltinCny) {
        data.unitPrice = "1";
        data.exchangeRate = "1";
      } else if (!baseEntity && !atTouched && accountMode && resolvedAssetId && report.assets[resolvedAssetId]?.price != null) {
        data.unitPrice = formatDecimal(report.assets[resolvedAssetId].price!, 12);
        data.exchangeRate = "1";
      } else if (baseEntity && resolvedAssetId !== initialAssetIdVal) {
        delete data.unitPrice;
        delete data.exchangeRate;
      }

      // Set or clear manual cost metadata strictly matching server validation rules.
      if (allowCostFields) {
        delete data.costKind;
        delete data.costAmount;
        delete data.costQuantity;
        delete data.costSourceId;
        if (showBuyCost && zeroCostYield) {
          if (preserveCostQuantity && initialCostKind === "yield") data.costQuantity = initialCostQuantity;
          data.costKind = "yield";
          data.costAmount = "0";
        } else if (showBuyCost && buyTotalStr) {
          data.costKind = "buy";
          data.costAmount = buyTotalStr;
          if (preserveCostQuantity && initialCostKind === "buy") {
            data.costQuantity = initialCostQuantity;
          }
        } else if (showSellCost && recordSell) {
          data.costKind = "sell";
          if (sellTotalStr !== null) {
            data.costAmount = sellTotalStr;
          }
          if (preserveCostQuantity && initialCostKind === "sell") {
            data.costQuantity = initialCostQuantity;
          }
        }
      } else {
        const keepHiddenCost =
          Boolean(baseEntity) &&
          accountMode &&
          effectiveMode === "delta" &&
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
      onSaved();
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  return (
    <form className="record-form" onSubmit={(e) => void submit(e)}>
      {isLinkedTransfer && (
        <div className="cost-alert linked-transfer-alert">
          关联流水（跨钱包划转或资金结算）仅允许修改备注，不可直接编辑单边金额或时间；如需改动，请撤销关联的两笔流水后重新录入。
        </div>
      )}
      {useActionTabs && (
        <div className="entry-action" role="group" aria-label="变化类型">
          <span>变化类型</span>
          <div className="segmented">
            {skipCost ? (
              <>
                <button type="button" className={action === "buy" ? "active" : ""} onClick={() => switchAction("buy")}>
                  增减变动
                </button>
                {accounts.length >= 2 && (
                  <button type="button" className={action === "transfer" ? "active" : ""} onClick={() => switchAction("transfer")}>
                    跨钱包划转
                  </button>
                )}
                <button type="button" className={action === "set" ? "active" : ""} onClick={() => switchAction("set")}>
                  校对余额
                </button>
              </>
            ) : (
              <>
                <button type="button" className={action === "buy" ? "active" : ""} onClick={() => switchAction("buy")}>
                  买入
                </button>
                <button type="button" className={action === "sell" ? "active" : ""} onClick={() => switchAction("sell")}>
                  卖出
                </button>
                {accounts.length >= 2 && (
                  <button type="button" className={action === "transfer" ? "active" : ""} onClick={() => switchAction("transfer")}>
                    划转
                  </button>
                )}
                <button type="button" className={action === "set" ? "active" : ""} onClick={() => switchAction("set")}>
                  校对余额
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {accountMode && (
        <>
          <label>
            <span>{isTransfer ? "转出钱包 / 账户" : "钱包 / 账户"}</span>
            <select
              disabled={isLinkedTransfer}
              value={walletId}
              onChange={(e) => {
                const next = e.target.value;
                setWalletId(next);
                if (next === targetWalletId) {
                  setTargetWalletId(accounts.find((w) => w.id !== next)?.id ?? "");
                }
              }}
            >
              {accounts.map((w) => (
                <option key={w.id} value={w.id}>
                  {str(w, "name")}
                </option>
              ))}
            </select>
          </label>
          {isTransfer && (
            <label>
              <span>转入钱包 / 账户</span>
              <select value={targetWalletId} onChange={(e) => setTargetWalletId(e.target.value)}>
                {accounts
                  .filter((w) => w.id !== walletId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {str(w, "name")}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            <span>标的</span>
            <select
              required
              disabled={isLinkedTransfer}
              value={assetId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAssetId(nextId);
                setBuyPrice("");
                setBuyTotalInput("");
                setSellPrice("");
                setSellTotalInput("");
                if (useActionTabs && action === "set" && nextId) {
                  setQuantity(formatDecimal(report.assets[nextId]?.byWallet[walletId] ?? 0n, 12));
                }
              }}
            >
              <option value="">请选择标的</option>
              {!existingCnyFiat && wallet?.data.category === "bank" && (
                <option value={BUILTIN_CNY_ASSET_KEY}>人民币 CNY</option>
              )}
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
          </label>
        </>
      )}
      {!useActionTabs && (
        <label>
          <span>记录方式</span>
          <select
            disabled={isLinkedTransfer}
            value={mode}
            onChange={(e) => setMode(e.target.value === "delta" ? "delta" : "set")}
          >
            <option value="set">直接设定数量</option>
            <option value="delta">增加 / 减少（负数）</option>
          </select>
        </label>
      )}
      <label>
        <span>
          {isTransfer
            ? "划转数量"
            : useActionTabs && action === "buy" && !skipCost
              ? "买入 / 增加数量"
              : useActionTabs && action === "sell"
                ? "卖出数量"
                : useActionTabs && action === "set"
                  ? "校对后当前总数量"
                  : useActionTabs && skipCost
                    ? "增减数量（减少填负数）"
                    : "数量"}
        </span>
        <input
          type="text"
          inputMode="decimal"
          required
          disabled={isLinkedTransfer}
          placeholder={requirePositiveQty ? "输入正数数量" : ""}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </label>
      {needsBalanceCheck && (
        currentWalletHolding <= 0n ? (
          <p role="alert" className="inline-error">
            该钱包当前未持有此标的，无法{isTransfer ? "划转" : "卖出"}
          </p>
        ) : balanceExceeded ? (
          <p role="alert" className="inline-error">
            超出该钱包当前持仓（最多可{isTransfer ? "划转" : "卖出"} {formatDecimal(currentWalletHolding, 8)}{" "}
            {isBuiltinCny ? "CNY" : str(selectedAsset, "symbol")}）
          </p>
        ) : (
          <div className="cost-form-preview">
            当前钱包可用余额：{formatDecimal(currentWalletHolding, 8)}{" "}
            {isBuiltinCny ? "CNY" : str(selectedAsset, "symbol")}
          </div>
        )
      )}
      {useActionTabs && action === "set" && !skipCost && (
        <div className="cost-form-preview">
          仅覆盖该钱包当前数量，不计入买卖成本；日常加减仓请用「买入 / 卖出」。
        </div>
      )}
      {settlement.field}
      {showBuyCost && (
        <>
          <label className="check-field">
            <span>0 成本增股（分红再投 / 拆股送股 / 手动领息）</span>
            <input
              type="checkbox"
              checked={zeroCostYield}
              onChange={(e) => setZeroCostYield(e.target.checked)}
            />
          </label>
          {!zeroCostYield && (
            <>
              <div className="segmented">
                <button
                  type="button"
                  className={priceMode === "unit" ? "active" : ""}
                  onClick={() => setPriceMode("unit")}
                >
                  按成交单价
                </button>
                <button
                  type="button"
                  className={priceMode === "total" ? "active" : ""}
                  onClick={() => setPriceMode("total")}
                >
                  按实付总金额（含手续费）
                </button>
              </div>
              {priceMode === "unit" ? (
                <label>
                  <span>买入单价（{currency}，可选）</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={`填 ${currency} 成交单价自动更新均价；留空仅记数量`}
                    value={buyPrice}
                    onChange={(e) => setBuyPrice(e.target.value)}
                  />
                </label>
              ) : (
                <label>
                  <span>实付总金额（{currency}，含手续费/佣金）</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={`填本次实付 ${currency} 总额，自动反推均价`}
                    value={buyTotalInput}
                    onChange={(e) => setBuyTotalInput(e.target.value)}
                  />
                </label>
              )}
              {buyTotalScaled !== null && (
                <div className="cost-form-preview">
                  {priceMode === "total" && buyImpliedUnit
                    ? `折算单价：${formatCostScaled(parseDecimal(buyImpliedUnit), currency, { unitPrice: true })} · 总投入 ${formatCostScaled(buyTotalScaled, currency)}`
                    : `折算本次投入：${formatCostScaled(buyTotalScaled, currency)}`}
                </div>
              )}
              {!buyPriceValid && (
                <p role="alert" className="inline-error">
                  {priceMode === "total" ? "实付总金额" : "买入单价"}需为非负数字（最多 12 位小数）
                </p>
              )}
            </>
          )}
        </>
      )}
      {showSellCost && (
        <>
          <label className="check-field">
            <span>按卖出扣减成本（转钱包请用「划转」或取消勾选）</span>
            <input
              type="checkbox"
              checked={recordSell}
              onChange={(e) => setRecordSell(e.target.checked)}
            />
          </label>
          {recordSell && (
            <>
              <div className="segmented">
                <button
                  type="button"
                  className={priceMode === "unit" ? "active" : ""}
                  onClick={() => setPriceMode("unit")}
                >
                  按卖出单价
                </button>
                <button
                  type="button"
                  className={priceMode === "total" ? "active" : ""}
                  onClick={() => setPriceMode("total")}
                >
                  按实得总额（扣费后）
                </button>
              </div>
              {priceMode === "unit" ? (
                <label>
                  <span>卖出单价（{currency}，选填 · 用于算已实现盈亏）</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={`填 ${currency} 卖出单价计入已实现盈亏；留空仅扣减成本`}
                    value={sellPrice}
                    onChange={(e) => setSellPrice(e.target.value)}
                  />
                </label>
              ) : (
                <label>
                  <span>卖出实得总额（{currency}，选填 · 扣费后净额）</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={`填本次卖出实得 ${currency} 总额`}
                    value={sellTotalInput}
                    onChange={(e) => setSellTotalInput(e.target.value)}
                  />
                </label>
              )}
              {sellTotalScaled !== null && (
                <div className="cost-form-preview">
                  {priceMode === "total" && sellImpliedUnit
                    ? `折算卖出单价：${formatCostScaled(parseDecimal(sellImpliedUnit), currency, { unitPrice: true })} · 实得 ${formatCostScaled(sellTotalScaled, currency)}`
                    : `折算本次实得：${formatCostScaled(sellTotalScaled, currency)}`}
                </div>
              )}
              {!sellPriceValid && (
                <p role="alert" className="inline-error">
                  {priceMode === "total" ? "卖出实得总额" : "卖出单价"}需为非负数字（最多 12 位小数）
                </p>
              )}
            </>
          )}
        </>
      )}
      <label>
        <span>发生时间</span>
        <input
          type="datetime-local"
          required
          disabled={isLinkedTransfer}
          value={atLocal}
          onChange={(e) => {
            setAtLocal(e.target.value);
            setAtTouched(true);
          }}
        />
      </label>
      <label>
        <span>说明</span>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={!valid}>
          {saving ? "保存中…" : isTransfer ? "确认划转" : "记录"}
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
        {baseEntity && !isServerManaged && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              perform(remove(baseEntity).then(onCancel));
            }}
          >
            {baseEntity.data.transferPeerId ? "撤销关联的两笔流水" : "删除这条记录"}
          </button>
        )}
      </div>
    </form>
  );
}

function AssetEditForm({
  entity, locked,
  allowCurrencyEdit,
  onLocateAsset,
  onSaved,
  onCancel,
}: {
  entity: Entity;
  locked: boolean;
  allowCurrencyEdit: boolean;
  onLocateAsset?: (assetId: string) => void;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [baseAsset] = useState<Entity>(() => entity);
  const [name, setName] = useState(str(baseAsset, "name"));
  const [symbol, setSymbol] = useState(str(baseAsset, "symbol"));
  const [currency, setCurrency] = useState(costCurrencyOf(baseAsset));
  const [manualPrice, setManualPrice] = useState(str(baseAsset, "manualPrice"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const priceTrim = manualPrice.trim();
  const priceValid = !priceTrim || isValidUnsignedDecimal(priceTrim);
  const valid = name.trim().length > 0 && priceValid && !saving;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const next: Data = {
        ...baseAsset.data,
        name: name.trim(),
        symbol: symbol.trim(),
        ...(allowCurrencyEdit && currency !== costCurrencyOf(baseAsset) ? { currency } : {}),
      };
      if (priceTrim) {
        next.manualPrice = priceTrim;
      } else {
        delete next.manualPrice;
      }
      await saveEdit("asset", baseAsset.id, baseAsset.data, next);
      onSaved();
    } catch (e) {
      setError(translateTreasuryError(e, "保存失败"));
      setSaving(false);
    }
  }

  return (
    <form className="record-form" onSubmit={(e) => void submit(e)}>
      <label>
        <span>名称</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        <span>代码</span>
        <input disabled={locked} value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        {locked && <small>已有行情、成本或流水。更改代码或币种请新建标的，以保留原账。</small>}
      </label>
      {allowCurrencyEdit && baseAsset.data.kind !== "fiat" && (
        <label>
          <span>计价币种</span>
          <select disabled={locked} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCY_OPTIONS.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span>备用价格（人民币，无行情和历史价格时使用）</span>
        <input
          type="text"
          inputMode="decimal"
          value={manualPrice}
          onChange={(e) => setManualPrice(e.target.value)}
        />
      </label>
      {allowCurrencyEdit && (
        <TreasuryAssetTools asset={baseAsset} onLocateAsset={onLocateAsset} done={onSaved} />
      )}
      {!priceValid && (
        <p role="alert" className="inline-error">
          备用价格需为非负数字（最多 12 位小数）
        </p>
      )}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={!valid}>
          {saving ? "保存中…" : "保存"}
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="muted"
          onClick={() => perform(remove(baseAsset).then(() => onCancel()))}
        >
          移入回收站
        </button>
      </div>
    </form>
  );
}
