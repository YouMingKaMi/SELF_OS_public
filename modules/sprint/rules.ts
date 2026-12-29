import type { Entity, EntityData } from "../../packages/contracts/entities.ts";
import type { Reader, Rules } from "../kernel/index.ts";

import {
  checkDays,
  checkEntry,
  checkTransition,
  completionIndex,
  daysBetween,
  localDay,
  shiftDay,
  sprintUnit,
  validateSprint,
  validateLine,
  validatePeriod,
  type Period,
} from "./model.ts";

async function editable(reader: Reader, id: string) {
  const sprint = await reader.get("sprint", id);
  if (!sprint || sprint.deleted) throw Error("MISSING_REFERENCE:sprintId");
  if (sprint.data.status !== "active") throw Error("SPRINT_CLOSED");
  return sprint;
}
async function parent(reader: Reader, id: string, kind: "main" | "quantity") {
  const line = await reader.get("sprintLine", id);
  if (!line || line.deleted) throw Error("MISSING_REFERENCE:lineId");
  if (line.data.kind !== kind) throw Error("INVALID_SPRINT_LINE_KIND");
  return editable(reader, line.data.sprintId);
}
async function forNode(reader: Reader, id: string) {
  const stage = await reader.get("sprintStage", id);
  if (!stage || stage.deleted) throw Error("MISSING_REFERENCE:stageId");
  return parent(reader, stage.data.lineId, "main");
}

async function checkPeriod(row: Entity<"sprint">, reader: Reader) {
  if (row.deleted) return;
  const s = row.data;
  if (s.status === "active" && (await reader.count("sprint", { eq: { status: "active" } })) > 1)
    throw Error("DUPLICATE_ACTIVE_SPRINT");
  const period: Period = {
    root: row,
    lines: await reader.list("sprintLine", { eq: { sprintId: row.id } }),
    stages: [],
    nodes: [],
    entries: [],
  };
  for (const line of period.lines) {
    const eq = { lineId: line.id };
    period.entries.push(...(await reader.list("sprintEntry", { eq })));
    period.stages.push(...(await reader.list("sprintStage", { eq })));
  }
  for (const stage of period.stages)
    period.nodes.push(...(await reader.list("sprintNode", { eq: { stageId: stage.id } })));
  validatePeriod(period);
}

