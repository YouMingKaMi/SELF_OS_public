import { validSettlement } from "../domain/settlement.ts";
import { marketQuoteIdPattern } from "../../../packages/contracts/quotes.ts";
import { treasurySyncFields } from "../../../packages/contracts/edit.ts";
import type { Rules } from "../../kernel/index.ts";
import { isWithinCostBasis, readCostBasis } from "../domain/cost.ts";
import { parseDecimal, treasury } from "../domain/holdings.ts";

export const treasuryRules: Rules = {
  wallet: {
    serverFields: treasurySyncFields,
    prepare({ current, data }) {
      return current?.deleted && data.syncGrant ? { ...data, syncGrant: "revoked" } : data;
    },
    async check({ current, data }) {
      if (current?.data.syncObservedAt && current.data.category !== data.category)
        throw new Error("WALLET_CATEGORY_MISMATCH");
    },
  },
  asset: {
    async check({ id, current, data, now }, reader) {
      if (data.costBasisAt && Date.parse(data.costBasisAt) > Date.parse(now))
        throw new Error("INVALID_TIME:costBasisAt");
      // The second writer may be a different, previously offline client.
      if (
        !current ||
        current.deleted ||
        current.data.symbol !== data.symbol ||
        current.data.kind !== data.kind ||
        current.data.quoteId !== data.quoteId
      ) {
        const symbol = data.symbol?.trim().toUpperCase();
        if (symbol || data.quoteId) {
          const others = await reader.list("asset", { eq: { kind: data.kind } });
          if (
            others.some(
              (r) =>
                r.id !== id &&
                ((symbol && r.data.symbol?.trim().toUpperCase() === symbol) ||
                  (data.quoteId && r.data.quoteId === data.quoteId)),
            )
          )
            throw Error("AMBIGUOUS_ASSET");
        }
      }
      if (!current) return;
      const binding =
        !current.data.quoteId &&
        !current.data.symbol?.trim() &&
        data.symbol?.trim() &&
        data.quoteId &&
        new RegExp(marketQuoteIdPattern).test(data.quoteId) &&
        (data.kind === "crypto"
          ? data.quoteId.startsWith("coingecko:")
          : data.kind === "stock" && data.quoteId.startsWith("tencent:"));
      const changed = (["kind", "currency", "symbol"] as const).some(
        (key) =>
          !(key === "symbol" && binding) &&
          (data[key] ?? "").trim().toUpperCase() !== (current.data[key] ?? "").trim().toUpperCase(),
      );
      if (current.data.quoteId && current.data.quoteId !== data.quoteId)
        throw new Error("ASSET_HISTORY_LOCKED");
      if (
        changed &&
        (current.data.costBasisAt ||
          current.data.quoteId ||
          (await reader.count("walletEntry", { eq: { assetId: id } })) ||
          (await reader.count("assetPrice", { eq: { assetId: id } })))
      )
        throw new Error("ASSET_HISTORY_LOCKED");
    },
    validate({ costBasisAt, costBasisQuantity, costBasisAmount }) {
      if (costBasisAt === undefined && costBasisQuantity === undefined && costBasisAmount === undefined)
        return;
      if (!costBasisAt || costBasisQuantity === undefined || costBasisAmount === undefined)
        throw new Error("INVALID_FIELD:costBasis");
      const quantity = parseDecimal(costBasisQuantity);
      const amount = parseDecimal(costBasisAmount);
      if (quantity === null || quantity < 0n) throw new Error("INVALID_FIELD:costBasisQuantity");
      if (amount === null || amount < 0n || (quantity === 0n && amount !== 0n))
        throw new Error("INVALID_FIELD:costBasisAmount");
    },
  },
  assetPrice: {
    async check({ data, now, current, planned }, reader) {
      if (Date.parse(data.at) > Date.parse(now)) throw new Error("INVALID_TIME:at");
      if (
        !planned &&
        (!current ||
          current.deleted ||
          current.data.assetId !== data.assetId ||
          current.data.at !== data.at) &&
        (await reader.count("assetPrice", { eq: { assetId: data.assetId, at: data.at } }))
      )
        throw Error("INVALID_TIME:at");
    },
  },
  walletEntry: {
    async check({ id, data, current, now, planned }, reader) {
      if (Date.parse(data.at) > Date.parse(now)) throw new Error("INVALID_TIME:at");
      if (current && current.data.transferPeerId !== data.transferPeerId)
        throw new Error("TRANSFER_LINK_IMMUTABLE");
      // Changing just a memo should still work on legacy rows with tied timestamps.
      if (
        !planned &&
        !data.costSourceId &&
        (!current ||
          current.deleted ||
          ["walletId", "assetId", "mode", "at", "costKind"].some(
            (k) => current.data[k as keyof typeof data] !== data[k as keyof typeof data],
          ))
      ) {
        const clashes = async (eq: Record<string, string>) => {
          const query = { ...eq, at: data.at, ...(data.assetId ? { assetId: data.assetId } : {}) };
          const match = await reader.latest("walletEntry", { eq: query }, "at");
          return match && (match.id !== id || (await reader.count("walletEntry", { eq: query })) > 1);
        };
        const here = { walletId: data.walletId };
        if (
          (await clashes({ ...here, mode: "set" })) ||
          (data.mode === "set" && (await clashes({ ...here, mode: "delta" })))
        )
          throw new Error("INVALID_TIME:at");
        if (data.assetId && data.costKind) {
          for (const costKind of data.costKind === "sell" ? ["buy", "yield"] : ["sell"]) {
            if (await clashes({ costKind })) throw new Error("INVALID_TIME:at");
          }
        }
      }
      if (
        !data.costSourceId &&
        data.costKind &&
        data.quantity === "0" &&
        data.assetId &&
        (!current ||
          current.deleted ||
          current.data.at !== data.at ||
          current.data.assetId !== data.assetId ||
          current.data.walletId !== data.walletId ||
          current.data.costQuantity !== data.costQuantity ||
          current.data.costKind !== data.costKind)
      ) {
        const asset = await reader.get("asset", data.assetId);
        const basis = asset && readCostBasis(asset.data);
        if (basis && !isWithinCostBasis(basis, Date.parse(data.at))) throw Error("BEFORE_COST_BASIS");
        const matches = await reader.list("walletEntry", {
          eq: {
            walletId: data.walletId,
            assetId: data.assetId,
            at: data.at,
            costKind: data.costKind,
          },
        });
        const qty = parseDecimal(data.costQuantity!);
        if (
          matches.some(
            (r) =>
              r.id !== id && parseDecimal((r.data.costQuantity ?? r.data.quantity).replace(/^-/, "")) === qty,
          )
        )
          throw Error("DUPLICATE_COST_ENTRY");
      }
      if (!data.transferPeerId) return;
      if (
        data.transferPeerId === id ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.transferPeerId) ||
        !data.assetId ||
        data.mode !== "delta" ||
        data.costKind === "yield" ||
        data.costSourceId ||
        !parseDecimal(data.quantity)
      )
        throw new Error("INVALID_TRANSFER");
      if (
        current &&
        (current.data.at !== data.at ||
          current.data.walletId !== data.walletId ||
          current.data.assetId !== data.assetId ||
          current.data.quantity !== data.quantity ||
          current.data.costKind !== data.costKind ||
          current.data.costAmount !== data.costAmount ||
          current.data.costQuantity !== data.costQuantity)
      )
        throw new Error("TRANSFER_LINK_IMMUTABLE");
      if (!current || current.deleted) {
        const reset = async (walletId: string, assetId = data.assetId!) =>
          Boolean(
            await reader.count("walletEntry", {
              eq: { walletId, assetId, mode: "set" },
              gte: { at: data.at },
              lte: { at: now },
            }),
          );
        const later = await reset(data.walletId);
        if (!current && later) throw new Error("TRANSFER_BEFORE_BALANCE");
        if (current?.deleted) {
          const peer = await reader.get("walletEntry", data.transferPeerId);
          if (!peer || later !== (await reset(peer.data.walletId, peer.data.assetId)))
            throw new Error("TRANSFER_BEFORE_BALANCE");
        }
      }
    },
    async checkFinal(row, reader) {
      const data = row.data;
      if (!data.transferPeerId) return;
      const other = await reader.get("walletEntry", data.transferPeerId);
      if (
        !other ||
        other.deleted !== row.deleted ||
        other.data.transferPeerId !== row.id ||
        Date.parse(other.data.at) !== Date.parse(data.at)
      )
        throw new Error("TRANSFER_PAIR_REQUIRED");
      if (data.costKind || other.data.costKind) {
        // A purchase or sale and its settlement must always travel together.
        const [trade, cash] = data.costKind ? [data, other.data] : [other.data, data];
        const asset = await reader.get("asset", trade.assetId!);
        const funds = await reader.get("asset", cash.assetId!);
        if (!validSettlement(trade, cash, asset?.data, funds?.data)) throw new Error("INVALID_TRANSFER");
        if (!row.deleted && parseDecimal(data.quantity)! < 0n) {
          // Recheck the debited side under the owner lock, after both legs are present.
          const wallet = await reader.get("wallet", data.walletId);
          const debit = data.costKind ? asset : funds;
          if (!wallet || !debit) throw Error("INVALID_TRANSFER");
          const entries = await reader.list("walletEntry", {
            eq: { walletId: wallet.id, assetId: debit.id },
          });
          const { entryChanges } = treasury({ wallets: [wallet], assets: [debit], entries });
          const at = Date.parse(data.at);
          // A later set replaces the balance before any deltas at that instant.
          let nextSetAt = Infinity;
          for (const entry of entries) {
            if (entry.data.mode !== "set") continue;
            const time = Date.parse(entry.data.at);
            if (time > at) nextSetAt = Math.min(nextSetAt, time);
          }
          if (
            !entryChanges[row.id] ||
            entries.some((entry) => {
              const time = Date.parse(entry.data.at);
              const after = entryChanges[entry.id]?.after;
              return time >= at && time < nextSetAt && after !== undefined && after < 0n;
            })
          )
            throw Error("INSUFFICIENT_TREASURY_BALANCE");
        }
      } else if (
        other.data.assetId !== data.assetId ||
        other.data.walletId === data.walletId ||
        parseDecimal(other.data.quantity) !== -parseDecimal(data.quantity)!
      ) {
        throw new Error("TRANSFER_PAIR_REQUIRED");
      }
      if (row.deleted) {
        const reset = async (walletId: string, assetId = data.assetId!) =>
          Boolean(
            await reader.count("walletEntry", {
              eq: { walletId, assetId, mode: "set" },
              gte: { at: data.at },
              lte: { at: row.updatedAt },
            }),
          );
        if ((await reset(data.walletId)) !== (await reset(other.data.walletId, other.data.assetId)))
          throw new Error("TRANSFER_BEFORE_BALANCE");
      }
    },
    serverManaged: (data) => data.costSourceId !== undefined,
    validate({ costKind, costQuantity, costAmount, costSourceId, assetId, mode, quantity }) {
      if (!costKind) {
        if (costQuantity !== undefined || costAmount !== undefined || costSourceId !== undefined)
          throw new Error("REQUIRED:costKind");
        return;
      }
      if (!assetId || mode !== "delta") throw new Error("INVALID_FIELD:costKind");
      if (costQuantity !== undefined && (parseDecimal(costQuantity) ?? 0n) <= 0n)
        throw new Error("INVALID_FIELD:costQuantity");
      if (costSourceId !== undefined) {
        if (quantity !== "0") throw new Error("INVALID_FIELD:quantity");
        if (!costQuantity) throw new Error("REQUIRED:costQuantity");
        if (!costSourceId?.trim()) throw new Error("INVALID_FIELD:costSourceId");
        if (costKind === "sell" && !costSourceId.includes(":spot:"))
          throw new Error("INVALID_FIELD:costKind");
      } else {
        const delta = parseDecimal(quantity)!;
        if (
          delta === 0n
            ? quantity !== "0" || !costQuantity || costKind === "yield"
            : costKind === "sell"
              ? delta > 0n
              : delta < 0n
        )
          throw new Error("INVALID_FIELD:quantity");
      }
      if (costKind === "buy" && costAmount === undefined) throw new Error("REQUIRED:costAmount");
      if (costKind === "yield" && parseDecimal(costAmount ?? "") !== 0n)
        throw new Error("INVALID_FIELD:costAmount");
      if (costKind === "sell" && costAmount !== undefined && (parseDecimal(costAmount) ?? -1n) < 0n)
        throw new Error("INVALID_FIELD:costAmount");
    },
  },
};
