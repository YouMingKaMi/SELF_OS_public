import React, { useMemo, useState } from "react";
import { enqueueTogether, put, type AnyEntity, type Data } from "../data/entities.ts";
import { translateTreasuryError } from "../data/treasury-connections.ts";
import { formatDecimal, parseDecimal, treasury } from "../../../../modules/treasury/index.ts";

type Input = {
  accounts: AnyEntity[];
  assets: AnyEntity[];
  entries: AnyEntity[];
  walletId: string;
  assetId: string;
  currency: string;
  enabled: boolean;
  sell: boolean;
  amount: string | null;
};

export function useSettlement({
  accounts,
  assets,
  entries,
  walletId,
  assetId,
  currency,
  enabled,
  sell,
  amount,
}: Input) {
  const [choice, setChoice] = useState({ key: "", value: "" });
  const wallet = accounts.find((a) => a.id === walletId);
  const asset = assets.find((a) => a.id === assetId);
  const key = [walletId, assetId, sell, currency].join("/");
  const value = !enabled
    ? "external"
    : choice.key === key
      ? choice.value
      : wallet?.data.syncAccount
        ? "supplement"
        : "external";
  const pure = value === "supplement";
  const cash = assets.filter(
    (a) =>
      a.id !== assetId &&
      (a.data.kind === "fiat"
        ? a.data.currency === currency && a.data.symbol === currency
        : a.data.kind === "crypto" &&
          currency === "USD" &&
          ["USDT", "USDC"].includes(String(a.data.symbol))),
  );
  const selected = cash.find((a) => a.id === value);
  const symbol = String(asset?.data.symbol ?? "").toUpperCase();
  const auto =
    Array.isArray(wallet?.data.syncScope) &&
    wallet.data.syncScope.some((s) => s === "spot:" + symbol || s === "cost:" + symbol);

  // Detect live wallet entry changes while this form is open so the user re-checks balances.
  const walletFingerprint = useMemo(() => {
    const relevant = entries.filter((e) => e.data.walletId === walletId);
    const versions = relevant.reduce((sum, e) => sum + e.version, 0);
    const latest = relevant.reduce((max, e) => (e.updatedAt > max ? e.updatedAt : max), "");
    return `${walletId}:${relevant.length}:${versions}:${latest}`;
  }, [entries, walletId]);
  const [checkedSnap, setCheckedSnap] = useState({ walletId, fp: walletFingerprint });
  const effectiveCheckedFp = checkedSnap.walletId === walletId ? checkedSnap.fp : walletFingerprint;
  const balancesChanged = enabled && value !== "external" && effectiveCheckedFp !== walletFingerprint;

  const field = enabled && (
    <label>
      <span>{sell ? "实收去向" : "付款来源"}</span>
      <select value={value} onChange={(e) => setChoice({ key, value: e.target.value })}>
        <option value="external">账外资金 · 仅改变此标的</option>
        <option value="supplement">余额已同步 · 只补成本</option>
        {cash.map((a) => (
          <option key={a.id} value={a.id}>
            本钱包 · {String(a.data.name)}（{String(a.data.symbol)}）
          </option>
        ))}
      </select>
      {pure && (
        <small>
          填写实际成交时间和净数量，余额保持不变。{auto && "已开启自动追踪，请先确认没有重复成交。"}
        </small>
      )}
      {selected && (
        <small>
          同时{sell ? "增加" : "扣减"} {amount || "待填总额"} {String(selected.data.symbol)}
          {selected.data.kind === "crypto" && "（按 1 美元计）"}，以后撤销也会同时处理。
        </small>
      )}
      {balancesChanged && (
        <div className="settlement-stale-note" role="status">
          <span>该钱包余额或流水刚有变动，提交前请重新核对数量与时间。</span>
          <button
            type="button"
            onClick={() => setCheckedSnap({ walletId, fp: walletFingerprint })}
          >
            已重新核对
          </button>
        </div>
      )}
    </label>
  );

  async function create(data: Data) {
    if (!enabled || value === "external") {
      try {
        return await put("walletEntry", data);
      } catch (err) {
        throw Error(translateTreasuryError(err, "记录保存失败，请核对后重试。"));
      }
    }
    if (balancesChanged) {
      throw Error("该钱包余额刚刚更新，请先核对两侧最新余额并点击「已重新核对」再提交。");
    }
    const at = String(data.at);
    const qty = parseDecimal(String(data.quantity));
    if (!qty || !data.costKind) throw Error("请填写成交数量及买入实付或选中卖出。");
    if (pure) {
      const basis = Date.parse(String(asset?.data.costBasisAt));
      if (
        Date.parse(at) < basis ||
        (Date.parse(at) === basis && parseDecimal(String(asset?.data.costBasisQuantity)))
      ) {
        throw Error(translateTreasuryError("BEFORE_COST_BASIS"));
      }
      if (
        entries.some(
          (e) =>
            e.data.assetId === assetId &&
            e.data.walletId === walletId &&
            e.data.costKind === data.costKind &&
            Date.parse(String(e.data.at)) === Date.parse(at) &&
            parseDecimal(String(e.data.costQuantity ?? e.data.quantity).replace(/^-/, "")) ===
              (qty < 0n ? -qty : qty),
        )
      ) {
        throw Error(translateTreasuryError("DUPLICATE_COST_ENTRY"));
      }
      const supplement: Data = {
        ...data,
        quantity: "0",
        costQuantity: formatDecimal(qty < 0n ? -qty : qty, 12),
      };
      delete supplement.unitPrice;
      delete supplement.exchangeRate;
      try {
        return await put("walletEntry", supplement);
      } catch (err) {
        throw Error(translateTreasuryError(err, "补记成本失败，请核对起算时间与重复项。"));
      }
    }
    const total = parseDecimal(String(data.costAmount));
    if (!selected || !total || total <= 0n) throw Error("联动结算需要填写实付或实收总额。");
    if (
      entries.some(
        (e) =>
          e.data.walletId === walletId &&
          [assetId, value].includes(String(e.data.assetId)) &&
          e.data.mode === "set" &&
          Date.parse(String(e.data.at)) >= Date.parse(at),
      )
    ) {
      throw Error(translateTreasuryError("TRANSFER_BEFORE_BALANCE"));
    }
    const debitAssetId = sell ? assetId : value;
    const debitDelta = sell ? qty : -total;
    const debitAsset = assets.find((a) => a.id === debitAssetId);
    const candidateId = "__settlement_debit_check__";
    const candidateAtMs = Date.parse(at);
    const scopedEntries = entries.filter(
      (e) => !e.deleted && e.data.walletId === walletId && e.data.assetId === debitAssetId,
    );
    const candidateRow: AnyEntity = {
      id: candidateId,
      type: "walletEntry",
      version: 1,
      deleted: false,
      updatedAt: at,
      data: {
        walletId,
        assetId: debitAssetId,
        mode: "delta",
        quantity: formatDecimal(debitDelta, 12),
        at,
      },
    };
    const simulated = treasury({
      wallets: wallet ? [wallet] : accounts,
      assets: debitAsset ? [debitAsset] : assets,
      entries: [...scopedEntries, candidateRow],
    });
    let nextSetAt = Infinity;
    for (const e of scopedEntries) {
      if (e.data.mode !== "set") continue;
      const t = Date.parse(String(e.data.at));
      if (Number.isFinite(t) && t > candidateAtMs) nextSetAt = Math.min(nextSetAt, t);
    }
    const candidateChange = simulated.entryChanges[candidateId];
    if (!candidateChange || candidateChange.after < 0n) {
      throw Error(translateTreasuryError("INSUFFICIENT_TREASURY_BALANCE"));
    }
    const causesLaterOverdraft = scopedEntries.some((e) => {
      const t = Date.parse(String(e.data.at));
      if (!Number.isFinite(t) || t < candidateAtMs || t >= nextSetAt) return false;
      const change = simulated.entryChanges[e.id];
      return Boolean(change && change.after < 0n);
    });
    if (causesLaterOverdraft) {
      throw Error(translateTreasuryError("INSUFFICIENT_TREASURY_BALANCE"));
    }
    const tradeId = crypto.randomUUID();
    const cashId = crypto.randomUUID();
    try {
      await enqueueTogether([
        { type: "walletEntry", action: "put", id: tradeId, data: { ...data, transferPeerId: cashId } },
        {
          type: "walletEntry",
          action: "put",
          id: cashId,
          data: {
            walletId,
            assetId: value,
            mode: "delta",
            quantity: formatDecimal(sell ? total : -total, 12),
            transferPeerId: tradeId,
            at,
            reason: (sell ? "卖出收款 · " : "买入付款 · ") + String(asset?.data.name),
          },
        },
      ]);
    } catch (err) {
      throw Error(translateTreasuryError(err, "联动结算写入失败，请刷新核对两侧余额。"));
    }
  }
  return { field, pure, create };
}
