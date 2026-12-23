import type { Rules } from "../kernel/index.ts";
import type { AnyEntity } from "../../packages/contracts/entities.ts";
import { isPomodoro, pomodoroDeadline, pomodoroPauseDeadline, pomodoroSeconds } from "./domain/time.ts";

type Placement = {
  domainId?: string;
  activityId?: string;
  problemId?: string;
  solutionId?: string;
};
/**
 * Anything filed under the practice tree must point at one consistent branch:
 * the activity and problem belong to the stated domain, the solution to the stated problem.
 * Exported so other modules that file records under a domain (documents) share the rule.
 */
export function checkPlacement(
  data: Placement,
  refs: Record<string, AnyEntity>,
) {
  if (
    refs.activityId &&
    data.domainId &&
    refs.activityId.data.domainId !== data.domainId
  )
    throw new Error("INVALID_ACTIVITY_DOMAIN");
  if (
    refs.problemId &&
    data.domainId &&
    refs.problemId.data.domainId !== data.domainId
  )
    throw new Error("INVALID_PROBLEM_DOMAIN");
  if (
    refs.eventId &&
    (refs.eventId.data.domainId !== data.domainId ||
      refs.eventId.data.activityId !== data.activityId ||
      data.problemId ||
      data.solutionId)
  )
    throw new Error("INVALID_EVENT_PLACEMENT");
  if (
    refs.solutionId &&
    data.problemId &&
    refs.solutionId.data.problemId !== data.problemId
  )
    throw new Error("INVALID_SOLUTION_PROBLEM");
}
const placed = {
  async check({
    data,
    refs,
  }: {
    data: Placement;
    refs: Record<string, AnyEntity>;
  }) {
    checkPlacement(data, refs);
  },
};

export const rules: Rules = {
  problem: placed,
  practiceEvent: {
    async check({ data, current, refs }, reader) {
      checkPlacement(data, refs);
      if (
        current &&
        (current.data.domainId !== data.domainId ||
          current.data.activityId !== data.activityId ||
          current.data.readingItemId !== data.readingItemId)
      )
        throw new Error("EVENT_PLACEMENT_LOCKED");
      if (!current && data.readingItemId) {
        const item = await reader.get("readingItem", data.readingItemId);
        if (!item || item.deleted) throw new Error("MISSING_READING_ITEM");
      }
    },
  },
  // The contract's focusId ref is resolved by the sync kernel to a live, same-owner focus.
  // A focus may change placement without rewriting historical practice records.
  session: {
    ...placed,
    prepare({ data, current, occurredAt }) {
      if (!current || !isPomodoro(current)) return data;
      if (current.data.pomodoroPauseLimit === "expired" && !data.manual) {
        // An older offline client may still upload more timer operations after the timeout was saved.
        const sameFocusTime = data.elapsedSeconds === current.data.elapsedSeconds &&
          JSON.stringify(data.segments) === JSON.stringify(current.data.segments);
        const status = sameFocusTime && data.status === "cancelled" ? "cancelled" : "finished";
        return {
          ...data, status, endedAt: current.data.endedAt, runningSince: undefined,
          elapsedSeconds: current.data.elapsedSeconds, segments: current.data.segments,
          timerMode: "pomodoro", pomodoroPauseLimit: "expired",
        };
      }
      if (current.data.status === "paused" && ["running", "finished", "cancelled"].includes(data.status)) {
        const pauseDeadline = pomodoroPauseDeadline(current);
        const changedAt = Date.parse((data.status === "running" ? data.runningSince : data.endedAt) ?? occurredAt);
        if (pauseDeadline !== undefined && changedAt >= pauseDeadline) {
          return {
            ...data, status: "finished", endedAt: new Date(pauseDeadline).toISOString(),
            runningSince: undefined, elapsedSeconds: current.data.elapsedSeconds,
            segments: current.data.segments, timerMode: "pomodoro", pomodoroPauseLimit: "expired",
          };
        }
      }
      if (current.data.status !== "running" || !["paused", "finished", "cancelled"].includes(data.status)) return data;
      // An older client can still pause or cancel an active countdown without knowing its mode.
      const deadline = pomodoroDeadline(current);
      const lastSegment = data.segments?.at(-1)?.split("/");
      const stopped = Date.parse(data.endedAt ?? (
        lastSegment?.[0] === current.data.runningSince ? lastSegment?.[1] ?? occurredAt : occurredAt
      ));
      if (!Number.isFinite(stopped)) return data;
      const expired = deadline !== undefined && deadline <= stopped;
      if (!expired) {
        if (data.status === "paused" && current.data.pomodoroPauseLimit === "enabled" &&
            current.data.runningSince && lastSegment?.[0] !== current.data.runningSince) {
          return {
            ...data, segments: [...(current.data.segments ?? []),
              current.data.runningSince + "/" + new Date(Math.max(stopped, Date.parse(current.data.runningSince))).toISOString()],
          };
        }
        return data;
      }
      const start = current.data.runningSince;
      const end = new Date(deadline).toISOString();
      const segments = [...(current.data.segments ?? [])];
      if (start && Date.parse(start) < Date.parse(end)) segments.push(start + "/" + end);
      return {
        ...data, segments, status: "finished", endedAt: end, runningSince: undefined,
        elapsedSeconds: pomodoroSeconds,
      };
    },
  },
  progress: placed,
  solution: {
    /** A parent must be a live solution of the same problem, and the tree must stay a tree. */
    async check({ id, data }, reader) {
      let parentId = data.parentId;
      const seen = new Set([id]);
      for (let depth = 0; parentId; depth++) {
        if (depth >= 100) throw new Error("TREE_TOO_DEEP");
        if (seen.has(parentId)) throw new Error("CYCLE");
        seen.add(parentId);
        const parent = await reader.get("solution", parentId);
        if (
          !parent ||
          parent.deleted ||
          parent.data.problemId !== data.problemId
        )
          throw new Error("INVALID_PARENT");
        parentId = parent.data.parentId;
      }
    },
  },
};
