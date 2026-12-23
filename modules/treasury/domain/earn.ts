import type { EarnCheck } from "../../../packages/contracts/treasury-sync.ts";
import type { Entity } from "../../../packages/contracts/entities.ts";
import {
  parseDecimal,
  formatDecimal,
  isCostOnlyEntry,
  SCALE,
} from "./holdings.ts";

type Entry = Entity<"walletEntry">;
const unit = SCALE / 100000000n;
const shanghaiDay = (time: number) =>
  Math.floor((time + 8 * 3600000) / 86400000);

export function latestSettlement(
  entries: readonly Entry[],
  wallet: string,
  asset: string,
  basis: number,
) {
  let last: Entry | undefined;
  for (const row of entries) {
    const d = row.data;
    if (
      row.deleted ||
      d.walletId !== wallet ||
      d.assetId !== asset ||
      !d.costSourceId?.startsWith("okx:net:") ||
      d.costKind !== "yield"
    )
      continue;
    if (Date.parse(d.at) > (last ? Date.parse(last.data.at) : basis))
      last = row;
  }
  return last;
}

// Only cost is affected. A set snapshot already contains every credited coin.
// A null result means insufficient evidence. A zero result is a verified no-op.
export function settleEarn(input: {
  check: EarnCheck;
  wallet: string;
  asset: string;
  alias: string;
  at: string;
  basis: number;
  opening: bigint | undefined;
  closing: bigint;
  entries: readonly Entry[];
}) {
  const { check, wallet, asset, alias, at, basis, opening, closing, entries } =
    input;
  const last = latestSettlement(entries, wallet, asset, basis);
  const from = last ? Date.parse(last.data.at) : basis;
  const end = Date.parse(at);
  if (
    check.incomplete ||
    opening === undefined ||
    opening < 0n ||
    closing < 0n ||
    from !== Date.parse(check.from) ||
    end < from ||
    end - from > 28 * 86400000
  )
    return null;
  const savings = parseDecimal(check.savings),
    earned = parseDecimal(check.cumulative);
  const traded = parseDecimal(check.traded),
    subscribed = parseDecimal(check.subscribed);
  const reported = parseDecimal(check.reported);
  if (
    savings === null ||
    earned === null ||
    traded === null ||
    subscribed === null ||
    reported === null ||
    savings < 0n ||
    savings > closing ||
    earned < 0n ||
    reported < 0n ||
    !Number.isSafeInteger(check.tiers) ||
    check.tiers < 0 ||
    check.tiers > 100000
  )
    return null;

  let fills = 0n,
    oldYield = 0n,
    latestSale = -Infinity;
  for (const row of entries) {
    const d = row.data;
    if (
      row.deleted ||
      d.assetId !== asset ||
      Date.parse(d.at) <= from ||
      Date.parse(d.at) > end
    )
      continue;
    if (d.costKind === "sell")
      latestSale = Math.max(latestSale, Date.parse(d.at));
    if (d.walletId !== wallet) continue;
    if (d.mode === "set") continue;
    const q = parseDecimal(d.costQuantity ?? "");
    if (!isCostOnlyEntry(row) || !d.costSourceId || q === null) return null;
    if (
      d.costKind === "yield" &&
      d.costSourceId.startsWith("okx:earn:" + alias + ":")
    )
      oldYield += q;
    else if (d.costKind === "buy" || d.costKind === "sell")
      fills += d.costKind === "sell" ? -q : q;
    else return null;
  }
  const credited = closing - opening - traded;
  const oldSavings = savings - subscribed - credited;
  // A sale consumes average cost across all wallets. Never move income across
  // it, even when the resulting end-of-day quantity would be identical.
  const first = Date.parse(check.firstAt ?? "");
  if (latestSale > from && credited && !(first > latestSale && first <= end))
    return null;
  if (
    fills !== traded ||
    oldSavings < 0n ||
    oldSavings > opening ||
    credited < oldYield ||
    credited > earned
  )
    return null;
  // Lending rows bound the plausibility of the independently observed credit.
  // A zero report is evidence only if the exchange actually returned tiers.
  if (
    !check.tiers
      ? credited !== 0n || reported !== 0n
      : credited < reported - unit ||
        credited > reported + BigInt(check.tiers + 1) * unit
  )
    return null;
  if (last) {
    // The immutable source key carries the opening savings earnings counter in
    // 10^-12 units. Subsequent observations must independently match its change.
    const base = last.data.costSourceId!.split(":")[5];
    if (
      !base ||
      !/^\d+$/.test(base) ||
      BigInt(base) + parseDecimal(last.data.costQuantity!)! + credited !==
        earned
    )
      return null;
  } else if (credited && (credited % unit !== 0n || !oldYield || !oldSavings)) {
    // No previous counter: only bridge a documented, already tracked legacy interval.
    return null;
  }
  const add = credited - oldYield;
  if (!add) return { quantity: "0" };
  const merge =
    last &&
    latestSale < from &&
    shanghaiDay(from) === shanghaiDay(end) &&
    shanghaiDay(Number(last.data.costSourceId!.split(":")[4])) ===
      shanghaiDay(end);
  const existing = merge ? last : undefined;
  return {
    existing,
    quantity: formatDecimal(
      add + (existing ? parseDecimal(existing.data.costQuantity!)! : 0n),
      12,
    ),
    source:
      existing?.data.costSourceId ??
      ["okx", "net", alias, check.symbol, end, earned - add].join(":"),
  };
}
