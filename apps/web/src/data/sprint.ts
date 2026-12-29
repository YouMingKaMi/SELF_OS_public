import { validateSprint, sprintUnit, type SprintProjection } from "../../../../modules/sprint/index.ts";
import {
  enqueueTogether,
  loadEntities,
  putKey,
  saveEdit,
  type AnyEntity,
  type EntityData,
} from "./entities.ts";
import { synchronize } from "./sync.ts";
import { queueSprintWrite, type LocalWrite } from "./command-batch.ts";

type Plan = Omit<EntityData<"sprint">, "status" | "closedDay" | "closeBasis">;
type Finish = { reviewBasis: string; row: AnyEntity; day: string; result: string };

function close({ row, day, result, reviewBasis }: Finish): LocalWrite {
  if (row.type !== "sprint" || row.data.status !== "active" || day < String(row.data.startDay))
    throw Error("请选择已开始的阶段目标");
  return {
    type: "sprint",
    id: row.id,
    baseVersion: row.version,
    action: "patch",
    data: {
      status: "completed",
      closeBasis: reviewBasis,
      closedDay: day > String(row.data.endDay) ? row.data.endDay : day,
      result,
    },
  };
}

// Optional rollover is one transaction. The first stage starts empty.
export async function createSprint(plan: Plan, previous?: Finish) {
  const data = { ...plan, status: "active" as const };
  validateSprint(data);
  if (
    (await loadEntities("sprint")).some(
      (s) => !s.deleted && s.data.status === "active" && s.id !== previous?.row.id,
    )
  )
    throw Error("请先结束当前 Sprint");
  const id = crypto.randomUUID(),
    lineId = crypto.randomUUID();
  await enqueueTogether([
    ...(previous ? [close(previous)] : []),
    { type: "sprint", id, action: "put", baseVersion: 0, data },
    {
      type: "sprintLine",
      id: lineId,
      action: "put",
      baseVersion: 0,
      data: { sprintId: id, kind: "main", title: "主线", total: 1, weight: 70, order: 0 },
    },
    {
      type: "sprintStage",
      id: crypto.randomUUID(),
      action: "put",
      baseVersion: 0,
      data: { lineId, title: "第一阶段", order: 0 },
    },
  ]);
  return id;
}

export async function finishSprint(input: Finish) {
  await queueSprintWrite(close(input));
  void synchronize();
}

export async function sortSprintRows(rows: AnyEntity[], stageId?: string) {
  if (!rows.length) return;
  const type = rows[0].type;
  if (
    !["sprintNode", "sprintStage", "sprintLine"].includes(type) ||
    rows.some((r) => r.type !== type) ||
    (stageId && type !== "sprintNode")
  )
    throw Error("请选择同一组记录");
  // Reuse the existing slots so a swap only changes two rows, even after deletions.
  const slots = rows.map((r) => Number(r.data.order ?? 0)).sort((a, b) => a - b);
  const reuse = new Set(slots).size === slots.length;
  const writes: LocalWrite[] = rows
    .map<LocalWrite>((r, index) => ({
      type,
      id: r.id,
      action: "patch",
      baseVersion: r.version,
      data: { order: reuse ? slots[index] : index, ...(stageId ? { stageId } : {}) },
    }))
    .filter((w, i) => rows[i].data.order !== w.data?.order || (stageId && rows[i].data.stageId !== stageId));
  if (writes.length > 40) throw Error("这次移动影响超过 40 项，请分段调整。");
  if (writes.length > 1) return enqueueTogether(writes);
  if (writes.length) {
    const r = rows.find((r) => r.id === writes[0].id)!;
    await saveEdit(type, r.id, r.data, { ...r.data, ...writes[0].data });
  }
}

export async function setSprintAmount(
  view: SprintProjection,
  lineId: string,
  amount: number,
  day = view.sprint.today,
  note?: string,
  original?: { id: string; amount: number; note?: string } | null,
) {
  const s = view.sprint;
  if (
    s.status !== "active" ||
    day < s.startDay ||
    day > s.endDay ||
    day > s.today ||
    !view.lines.some((l) => l.id === lineId && l.kind === "quantity") ||
    !Number.isFinite(amount) ||
    amount > 1e12 ||
    amount < 0
  )
    throw Error("请核对记录日期与完成量");
  const current = (await loadEntities("sprintEntry")).find(
    (e) => !e.deleted && e.data.lineId === lineId && e.data.day === day,
  );
  if (
    original !== undefined &&
    (original?.id !== current?.id ||
      original?.amount !== current?.data.amount ||
      (original?.note ?? "") !== (current?.data.note ?? ""))
  )
    throw Error("这天的记录已变化，草稿已保留。请核对最新记录后重新打开。");
  if (note && note.length > 2000) throw Error("打卡备注不能超过 2000 字。");
  const fields = {
    amount,
    recordedUnit: sprintUnit(view.lines.find((l) => l.id === lineId)?.unit),
    ...(note === undefined ? {} : { note }),
  };
  if (current)
    return saveEdit("sprintEntry", current.id, current.data, {
      ...current.data,
      ...fields,
    });
  return putKey("sprintEntry", lineId + ":" + day, { lineId, day, ...fields });
}
