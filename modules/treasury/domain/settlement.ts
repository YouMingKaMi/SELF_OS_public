import type { Data } from "../../../packages/contracts/entities.ts";
import { parseDecimal } from "./holdings.ts";

/** A settled trade uses two reciprocal entries in one wallet. Both must be restored or reversed together. */
export function validSettlement(trade: Data, cash: Data, asset?: Data, funds?: Data): boolean {
  if (!asset || !funds || trade.walletId !== cash.walletId || trade.assetId === cash.assetId ||
      trade.costQuantity || trade.costSourceId || cash.costKind || cash.costQuantity || cash.costSourceId ||
      trade.mode !== "delta" || cash.mode !== "delta") return false;
  const currency = asset.currency || (asset.kind === "crypto" ? "USD" : "CNY");
  const symbol = String(funds.symbol).toUpperCase();
  const compatible = funds.kind === "fiat" ? symbol === currency && funds.currency === currency :
    funds.kind === "crypto" && currency === "USD" && (symbol === "USDT" || symbol === "USDC");
  const paid = parseDecimal(String(trade.costAmount));
  const qty = parseDecimal(String(trade.quantity));
  if (!compatible || !paid || paid < 0n || !qty ||
      (qty > 0n ? trade.costKind !== "buy" : trade.costKind !== "sell")) return false;
  return parseDecimal(String(cash.quantity)) === (trade.costKind === "sell" ? paid : -paid);
}
