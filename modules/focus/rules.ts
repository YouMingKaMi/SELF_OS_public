import type { Reader, Rules } from "../kernel/index.ts";
import { checkPlacement } from "../practice/index.ts";
import { reconcileAcceptanceItems } from "./domain/progress.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function linkedIds(ids: string[] | undefined, field: "habitIds" | "achievementIds") {
  if (ids === undefined) return undefined;
  if (ids.some((id) => !uuid.test(id))) throw new Error("INVALID_REFERENCE:" + field);
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
  if (unique.length > 10) throw new Error("TOO_LONG:" + field);
  return unique;
}

async function checkLinks(
  reader: Reader, type: "habit" | "achievement", field: "habitIds" | "achievementIds",
  ids: string[] | undefined, previous: string[] | undefined,
) {
  const existing = new Set(previous);
  for (const id of ids ?? []) {
    if (existing.has(id)) continue;
    const row = await reader.get(type, id);
    if (!row || row.deleted) throw new Error("MISSING_REFERENCE:" + field);
  }
}

export const rules: Rules = {
  focus: {
    prepare({ data, current }) {
      let acceptanceIds = data.acceptanceIds;
      const { acceptanceItems, checkedAcceptanceIds } = data;
      if (acceptanceItems !== undefined && acceptanceIds === undefined) {
        acceptanceIds = reconcileAcceptanceItems(acceptanceItems, current?.data, (current?.version ?? 0) + 1);
      }
      const valid = new Set(acceptanceIds);
      if ((acceptanceItems?.length ?? 0) !== (acceptanceIds?.length ?? 0) ||
          valid.size !== (acceptanceIds?.length ?? 0) ||
          acceptanceIds?.some((id) => !id.trim())) {
        throw new Error("INVALID_FOCUS_ACCEPTANCE_ITEMS");
      }
      if (checkedAcceptanceIds?.some((id) => !valid.has(id))) {
        throw new Error("INVALID_FOCUS_ACCEPTANCE_SELECTION");
      }
      return {
        ...data,
        title: data.title.trim(),
        acceptanceIds,
        checkedAcceptanceIds: checkedAcceptanceIds && [...new Set(checkedAcceptanceIds)],
        habitIds: linkedIds(data.habitIds, "habitIds"),
        achievementIds: linkedIds(data.achievementIds, "achievementIds"),
      };
    },
    async check({ data, current, refs }, reader) {
      if (data.activityId && !data.domainId) throw new Error("INVALID_ACTIVITY_DOMAIN");
      checkPlacement(data, refs);
      const previous = current?.deleted ? undefined : current?.data;
      await checkLinks(reader, "habit", "habitIds", data.habitIds, previous?.habitIds);
      await checkLinks(reader, "achievement", "achievementIds", data.achievementIds, previous?.achievementIds);
    },
    async checkDelete(focus, reader) {
      for (const type of ["task", "session", "progress", "calendarEvent"] as const) {
        if (await reader.count(type, { eq: { focusId: focus.id } })) {
          throw new Error("FOCUS_IN_USE_ARCHIVE_INSTEAD:" + type);
        }
      }
      if (await reader.count("achievement", { eq: { sourceFocusId: focus.id } })) {
        throw new Error("FOCUS_IN_USE_ARCHIVE_INSTEAD:achievement");
      }
    },
  },
};
