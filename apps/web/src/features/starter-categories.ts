import { enqueueTogether } from "../data/entities.ts";

export async function createMealTemplate() {
  const parentId = crypto.randomUUID();
  // The capture default falls back to 正餐. Both rows are created in a single transaction.
  await enqueueTogether([
    { type: "category", id: parentId, action: "put", data: { name: "餐饮", necessary: true, showMealTypes: false } },
    { type: "category", id: crypto.randomUUID(), action: "put", data: { name: "正餐", parentId, necessary: true } },
  ]);
}