export const rules: Rules = {
  sprint: {
    validate: validateSprint,
    prepare({ data }) {
      // Never manufacture a closure date for undated history.
      const closedDay = data.status === "active" ? undefined : data.closedDay;
      return {
        ...data,
        closedDay,
        closeBasis: data.status === "active" ? undefined : data.closeBasis,
        name: data.name.trim(),
        goal: data.goal.trim(),
        why: data.why?.trim() || undefined,
        result: data.result?.trim() || undefined,
        domains: [...new Set(data.domains ?? [])],
      };
    },
    async check({ data, current, now }, reader) {
      if (
        data.closedDay &&
        (data.closedDay < data.startDay || data.closedDay > data.endDay || data.closedDay > localDay(now))
      )
        throw Error("INVALID_SPRINT_CLOSED_DAY");
      if (current) checkTransition(current.data, data);
      else if (data.status !== "active") throw Error("SPRINT_REVIEW_REQUIRED");
      if (data.status !== "active" && data.startDay > localDay(now)) throw Error("INVALID_SPRINT_CLOSED_DAY");
      for (const id of data.domains ?? []) {
        if (current?.data.domains?.includes(id) && !current.deleted) continue;
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id))
          throw Error("MISSING_REFERENCE:domainId");
        const domain = await reader.get("domain", id);
        if (!domain || domain.deleted) throw Error("MISSING_REFERENCE:domainId");
      }
      if (!current) return;
      const before = current.data;
      if (before.startDay !== data.startDay) {
        // Keep the original plan anchor once work has been recorded, including legacy offsets.
        for (const line of await reader.list("sprintLine", { eq: { sprintId: current.id } }))
          for (const stage of await reader.list("sprintStage", { eq: { lineId: line.id } }))
            if (
              (await reader.list("sprintNode", { eq: { stageId: stage.id } })).some(
                (n) => completionIndex(before.startDay, n.data) != null,
              )
            )
              throw Error("SPRINT_START_LOCKED");
      }
    },
    async checkDelete(row) {
      if (row.data.status !== "active") throw Error("SPRINT_CLOSED");
    },
    checkFinal: checkPeriod,
  },
  sprintLine: {
    prepare({ data }) {
      return {
        ...data,
        title: data.title.trim(),
        short: data.short?.trim() || undefined,
        unit: data.unit?.trim() || undefined,
        total: data.kind === "main" ? (data.total ?? 1) : data.total,
      };
    },
    validate: validateLine,
    async check({ id, data, current }, reader) {
      await editable(reader, data.sprintId);
      if (current && (current.data.sprintId !== data.sprintId || current.data.kind !== data.kind))
        throw Error("INVALID_SPRINT_MOVE");
      if (
        current &&
        data.kind === "quantity" &&
        sprintUnit(current.data.unit) !== sprintUnit(data.unit) &&
        (await reader.count("sprintEntry", { eq: { lineId: id } }))
      )
        throw Error("SPRINT_UNIT_LOCKED");
      if (
        data.kind === "main" &&
        (await reader.list("sprintLine", { eq: { sprintId: data.sprintId } })).some(
          (line) => line.id !== id && line.data.kind === "main",
        )
      )
        throw Error("DUPLICATE_SPRINT_MAIN_LINE");
    },
    async checkDelete(row, reader) {
      await editable(reader, row.data.sprintId);
    },
  },
  sprintStage: {
    prepare({ data }) {
      return { ...data, title: data.title.trim(), note: data.note?.trim() || undefined };
    },
    async check({ data, current }, reader) {
      if (current && current.data.lineId !== data.lineId) throw Error("INVALID_SPRINT_MOVE");
      await parent(reader, data.lineId, "main");
    },
    async checkDelete(row, reader) {
      await parent(reader, row.data.lineId, "main");
    },
  },
  sprintNode: {
    prepare({ data }) {
      return { ...data, title: data.title.trim(), meta: data.meta?.trim() || undefined };
    },
    async resolve({ data, current }, reader) {
      const sprint = await forNode(reader, data.stageId);
      // The absolute date wins on a delayed write. Always derive the legacy
      // offset from the current start, never from the time of receipt.
      if (
        current?.data.completedOn &&
        data.completedOn === current.data.completedOn &&
        data.completedDay == null
      )
        return { ...data, completedOn: undefined };
      if (data.completedOn) {
        const index = daysBetween(sprint.data.startDay, data.completedOn);
        if (index < 0 || data.completedOn > sprint.data.endDay) throw Error("SPRINT_ENTRY_OUT_OF_RANGE");
        if (current?.data.completedOn === data.completedOn && data.completedDay !== current.data.completedDay)
          throw Error("SPRINT_DATE_REVIEW_REQUIRED");
        return { ...data, completedDay: index };
      }
      if (data.completedDay == null) return data;
      if (current?.data.completedOn) throw Error("SPRINT_DATE_REVIEW_REQUIRED");
      if (!current?.deleted && current?.data.completedDay === data.completedDay) return data;
      if (sprint.version !== 1) throw Error("SPRINT_DATE_REVIEW_REQUIRED");
      checkDays(sprint.data, data);
      return { ...data, completedOn: shiftDay(sprint.data.startDay, data.completedDay) };
    },
    async check({ data, current, now }, reader) {
      const sprint = await forNode(reader, data.stageId);
      if (
        current &&
        current.data.stageId !== data.stageId &&
        (await forNode(reader, current.data.stageId)).id !== sprint.id
      )
        throw Error("INVALID_SPRINT_MOVE");
      checkDays(sprint.data, data);
      if (data.completedDay != null && data.completedDay > daysBetween(sprint.data.startDay, localDay(now)))
        throw Error("SPRINT_FUTURE_RECORD");
    },
    async checkDelete(row, reader) {
      await forNode(reader, row.data.stageId);
    },
  },
  sprintEntry: {
    async resolve({ data, current }, reader) {
      const line = await reader.get("sprintLine", data.lineId);
      if (!line || line.deleted) throw Error("MISSING_REFERENCE:lineId");
      const unit = sprintUnit(line.data.unit);
      if (data.recordedUnit != null && data.recordedUnit !== unit) throw Error("SPRINT_UNIT_CHANGED");
      if (!current?.deleted && current?.data.recordedUnit && current.data.recordedUnit !== unit)
        throw Error("SPRINT_UNIT_CHANGED");
      if (
        data.recordedUnit == null &&
        line.version !== 1 &&
        (!current || current.deleted || current.data.amount !== data.amount)
      )
        throw Error("SPRINT_UNIT_REVIEW_REQUIRED");
      return { ...data, recordedUnit: unit };
    },
    async check({ id, data, current, now, refs }, reader) {
      const sprint = await parent(reader, data.lineId, "quantity");
      if (current && (current.data.lineId !== data.lineId || current.data.day !== data.day))
        throw Error("INVALID_SPRINT_MOVE");
      checkEntry(sprint.data, refs.lineId.data as EntityData<"sprintLine">, data);
      if (data.day > localDay(now)) throw Error("SPRINT_FUTURE_RECORD");
      const sameDay = await reader.list("sprintEntry", { eq: { lineId: data.lineId, day: data.day } });
      if (sameDay.some((entry) => entry.id !== id)) throw Error("DUPLICATE_SPRINT_ENTRY");
    },
    async checkDelete(row, reader) {
      await parent(reader, row.data.lineId, "quantity");
    },
  },
};
