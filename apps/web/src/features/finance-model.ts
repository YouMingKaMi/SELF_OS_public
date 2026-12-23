import type { AnyEntity } from "../../../../packages/contracts/entities.ts";

function isDining(category: AnyEntity) {
  return category.data.name === "餐饮" || category.data.name === "饮食";
}

export function defaultCaptureCategory(parents: readonly AnyEntity[]) {
  return parents.find(isDining) ?? parents.find((row) => row.data.necessary !== false) ?? parents[0];
}

export function captureChildren(categories: readonly AnyEntity[], parent: AnyEntity, selected = "") {
  return categories.filter((row) =>
    row.data.parentId === parent.id &&
    (row.id === selected || parent.data.showMealTypes === true || !isDining(parent) || !["早餐", "午餐", "晚餐"].includes(String(row.data.name))),
  );
}

export function defaultCaptureChild(categories: readonly AnyEntity[], parent: AnyEntity) {
  const children = captureChildren(categories, parent);
  const meal = isDining(parent) ? children.find((row) => row.data.name === "正餐") : undefined;
  return children.find((row) => row.id === parent.data.defaultChildId) ?? meal;
}

export function minor(input: string) {
  const value = input.trim();
  if (!/^-?\d+(\.\d{0,2})?$/.test(value))
    throw new Error("金额最多保留两位小数");
  const negative = value.startsWith("-");
  const [whole, part = ""] = (negative ? value.slice(1) : value).split(".");
  return (
    (negative ? -1n : 1n) *
    (BigInt(whole) * 100n + BigInt(part.padEnd(2, "0")))
  ).toString();
}
export function money(value: bigint | string) {
  const n = BigInt(value);
  const a = n < 0n ? -n : n;
  return (
    (n < 0n ? "−" : "") +
    "¥" +
    (a / 100n).toLocaleString("en-US") +
    "." +
    String(a % 100n).padStart(2, "0")
  );
}

export {
  dayCount,
  add,
  round,
  net,
  daily,
  usage,
  effectiveEnd,
  monthlyUsage,
  isHistory,
  longTerm,
} from "../../../../modules/finance/index.ts";
