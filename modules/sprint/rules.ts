import type { EntityData } from "../../packages/contracts/entities.ts";
import type { Rules } from "../kernel/index.ts";

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (day: string) => Date.parse(day + "T00:00:00Z");
const daysInclusive = (start: string, end: string) =>
  Math.round((dayNumber(end) - dayNumber(start)) / 86_400_000) + 1;

function finite(value: number | undefined, field: string, minimum = 0) {
  if (value !== undefined && (!Number.isFinite(value) || value < minimum))
    throw new Error("INVALID_NUMBER:" + field);
}

function validDay(day: string | undefined, field: string) {
  if (day !== undefined && (!dayPattern.test(day) || !Number.isFinite(dayNumber(day)) ||
    new Date(dayNumber(day)).toISOString().slice(0, 10) !== day))
    throw new Error("INVALID_DAY:" + field);
}

export const rules: Rules = {
  sprint: {
    prepare({ data }) {
      return {
        ...data,
        name: data.name.trim(),
        goal: data.goal.trim(),
        why: data.why?.trim() || undefined,
        result: data.result?.trim() || undefined,
        domains: [...new Set(data.domains ?? [])],
      };
    },
    validate(data: EntityData<"sprint">) {
      validDay(data.startDay, "startDay");
      validDay(data.endDay, "endDay");
      if (data.endDay < data.startDay) throw new Error("INVALID_SPRINT_RANGE");
      const duration = daysInclusive(data.startDay, data.endDay);
      if (duration < 21 || duration > 42) throw new Error("INVALID_SPRINT_DURATION");
      if ((data.domains ?? []).length > 20) throw new Error("TOO_LONG:domains");
    },
  },
  sprintLine: {
    prepare({ data }) {
      return { ...data, title: data.title.trim(), short: data.short?.trim() || undefined };
    },
    validate(data: EntityData<"sprintLine">) {
      if (data.total === undefined) throw new Error("INVALID_SPRINT_TOTAL");
      if (data.weight === undefined) throw new Error("INVALID_SPRINT_WEIGHT");
      finite(data.total, "total");
      finite(data.daily, "daily");
      finite(data.weight, "weight");
      if (data.total <= 0) throw new Error("INVALID_SPRINT_TOTAL");
      if (data.kind === "quantity" && data.daily === undefined)
        throw new Error("INVALID_SPRINT_DAILY");
      if (data.kind === "quantity" && (data.daily ?? 0) <= 0)
        throw new Error("INVALID_SPRINT_DAILY");
      if (data.kind === "main" && data.daily !== undefined)
        throw new Error("INVALID_SPRINT_MAIN_DAILY");
      const values = data.milestoneValues ?? [];
      const labels = data.milestoneLabels ?? [];
      if (values.length !== labels.length) throw new Error("INVALID_SPRINT_MILESTONES");
    },
    async check({ data, current }, reader) {
      if (data.kind !== "main") return;
      const mains = await reader.list("sprintLine", { eq: { sprintId: data.sprintId } });
      if (mains.some((line) => line.id !== current?.id && line.data.kind === "main"))
        throw new Error("DUPLICATE_SPRINT_MAIN_LINE");
    },
  },
  sprintStage: {
    prepare({ data }) {
      return { ...data, title: data.title.trim(), note: data.note?.trim() || undefined };
    },
    async check({ data }, reader) {
      const line = await reader.get("sprintLine", data.lineId);
      if (!line || line.deleted) throw new Error("MISSING_REFERENCE:lineId");
    },
  },
  sprintNode: {
    prepare({ data }) {
      return { ...data, title: data.title.trim(), meta: data.meta?.trim() || undefined };
    },
    async check({ data }, reader) {
      if (data.planDay === undefined) throw new Error("INVALID_SPRINT_PLAN_DAY");
      const stage = await reader.get("sprintStage", data.stageId);
      if (!stage || stage.deleted) throw new Error("MISSING_REFERENCE:stageId");
      const line = await reader.get("sprintLine", stage.data.lineId);
      if (!line || line.deleted) throw new Error("MISSING_REFERENCE:lineId");
      const sprint = await reader.get("sprint", line.data.sprintId);
      if (!sprint || sprint.deleted) throw new Error("MISSING_REFERENCE:sprintId");
      const length = daysInclusive(sprint.data.startDay, sprint.data.endDay);
      if ((data.planDay ?? 0) >= length) throw new Error("INVALID_SPRINT_PLAN_DAY");
      if (data.completedDay !== undefined && data.completedDay >= length)
        throw new Error("INVALID_SPRINT_COMPLETED_DAY");
    },
  },
  sprintEntry: {
    async check({ id, data }, reader) {
      if (data.amount === undefined) throw new Error("INVALID_SPRINT_AMOUNT");
      const line = await reader.get("sprintLine", data.lineId);
      if (!line || line.deleted) throw new Error("MISSING_REFERENCE:lineId");
      const sprint = await reader.get("sprint", line.data.sprintId);
      if (!sprint || sprint.deleted) throw new Error("MISSING_REFERENCE:sprintId");
      validDay(data.day, "day");
      if (data.day < sprint.data.startDay || data.day > sprint.data.endDay)
        throw new Error("SPRINT_ENTRY_OUT_OF_RANGE");
      finite(data.amount, "amount");
      const sameDay = await reader.list("sprintEntry", { eq: { lineId: data.lineId, day: data.day } });
      if (sameDay.some((entry) => entry.id !== id)) throw new Error("DUPLICATE_SPRINT_ENTRY");
    },
  },
};

