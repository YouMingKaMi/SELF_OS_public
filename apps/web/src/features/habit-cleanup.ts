import { enqueueTogether, remove, type AnyEntity } from "../data/entities.ts";

export function unusedHabitRows(habit: AnyEntity, rows: AnyEntity[]) {
  const related = rows.filter(e => !e.deleted && e.data.habitId === habit.id);
  if (related.some(e => e.type === "habitLog")) return [];
  return [...related.filter(e => e.type === "habitRule"), habit];
}

export async function discardUnusedHabit(habit: AnyEntity, rows: AnyEntity[]) {
  const unused = unusedHabitRows(habit, rows);
  if (!unused.length) throw new Error("已有打卡记录，请改用停用。");
  if (!window.confirm("将未打卡的习惯与未使用的规则一起移入回收站？")) return;
  if (unused.length === 1) await remove(habit);
  else await enqueueTogether(unused.map(e => ({ type: e.type, id: e.id, action: "delete", baseVersion: e.version })));
}
