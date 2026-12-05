import React, { useEffect, useMemo, useState } from "react";
import "./treasury.css";
import { useEntities, put, putKey, remove, saveEdit, type AnyEntity as Entity, type Data } from "../data/entities.ts";
import { useQuotes, searchQuotes, fetchQuotes } from "../data/quotes.ts";
import { Heading, Panel, Empty, RecordForm, Stats, Chart, str, perform } from "../ui/shared.tsx";
import { useMobileDetail } from "../ui/mobile-detail.ts";
import { useReleaseChannel } from "./workspace-config.ts";
import { money } from "./finance-model.ts";
import {
  treasury,
  treasuryTrend,
  treasuryCosts,
  isCostOnlyEntry,
  parseDecimal,
  formatDecimal,
  holdingValueCents,
  type TreasuryCost,
} from "../../../../modules/treasury/index.ts";
import {
  buildCostHistory,
  costCurrencyOf,
  costCurvePoints,
  divideCostDecimal,
  formatCostScaled,
  formatReturnPct,
  formatSignedQty,
  fromLocalDateTimeValue,
  isValidLocalDateTime,
  isValidSignedDecimal,
  isValidUnsignedDecimal,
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
type Group = "crypto" | "stock" | "cny" | "external" | "accounts";
const groupNames: Record<Group, string> = {
  crypto: "加密资产",
  stock: "股票",
  cny: "人民币",
  external: "外部投资",
  accounts: "钱包与账户",
};
/** Exchange and brokerage wallets hold assets; 人民币 and 外部投资 wallets hold one balance. */
const isAccount = (w: Entity) => w.data.category === "crypto" || w.data.category === "stock";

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
const qty = (n: bigint | null | undefined) => (n === null || n === undefined ? "未知" : Number(formatDecimal(n)).toLocaleString("zh-CN", { maximumFractionDigits: 8 }));
const day = (iso: string) => new Date(iso).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
const pct = (n: number | undefined) =>
  n === undefined ? null : <span className={n >= 0 ? "up" : "down"}>{(n >= 0 ? "+" : "") + n.toFixed(2)}%</span>;

export function Treasury() {
  const { isBeta } = useReleaseChannel();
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
        assets,
        entries,
        actualQuantities: Object.fromEntries(
          Object.entries(report.assets).map(([id, total]) => [id, total.quantity]),
        ),
        livePrices: costLivePrices,
      }),
    [assets, entries, report.assets, costLivePrices],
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

  const [sel, setSel] = useState<Selection>({ kind: "all" });
  const [days, setDays] = useState("90");
  const [modal, setModal] = useState<
    | { kind: "wallet"; entity?: Entity; category: string }
    | { kind: "asset"; entity?: Entity }
    | { kind: "costBasis"; assetId: string }
    | { kind: "search" }
    | { kind: "entry"; walletId: string; assetId?: string; entity?: Entity }
    | null
  >(null);
  const close = () => setModal(null);
  useEffect(() => {
    if (!isBeta && modal?.kind === "costBasis") setModal(null);
  }, [isBeta, modal]);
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
  const assetsOf = (kind: AssetKind) => assets.filter((a) => a.data.kind === kind);
  const heldIn = (walletId: string) => assets.filter((a) => (report.assets[a.id]?.byWallet[walletId] ?? 0n) !== 0n);
  const walletsHolding = (assetId: string) => Object.values(report.assets[assetId]?.byWallet ?? {}).filter((q) => q !== 0n).length;
  const lastEntry = (walletId: string) =>
    entries
      .filter((e) => e.data.walletId === walletId && !isCostOnlyEntry(e) && !e.data.costSourceId)
      .reduce((at, e) => (str(e, "at") > at ? str(e, "at") : at), "");
  const sum = (values: (bigint | null | undefined)[]) => values.reduce<bigint>((n, v) => n + (v ?? 0n), 0n);
  const groupValue: Record<Group, bigint> = {
    crypto: sum(assetsOf("crypto").map((a) => report.assets[a.id]?.value)),
    stock: sum(assetsOf("stock").map((a) => report.assets[a.id]?.value)),
    cny: sum(plain.filter((w) => w.data.category === "cny").map((w) => report.wallets[w.id]?.value)),
    external: sum(plain.filter((w) => w.data.category === "external").map((w) => report.wallets[w.id]?.value)),
    accounts: sum(accounts.map((w) => report.wallets[w.id]?.value)),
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
      if (sel.key === "crypto" || sel.key === "stock") {
        const list = assetsOf(sel.key);
        return { name, unit: unitOfAll(list), filter: (e: Entity) => list.some((a) => a.id === e.data.assetId), wallets, assets: list };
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
  const toUnit = (cents: bigint) => Number(cents) / 100 / (scope.unit.rate ?? 1);
  const points = useMemo(() => treasuryTrend(scoped.points, from).map((p) => ({
    x: p.at, y: p.value === null ? null : toUnit(p.value),
  })), [scoped.points, from, scope.unit.rate]);
  const firstPoint = points[0]?.y, lastPoint = points.at(-1)?.y;
  const change = points.length > 1 && firstPoint != null && lastPoint != null ? lastPoint - firstPoint : null;
  const flow = entries
    .filter((e) => !isCostOnlyEntry(e) && !e.data.costSourceId && scope.filter(e))
    .sort((a, b) => str(b, "at").localeCompare(str(a, "at")));
  const walletName = (id: unknown) => str(wallets.find((w) => w.id === id), "name", "已删除钱包");
  const assetOf = (id: unknown) => assets.find((a) => a.id === id);

  const selectedAsset = sel.kind === "asset" ? assets.find((a) => a.id === sel.id) : undefined;
  const selectedWallet = sel.kind === "wallet" ? wallets.find((w) => w.id === sel.id) : undefined;

  const mobileDetail = useMobileDetail(scope.name);
  const selectScope = (next: Selection) => {
    setSel(next);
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
          {key === "accounts" ? "" : ` · 占 ${share(groupValue[key]).toFixed(1)}%`}
        </small>
      </span>
      <strong className="mono">{show(groupValue[key], unit)}</strong>
      {key !== "accounts" && <i className="share" style={{ "--value": share(groupValue[key]) / 100 } as React.CSSProperties} />}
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
        <button onClick={() => setModal({ kind: "wallet", category: "cny" })}>＋ 人民币钱包</button>
        <button onClick={() => setModal({ kind: "wallet", category: "crypto" })}>＋ 交易所 / 券商</button>
        <button className="primary" onClick={() => setModal({ kind: "search" })}>
          ＋ 添加标的
        </button>
      </Heading>
      )}
      <div className="columns treasury">
        {mobileDetail.showList && (
        <Panel className="flush asset-tree" title="资产结构">
          <button className={"asset-root" + (sel.kind === "all" ? " selected" : "")} onClick={() => selectScope({ kind: "all" })}>
            <span>全部资产 · 折合人民币</span>
            <strong>{money(report.total)}</strong>
          </button>
          {(["crypto", "stock"] as const).map((kind) => {
            const list = assetsOf(kind);
            return (
              <section key={kind} className="asset-group">
                {groupHeader(kind, `${list.length} 个标的`, unitOfAll(list))}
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
                      {quoteOf(a) && <> · {pct(quoteOf(a)!.changePercent)}</>}
                      {isBeta && cost?.averageCost != null && (
                        <> · 均价 {formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}</>
                      )}
                      {isBeta && cost?.status === "unreconciled" && <> · <span className="cost-warn">待核对</span></>}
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
            if (!list.length) return null;
            return (
              <section key={category} className="asset-group">
                {groupHeader(category, `${list.length} 个钱包`)}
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
              <strong>{show(scoped.total, scope.unit)}</strong>
              {scope.unit.currency !== "CNY" && <span className="pill">≈ {money(scoped.total)}</span>}
              {scoped.unknown > 0 && <span className="pill">{scoped.unknown} 项估值未知</span>}
            </div>
            <div className="hero-side">
              <span>{days === "all" ? "全部时间" : "近 " + days + " 天"}变化</span>
              <strong className={change === null ? "" : change >= 0 ? "up" : "down"}>
                {change === null
                  ? "—"
                  : (change >= 0 ? "+" : "−") +
                    sign(scope.unit.currency) +
                    Math.abs(change).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
              <small>含数量、价格与汇率变化，不等同投资收益</small>
            </div>
          </section>
          <Panel
            title="资产变化"
            aside={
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
            }
          >
            <Chart label={scope.name + "变化"} unit={" " + scope.unit.currency} points={points} />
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
              {isBeta && costs[selectedAsset.id] && (
                <AssetCostPanel
                  asset={selectedAsset}
                  cost={costs[selectedAsset.id]}
                  entries={entries}
                  quote={quoteOf(selectedAsset)}
                  onCalibrate={() => setModal({ kind: "costBasis", assetId: selectedAsset.id })}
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
              {flow.slice(0, 200).map((e) => {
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
                  if (!isBeta || !a || e.data.mode !== "delta") return "";
                  const currency = costCurrencyOf(a);
                  if (e.data.costKind === "buy") {
                    const amt = parseDecimal(str(e, "costAmount"));
                    return amt !== null ? ` · 买入成本 ${formatCostScaled(amt, currency)}` : "";
                  }
                  if (e.data.costKind === "sell") return " · 按原均价扣减成本";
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
                      {new Date(str(e, "at")).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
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
              {!flow.length && <Empty text="还没有记录变化" />}
            </div>
          </Panel>
        </div>
        )}
      </div>

      {modal && (modal.kind !== "costBasis" || isBeta) && (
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
                  defaults={{ name: "", category: "crypto", currency: "CNY" }}
                  fields={[
                    { key: "name", label: "名称（如 币安、OKX、冷钱包、富途）", required: true },
                    { key: "category", label: "主要持有", type: "select", options: [["crypto", "加密资产"], ["stock", "股票"]] },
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
                onSaved={close}
                onCancel={close}
              />
            )}
            {modal.kind === "search" && (
              <AssetSearch
                existing={assets.map((a) => str(a, "quoteId"))}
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
                onManual={async (name, kind) => {
                  const id = await put("asset", { name, kind, order: assets.length });
                  setSel({ kind: "asset", id });
                  close();
                }}
              />
            )}
            {modal.kind === "costBasis" && isBeta && (() => {
              const target = assets.find((a) => a.id === modal.assetId);
              return target ? (
                <CostBasisModal
                  asset={target}
                  actualQuantity={report.assets[target.id]?.quantity ?? 0n}
                  onSaved={close}
                  onCancel={close}
                />
              ) : null;
            })()}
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
                showCostFields={isBeta}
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
  const others = accounts.filter((w) => (total?.byWallet[w.id] ?? 0n) === 0n);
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
          <select
            value=""
            onChange={(e) => (e.target.value === "new" ? onNewAccount() : e.target.value && onRecord(e.target.value))}
            aria-label="在钱包中添加"
          >
            <option value="">＋ 在钱包中添加…</option>
            {others.map((w) => (
              <option key={w.id} value={w.id}>
                {str(w, "name")}
              </option>
            ))}
            <option value="new">新的交易所 / 钱包…</option>
          </select>
        </span>
      }
    >
      <Stats
        items={[
          ["总数量", `${qty(total?.quantity)} ${symbol}`],
          [
            quoteStatus ?? "价格",
            quote
              ? sign(quote.currency) +
                Number(quote.price).toLocaleString("zh-CN", { maximumFractionDigits: Number(quote.price) < 1 ? 6 : 2 }) +
                (quote.changePercent !== undefined ? `  ${quote.changePercent >= 0 ? "+" : ""}${quote.changePercent.toFixed(2)}%` : "")
              : priceCents !== null
                ? show(priceCents) + "（最近记录）"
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
  existing,
  onAdd,
  onManual,
}: {
  existing: string[];
  onAdd: (match: QuoteMatch) => void;
  onManual: (name: string, kind: AssetKind) => void;
}) {
  const [kind, setKind] = useState<AssetKind>("stock");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<QuoteMatch[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(event: React.FormEvent) {
    event.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError("");
    try {
      setResults(await searchQuotes(q.trim(), kind));
    } catch {
      setError("行情服务暂时不可用，可以先手动添加。");
    }
    setBusy(false);
  }
  return (
    <form className="asset-search" onSubmit={run}>
      <div className="segmented">
        {(
          [
            ["stock", "股票 / 基金"],
            ["crypto", "加密货币"],
          ] as [AssetKind, string][]
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={kind === key ? "active" : ""}
            onClick={() => {
              setKind(key);
              setResults(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>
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
            const added = existing.includes(r.quoteId);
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
        <button type="button" className="ghost" onClick={() => onManual(q.trim(), kind)}>
          找不到？手动添加「{q.trim()}」，自己填价格
        </button>
      )}
    </form>
  );
}

function AssetCostPanel({
  asset,
  cost,
  entries,
  quote,
  onCalibrate,
}: {
  asset: Entity;
  cost: TreasuryCost;
  entries: Entity[];
  quote: Quote | undefined;
  onCalibrate: () => void;
}) {
  const [showAllHistory, setShowAllHistory] = useState(false);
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
  const history = useMemo(
    () => buildCostHistory(asset, entries, cost.currency),
    [asset, entries, cost.currency],
  );
  const matchingQuote = quote && quote.currency === cost.currency ? quote : undefined;

  const statusText =
    cost.status === "reconciled"
      ? "已核对"
      : cost.status === "unreconciled"
        ? "待核对"
        : "未设置基线";
  const pnlClass =
    cost.unrealizedPnl === null
      ? ""
      : cost.unrealizedPnl >= 0n
        ? "up"
        : "down";
  const retClass =
    cost.unrealizedReturnPct === null
      ? ""
      : cost.unrealizedReturnPct >= 0n
        ? "up"
        : "down";

  const visibleHistory = showAllHistory ? history : history.slice(0, 8);

  return (
    <Panel
      title={`成本与均价（${cost.currency}）`}
      aside={
        <span className="row-tools">
          <span className={`cost-status-pill ${cost.status}`}>{statusText}</span>
          <button onClick={onCalibrate}>
            {cost.hasCost ? "校准基线" : "设置基线"}
          </button>
        </span>
      }
    >
      {!cost.hasCost ? (
        <div className="cost-empty-cta">
          <span>
            按标的本币（{cost.currency}）记录平均成本。设置起点持仓与均价后，手动买入与自动定投将滚动更新均价并绘制曲线。
          </span>
          <button className="primary" onClick={onCalibrate}>
            设置成本基线
          </button>
        </div>
      ) : (
        <>
          {cost.status === "unreconciled" && (
            <div className="cost-alert" role="status">
              成本待核对：已记录成本覆盖 {qty(cost.coveredQuantity)} {symbol}，当前实际持仓{" "}
              {qty(cost.actualQuantity)} {symbol}（差 {formatSignedQty(cost.unreconciledDelta)}{" "}
              {symbol}）。若存在漏拉定投、手动转入或历史变动，请先核对后再校准基线，系统不会将其按零成本摊薄。
            </div>
          )}

          <div className="cost-metrics">
            <div>
              <small>当前均价（{cost.currency}）</small>
              <strong>
                {cost.averageCost === null
                  ? "已清仓"
                  : formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}
              </strong>
            </div>
            <div>
              <small>累计投入</small>
              <strong>{formatCostScaled(cost.totalCost, cost.currency)}</strong>
            </div>
            <div>
              <small>持仓浮盈亏</small>
              <strong className={pnlClass}>
                {formatCostScaled(cost.unrealizedPnl, cost.currency, { signed: true })}
              </strong>
            </div>
            <div>
              <small>收益率</small>
              <strong className={retClass}>{formatReturnPct(cost.unrealizedReturnPct)}</strong>
            </div>
          </div>

          <div className="cost-curve-box">
            {cost.points.length >= 2 && validCurveCount >= 1 ? (
              <>
                <div className="cost-curve-head">
                  <span>当前均价曲线（{cost.currency}）</span>
                  {matchingQuote && (
                    <span className="mono">
                      现价 {sign(matchingQuote.currency)}
                      {Number(matchingQuote.price).toLocaleString("zh-CN", {
                        maximumFractionDigits: Number(matchingQuote.price) < 1 ? 6 : 2,
                      })}
                    </span>
                  )}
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
                  ? `已记录起点均价 ${formatCostScaled(cost.averageCost, cost.currency, { unitPrice: true })}，后续买入或定投后将自动绘制均价曲线。`
                  : "当前持仓已清仓；下次买入或设置基线后重新开始计算均价曲线。"}
              </div>
            )}
          </div>

          {history.length > 0 && (
            <div className="cost-history">
              <div className="cost-history-title">成本明细（只读）</div>
              <div className="dense-list">
                {visibleHistory.map((item) => (
                  <div key={item.id}>
                    <span className="mono when">
                      {new Date(item.at).toLocaleString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="row-main">
                      <strong>
                        {item.title}
                        {item.badge && <span className="cost-tag">{item.badge}</span>}
                      </strong>
                      <small>{item.subtitle}</small>
                    </span>
                    <strong className="mono">{item.amountText}</strong>
                  </div>
                ))}
              </div>
              {history.length > 8 && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setShowAllHistory((v) => !v)}
                >
                  {showAllHistory ? "收起明细" : `展开全部 ${history.length} 条`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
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
    <form className="record-form" onSubmit={(e) => void submit(e)}>
      <label>
        <span>当前平均成本（{draft.currency}）</span>
        <input
          autoFocus
          type="text"
          inputMode="decimal"
          required
          placeholder={`输入 ${draft.currency} 均价，如 85000`}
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
          折算总投入：{formatCostScaled(draft.totalScaled, draft.currency)}（仅统计该时间点之后的买入与收益）
        </div>
      )}
      <label>
        <span>基准时间</span>
        <input
          type="datetime-local"
          required
          value={draft.atLocal}
          onChange={(e) => draft.onChangeAtLocal(e.target.value)}
        />
      </label>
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
  const initialCostAmount = initialCostKind === "buy" ? str(baseEntity, "costAmount") : "";
  const initialCostQuantity = baseEntity ? str(baseEntity, "costQuantity") : "";
  const initialBuyPrice =
    initialCostKind === "buy"
      ? divideCostDecimal(initialCostAmount, initialCostQuantity || initialQtyStr)
      : "";

  const [walletId, setWalletId] = useState(
    baseEntity ? str(baseEntity, "walletId") : initialWalletId,
  );
  const [assetId, setAssetId] = useState(initialAssetIdVal);
  const wallet = wallets.find((w) => w.id === walletId);
  const accountMode = wallet ? isAccount(wallet) : false;

  const [mode, setMode] = useState<"set" | "delta">(() => {
    if (baseEntity) return baseEntity.data.mode === "delta" ? "delta" : "set";
    if (initialAssetId) return "set";
    return entries.some((e) => e.data.walletId === initialWalletId && !isCostOnlyEntry(e)) ? "delta" : "set";
  });
  const [quantity, setQuantity] = useState(() => {
    if (baseEntity) return initialQtyStr;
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
  const [buyPrice, setBuyPrice] = useState(initialBuyPrice);
  const [recordSell, setRecordSell] = useState(() => initialCostKind === "sell");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const selectedAsset = assets.find((a) => a.id === assetId);
  const currency = selectedAsset ? costCurrencyOf(selectedAsset) : "USD";
  const qtyNormalized = normalizeSignedDecimal(quantity);
  const qtyValid = isValidSignedDecimal(qtyNormalized);
  const parsedQty = qtyValid ? parseDecimal(qtyNormalized) : null;
  const sameEntryQty =
    parsedQty !== null && initialQtyScaled !== null && parsedQty === initialQtyScaled;
  const showBuyCost =
    showCostFields && accountMode && mode === "delta" && Boolean(selectedAsset) && parsedQty !== null && parsedQty > 0n;
  const showSellCost =
    showCostFields && accountMode && mode === "delta" && Boolean(selectedAsset) && parsedQty !== null && parsedQty < 0n;
  const buyPriceTrim = buyPrice.trim();
  const preserveCostQuantity =
    Boolean(baseEntity) &&
    assetId === initialAssetIdVal &&
    sameEntryQty &&
    Boolean(initialCostQuantity);
  const effectiveBuyQty =
    preserveCostQuantity && initialCostKind === "buy" ? initialCostQuantity : qtyNormalized;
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
  const buyPriceValid =
    !showBuyCost || !buyPriceTrim || (isValidUnsignedDecimal(buyPriceTrim) && buyTotalStr !== null);
  const buyTotalScaled = buyTotalStr ? parseDecimal(buyTotalStr) : null;
  const atValid = !atTouched || isValidLocalDateTime(atLocal);
  const isServerManaged = Boolean(baseEntity?.data.costSourceId);

  const valid =
    !isServerManaged &&
    Boolean(walletId) &&
    (!accountMode || Boolean(assetId)) &&
    qtyValid &&
    parsedQty !== null &&
    buyPriceValid &&
    atValid &&
    !saving;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const data: Data = baseEntity ? { ...baseEntity.data } : {};
      data.walletId = walletId;
      if (accountMode && assetId) {
        data.assetId = assetId;
      } else {
        delete data.assetId;
      }
      data.mode = mode;
      data.quantity = qtyNormalized;
      data.at = atTouched ? fromLocalDateTimeValue(atLocal) : exactAtIso;
      if (reason.trim()) {
        data.reason = reason.trim();
      } else {
        delete data.reason;
      }

      // Preserve CNY valuation snapshot for newly created account entries; never carry old asset's snapshot across asset switches.
      if (!baseEntity && accountMode && assetId && report.assets[assetId]?.price != null) {
        data.unitPrice = formatDecimal(report.assets[assetId].price!, 12);
        data.exchangeRate = "1";
      } else if (baseEntity && assetId !== initialAssetIdVal) {
        delete data.unitPrice;
        delete data.exchangeRate;
      }

      // Set or clear manual cost metadata strictly matching server validation rules.
      if (showCostFields) {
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
          if (preserveCostQuantity && initialCostKind === "sell") {
            data.costQuantity = initialCostQuantity;
          }
        }
      } else {
        const keepHiddenCost =
          Boolean(baseEntity) &&
          accountMode &&
          mode === "delta" &&
          assetId === initialAssetIdVal &&
          sameEntryQty &&
          ((initialCostKind === "buy" && parsedQty !== null && parsedQty > 0n && Boolean(initialCostAmount)) ||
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
        await put("walletEntry", data);
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
      setSaving(false);
    }
  }

  return (
    <form className="record-form" onSubmit={(e) => void submit(e)}>
      {accountMode && (
        <>
          <label>
            <span>钱包 / 账户</span>
            <select value={walletId} onChange={(e) => setWalletId(e.target.value)}>
              {accounts.map((w) => (
                <option key={w.id} value={w.id}>
                  {str(w, "name")}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>标的</span>
            <select
              required
              value={assetId}
              onChange={(e) => {
                setAssetId(e.target.value);
                setBuyPrice("");
              }}
            >
              <option value="">请选择标的</option>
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
      <label>
        <span>记录方式</span>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value === "delta" ? "delta" : "set")}
        >
          <option value="set">直接设定数量</option>
          <option value="delta">增加 / 减少（负数）</option>
        </select>
      </label>
      <label>
        <span>数量</span>
        <input
          type="text"
          inputMode="decimal"
          required
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </label>
      {showBuyCost && (
        <>
          <label>
            <span>买入均价（{currency}，可选）</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder={`填 ${currency} 成交单价自动更新均价；留空仅记数量`}
              value={buyPrice}
              onChange={(e) => setBuyPrice(e.target.value)}
            />
          </label>
          {buyTotalScaled !== null && (
            <div className="cost-form-preview">
              折算本次投入：{formatCostScaled(buyTotalScaled, currency)}
            </div>
          )}
          {!buyPriceValid && (
            <p role="alert" className="inline-error">
              买入均价需为非负数字（最多 12 位小数）
            </p>
          )}
        </>
      )}
      {showSellCost && (
        <label className="check-field">
          <span>按卖出处理（同比例扣减成本；转钱包请不勾选）</span>
          <input
            type="checkbox"
            checked={recordSell}
            onChange={(e) => setRecordSell(e.target.checked)}
          />
        </label>
      )}
      <label>
        <span>发生时间</span>
        <input
          type="datetime-local"
          required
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
          {saving ? "保存中…" : "记录"}
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
        {baseEntity && !isServerManaged && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              perform(remove(baseEntity));
              onCancel();
            }}
          >
            删除这条记录
          </button>
        )}
      </div>
    </form>
  );
}

function AssetEditForm({
  entity,
  onSaved,
  onCancel,
}: {
  entity: Entity;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [baseAsset] = useState<Entity>(() => entity);
  const [name, setName] = useState(str(baseAsset, "name"));
  const [symbol, setSymbol] = useState(str(baseAsset, "symbol"));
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
      };
      if (priceTrim) {
        next.manualPrice = priceTrim;
      } else {
        delete next.manualPrice;
      }
      await saveEdit("asset", baseAsset.id, baseAsset.data, next);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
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
        <input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
      </label>
      <label>
        <span>备用价格（人民币，行情不可用时使用）</span>
        <input
          type="text"
          inputMode="decimal"
          value={manualPrice}
          onChange={(e) => setManualPrice(e.target.value)}
        />
      </label>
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
