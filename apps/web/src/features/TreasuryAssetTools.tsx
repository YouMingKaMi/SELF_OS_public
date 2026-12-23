import React, { useMemo, useState } from "react";
import type { QuoteMatch } from "../../../../packages/contracts/quotes.ts";
import { maxBatchCommands } from "../../../../packages/contracts/command-batch.ts";
import {
  useEntities,
  enqueueTogether,
  saveEdit,
  put,
  synchronize,
  type AnyEntity,
} from "../data/entities.ts";
import { searchQuotes } from "../data/quotes.ts";
import { translateTreasuryError } from "../data/treasury-connections.ts";
import { str } from "../ui/shared.tsx";
import {
  costCurrencyOf,
  fromLocalDateTimeValue,
  isValidLocalDateTime,
  isValidUnsignedDecimal,
  toLocalDateTimeValue,
} from "./treasury-cost-ui.ts";

export function matchesSymbol(asset: AnyEntity, kind: string, symbol: string) {
  return (
    asset.data.kind === kind &&
    !!symbol.trim() &&
    str(asset, "symbol").trim().toUpperCase() === symbol.trim().toUpperCase()
  );
}

export function TreasuryAssetTools({
  asset,
  done,
  onLocateAsset,
}: {
  asset: AnyEntity;
  done: () => void;
  onLocateAsset?: (assetId: string) => void;
}) {
  const { entities } = useEntities("asset", "walletEntry", "assetPrice");
  const liveAsset = entities.find((e) => e.type === "asset" && e.id === asset.id) ?? asset;
  const others = useMemo(
    () => entities.filter((e) => e.type === "asset" && e.id !== liveAsset.id),
    [entities, liveAsset.id],
  );
  const source = useMemo(
    () => entities.filter((e) => e.data.assetId === liveAsset.id),
    [entities, liveAsset.id],
  );

  // Detect live data changes while this drawer is open so user re-verifies before binding/merging.
  const dataFingerprint = useMemo(
    () =>
      [
        liveAsset.version,
        liveAsset.data.quoteId ?? "",
        liveAsset.data.symbol ?? "",
        liveAsset.data.costBasisAt ?? "",
        source.length,
        source.reduce((n, r) => n + r.version, 0),
        others.length,
      ].join(":"),
    [liveAsset, source, others],
  );
  const [checkedFingerprint, setCheckedFingerprint] = useState(dataFingerprint);
  const dataChanged = checkedFingerprint !== dataFingerprint;

  const symbol = str(liveAsset, "symbol");
  const kind = liveAsset.data.kind;
  const currency = costCurrencyOf(liveAsset);
  const [query, setQuery] = useState(symbol || str(liveAsset, "name"));
  const [choices, setChoices] = useState<QuoteMatch[]>([]);
  const [price, setPrice] = useState("");
  const [at, setAt] = useState(() => toLocalDateTimeValue(new Date().toISOString()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflictAssetId, setConflictAssetId] = useState<string | null>(null);

  const duplicates = useMemo(
    () =>
      others.filter(
        (e) =>
          e.data.kind === kind &&
          (symbol
            ? matchesSymbol(e, String(kind), symbol)
            : str(e, "symbol") &&
              str(e, "symbol").toUpperCase() === str(liveAsset, "name").trim().toUpperCase()),
      ),
    [others, kind, symbol, liveAsset],
  );

  function acknowledgeChange() {
    setCheckedFingerprint(dataFingerprint);
    setChoices([]);
    setError("");
    setConflictAssetId(null);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setConflictAssetId(null);
    try {
      await action();
    } catch (err) {
      setError(translateTreasuryError(err, "操作失败，请核对后重试。"));
    } finally {
      setBusy(false);
    }
  }

  async function find() {
    if (kind !== "stock" && kind !== "crypto") return;
    const results = await searchQuotes(query.trim(), kind);
    const eligible = results.filter(
      (r) =>
        r.kind === kind &&
        r.currency === currency &&
        (!symbol || matchesSymbol(liveAsset, r.kind, r.symbol)),
    );
    setChoices(eligible);
    if (!eligible.length) {
      throw Error(`没有匹配代码和 ${currency} 计价币种的行情，请核对市场、代码与币种。`);
    }
  }

  async function bind(r: QuoteMatch) {
    if (dataChanged) {
      throw Error("标的或流水刚有更新，请先点击「重新核对」再确认绑定。");
    }
    const existing = others.find(
      (e) => e.data.quoteId === r.quoteId || matchesSymbol(e, r.kind, r.symbol),
    );
    if (existing) {
      setConflictAssetId(existing.id);
      void synchronize();
      throw Error(
        `已存在相同代码或行情的标的「${str(existing, "name")}」（${str(existing, "symbol") || r.symbol}），请先定位核对重复标的。`,
      );
    }
    if (
      !confirm(
        `确认补绑行情？\n\n标的：${str(liveAsset, "name")}\n目标行情：${r.name}\n市场：${r.market} · 代码：${r.symbol} · 计价币种：${r.currency}\n\n历史流水与原估值保持不变。`,
      )
    ) {
      return;
    }
    await saveEdit("asset", liveAsset.id, liveAsset.data, {
      ...liveAsset.data,
      quoteId: r.quoteId,
      symbol: r.symbol,
    });
    done();
  }

  async function observe() {
    const trimmedPrice = price.trim();
    if (!isValidUnsignedDecimal(trimmedPrice)) {
      throw Error("请填写有效的人民币单价（非负数字，最多 12 位小数）。");
    }
    if (!at.trim() || !isValidLocalDateTime(at)) {
      throw Error("请填写明确的价格日期与时间。");
    }
    const iso = fromLocalDateTimeValue(at);
    const whenMs = Date.parse(iso);
    if (!Number.isFinite(whenMs) || whenMs > Date.now()) {
      throw Error("价格时间无效或晚于当前时间，禁止录入未来价格。");
    }
    if (source.some((e) => e.type === "assetPrice" && Date.parse(str(e, "at")) === whenMs)) {
      throw Error("该标的在同一时刻已有价格记录，请错开时间或修改原记录。");
    }
    await put("assetPrice", { assetId: liveAsset.id, at: iso, price: trimmedPrice });
    done();
  }

  async function merge(target: AnyEntity) {
    if (dataChanged) {
      throw Error("标的或流水刚有更新，请先点击「重新核对」再确认合并。");
    }
    const dest = entities.filter((e) => e.data.assetId === target.id);
    if (
      costCurrencyOf(target) !== currency ||
      liveAsset.data.costBasisAt ||
      target.data.costBasisAt ||
      (liveAsset.data.quoteId && liveAsset.data.quoteId !== target.data.quoteId) ||
      [...dest, ...source].some((e) => e.data.costKind || e.data.transferPeerId) ||
      source.some((s) =>
        dest.some((d) =>
          s.data.walletId ? d.data.walletId === s.data.walletId : d.data.at === s.data.at,
        ),
      ) ||
      source.length + 2 > maxBatchCommands
    ) {
      throw Error("币种、行情、成本、关联流水、钱包重叠或时间存在冲突（或记录超限），已保留两个标的。");
    }
    const entryCount = source.filter((e) => e.type === "walletEntry").length;
    const priceCount = source.filter((e) => e.type === "assetPrice").length;
    if (
      !confirm(
        `确认原子合并重复标的？\n\n将「${str(liveAsset, "name")}」的 ${entryCount} 笔流水和 ${priceCount} 个价格移至「${str(target, "name")}」（${str(target, "symbol")} · ${currency}）。\n目标行情与备用价保留，来源标的移入回收站；恢复来源不会自动移回流水。`,
      )
    ) {
      return;
    }
    await enqueueTogether([
      {
        type: "asset",
        id: target.id,
        action: "patch",
        baseVersion: target.version,
        data: { name: target.data.name },
      },
      ...source.map((e) => ({
        type: e.type,
        id: e.id,
        action: "patch" as const,
        baseVersion: e.version,
        data: { assetId: target.id },
      })),
      { type: "asset", id: liveAsset.id, action: "delete", baseVersion: liveAsset.version },
    ]);
    done();
  }

  return (
    <details className="asset-tools">
      <summary>补录行情、历史价格与重复标的核对</summary>
      <fieldset disabled={busy}>
        <small>以下工具单独保存，若改了上方名称或备用价请先点击保存。</small>

        {dataChanged && (
          <div className="asset-tools-alert" role="status">
            <span>后台标的或流水刚刚变化，请先重新核对市场、代码与重复项。</span>
            <button type="button" onClick={acknowledgeChange}>
              重新核对
            </button>
          </div>
        )}

        {!liveAsset.data.quoteId && kind !== "fiat" && (
          <div className="asset-tools-group">
            <label>
              <span>行情代码或名称（绑定前请核对市场、代码与 {currency} 币种）</span>
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setChoices([]);
                }}
              />
            </label>
            <button type="button" disabled={!query.trim()} onClick={() => void run(find)}>
              搜索 {currency} 行情
            </button>
            {!!choices.length && (
              <div className="asset-tools-choices">
                {choices.map((r) => (
                  <button type="button" key={r.quoteId} onClick={() => void run(() => bind(r))}>
                    {r.name} · {r.symbol} · {r.market} · {r.currency} · 补绑行情
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="asset-tools-group">
          <div className="asset-tools-fields">
            <label>
              <span>补录单价（每单位折合人民币）</span>
              <input
                value={price}
                inputMode="decimal"
                placeholder="例如 7.25"
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label>
              <span>价格日期与时间（必填，不可晚于现在）</span>
              <input
                type="datetime-local"
                required
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            disabled={!price.trim() || !at.trim()}
            onClick={() => void run(observe)}
          >
            记录价格
          </button>
        </div>

        {duplicates.length > 0 && (
          <div className="asset-tools-group">
            <small>检测到同类型同代码的重复标的（仅在无钱包重叠、无成本或关联流水冲突时允许原子合并）：</small>
            <div className="asset-tools-choices">
              {duplicates.map((e) => (
                <div className="tc-inline-controls" key={e.id}>
                  <button type="button" onClick={() => void run(() => merge(e))}>
                    预览合并到 {str(e, "name")} · {str(e, "symbol")}
                  </button>
                  {onLocateAsset && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        onLocateAsset(e.id);
                        done();
                      }}
                    >
                      查看该标的
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="asset-tools-error" role="alert">
            <span>{error}</span>
            {conflictAssetId && onLocateAsset && (
              <button
                type="button"
                onClick={() => {
                  onLocateAsset(conflictAssetId);
                  done();
                }}
              >
                定位已有标的
              </button>
            )}
          </div>
        )}
      </fieldset>
    </details>
  );
}
