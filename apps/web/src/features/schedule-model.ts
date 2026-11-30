import {
  type CalendarEventData,
  type CalendarOccurrence,
  type CalendarWrite,
} from "../../../../modules/calendar/index.ts";
import { intervalsFor } from "../../../../modules/practice/index.ts";
import { belongsToday } from "../../../../modules/tasks/index.ts";
import { applyPatch } from "../../../../packages/contracts/edit.ts";
import {
  enqueueTogether,
  put,
  remove,
  saveEdit,
  type AnyEntity,
  type Entity,
} from "../data/entities.ts";
import type { Task } from "../data/tasks.ts";
import { nextOccurrence } from "./calendar-model.ts";

export type ScheduleTone = NonNullable<CalendarEventData["tone"]>;
export type ScheduleRepeat = NonNullable<CalendarEventData["repeat"]>;

export const TONE_LIST: readonly {
  key: ScheduleTone;
  label: string;
  swatch: string;
}[] = [
  { key: "default", label: "默认", swatch: "#9e9e9e" },
  { key: "slate", label: "灰蓝", swatch: "#7c93ad" },
  { key: "sage", label: "鼠尾草", swatch: "#769c84" },
  { key: "amber", label: "暖琥珀", swatch: "#c29457" },
  { key: "rose", label: "灰玫瑰", swatch: "#b87985" },
];

export const TONE_MAP: Readonly<Record<ScheduleTone, (typeof TONE_LIST)[number]>> = {
  default: TONE_LIST[0]!,
  slate: TONE_LIST[1]!,
  sage: TONE_LIST[2]!,
  amber: TONE_LIST[3]!,
  rose: TONE_LIST[4]!,
};

export function toneOf(tone?: string): ScheduleTone {
  return tone && tone in TONE_MAP ? (tone as ScheduleTone) : "default";
}

export const REPEAT_LABELS: Record<ScheduleRepeat, string> = {
  none: "不重复",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
};

export const WEEKDAY_OPTIONS = [
  ["1", "一"],
  ["2", "二"],
  ["3", "三"],
  ["4", "四"],
  ["5", "五"],
  ["6", "六"],
  ["7", "日"],
] as const;

export const DURATION_PRESETS = [15, 30, 45, 60, 90, 120] as const;

export function scheduleErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const map: Record<string, string> = {
    "REQUIRED:title": "请填写日程标题",
    "REQUIRED:startDay": "请选择开始日期",
    CALENDAR_INVALID_DATE_ORDER: "结束日期不能早于开始日期",
    CALENDAR_ALL_DAY_HAS_TIME: "全天日程不能同时设置具体时刻",
    "INVALID_TIME:startTime": "请填写合法的开始时间（HH:mm）",
    "INVALID_TIME:endTime": "请填写合法的结束时间（HH:mm）",
    CALENDAR_INVALID_TIME_ORDER: "同日日程的结束时间必须晚于开始时间",
    CALENDAR_INVALID_REPEAT: "重复规则配置不合法，请重新检查",
    CALENDAR_INVALID_WEEKDAYS: "每周重复请至少选择一个星期",
    CALENDAR_INVALID_REPEAT_UNTIL: "重复截止日不能早于开始日期",
    CALENDAR_DUPLICATE_OVERRIDE: "该日期已存在单次修改，请刷新后重试",
    CALENDAR_SERIES_HAS_OVERRIDES: "该重复日程含有关联的例外日程，请先刷新后重试",
    CALENDAR_OCCURRENCE_NOT_FOUND: "未找到该次日程，可能已被其他设备修改",
    CALENDAR_BATCH_TOO_LARGE: "关联例外日程超过单次修改上限（40 条），请分批处理",
  };
  return map[raw] ?? (raw || "保存日程失败，请重试");
}

const DAY_MS = 86_400_000;
const SHANGHAI_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const SHANGHAI_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function shiftDay(iso: string, delta: number): string {
  const t = Date.parse(iso + "T00:00:00Z");
  return new Date(t + delta * DAY_MS).toISOString().slice(0, 10);
}

/** 1 (Mon) .. 7 (Sun) */
export function isoWeekday(iso: string): number {
  const d = new Date(iso + "T12:00:00Z").getUTCDay();
  return d === 0 ? 7 : d;
}

export function weekdayChar(iso: string): string {
  return "日一二三四五六"[new Date(iso + "T12:00:00Z").getUTCDay()] ?? "";
}

export function weekStartMonday(iso: string): string {
  return shiftDay(iso, -(isoWeekday(iso) - 1));
}

export function weekDaysFrom(mondayIso: string): string[] {
  return Array.from({ length: 7 }, (_, i) => shiftDay(mondayIso, i));
}

export function shiftMonth(monthIso: string, delta: number): string {
  const [y, m] = monthIso.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthTitle(monthIso: string): string {
  const [y, m] = monthIso.split("-").map(Number);
  return `${y}年${m}月`;
}

/** 42 Monday-first days covering the visual calendar grid of YYYY-MM. */
export function monthGridDays(monthIso: string): string[] {
  const first = monthIso + "-01";
  const start = weekStartMonday(first);
  return Array.from({ length: 42 }, (_, i) => shiftDay(start, i));
}

export function formatDayShort(iso: string): string {
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

export function formatDayHeading(iso: string): string {
  return `${formatDayShort(iso)} · 周${weekdayChar(iso)}`;
}

export function timeToMinutes(hhmm: string | null | undefined): number {
  if (!hhmm) return 0;
  if (hhmm === "24:00") return 1440;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(1440, h * 60 + m));
}

export function minutesToTime(mins: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(mins)));
  if (clamped === 1440) return "24:00";
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function addMinutesToTime(hhmm: string, durationMin: number): string {
  const start = timeToMinutes(hhmm);
  const end = Math.min(1439, start + Math.max(5, durationMin));
  return minutesToTime(end);
}

export function formatDurationMinutes(mins?: number | null): string {
  if (!mins || mins <= 0) return "";
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

export function nowShanghaiClock(now = Date.now()): {
  day: string;
  hhmm: string;
  minutes: number;
} {
  const d = new Date(now);
  const day = SHANGHAI_DAY.format(d);
  const hhmm = SHANGHAI_CLOCK.format(d);
  return { day, hhmm, minutes: timeToMinutes(hhmm) };
}

/** Commit CalendarWrite[] produced by planEditOccurrence / planDeleteOccurrence. */
export async function commitCalendarWrites(
  writes: readonly CalendarWrite[],
  events: readonly Entity<"calendarEvent">[],
): Promise<void> {
  if (writes.length === 0) return;
  const byId = new Map(events.map((e) => [e.id, e]));
  if (writes.length === 1) {
    const w = writes[0]!;
    if (w.action === "put") {
      await put("calendarEvent", w.data, { id: w.id });
    } else if (w.action === "delete") {
      await remove({ type: "calendarEvent", id: w.id });
    } else {
      const prev = byId.get(w.id);
      const base = prev?.data ?? {};
      await saveEdit("calendarEvent", w.id, base, applyPatch(base, w.data));
    }
    return;
  }
  await enqueueTogether(
    writes.map((w) =>
      w.action === "patch"
        ? { ...w, editBase: byId.get(w.id)?.data }
        : w,
    ),
  );
}

/** All importantDays whose next occurrence from `day` lands on `day`. */
export function importantDaysOn(
  importantDays: readonly AnyEntity[],
  day: string,
): AnyEntity[] {
  return importantDays.filter(
    (e) =>
      !e.deleted &&
      e.type === "importantDay" &&
      nextOccurrence(e, day) === day,
  );
}

/** Tasks scheduled on `day` with an explicit HH:mm clock time. */
export function timedTasksOn(tasks: readonly Task[], day: string): Task[] {
  return tasks
    .filter((t) => {
      if (t.status === "discarded" || !t.scheduleTime) return false;
      if (t.schedule.kind === "day" || t.schedule.kind === "deadline") {
        return t.schedule.date === day;
      }
      return false;
    })
    .sort(
      (a, b) =>
        a.scheduleTime.localeCompare(b.scheduleTime) ||
        a.title.localeCompare(b.title, "zh-CN"),
    );
}

/** Pending tasks ready to be time-blocked onto `day` (belonging to `day` or recent, without clock time). */
export function unscheduledTasksForDay(
  tasks: readonly Task[],
  day: string,
  todayIso: string,
): Task[] {
  return tasks
    .filter((t) => {
      if (t.status !== "pending" || t.scheduleTime) return false;
      if (day === todayIso) {
        return belongsToday(t, todayIso) || t.schedule.kind === "recent";
      }
      if (t.schedule.kind === "day" || t.schedule.kind === "deadline") {
        return t.schedule.date === day;
      }
      if (t.schedule.kind === "range") {
        return t.schedule.start <= day && day <= t.schedule.end;
      }
      return t.schedule.kind === "recent";
    })
    .sort((a, b) => {
      const rank = (t: Task) =>
        t.schedule.kind === "day" || t.schedule.kind === "deadline"
          ? 0
          : t.schedule.kind === "range"
            ? 1
            : 2;
      return rank(a) - rank(b) || a.title.localeCompare(b.title, "zh-CN");
    });
}

export type ActualTraceBlock = {
  id: string;
  sessionId: string;
  title: string;
  domainName: string;
  startMin: number;
  endMin: number;
  startTime: string;
  endTime: string;
  durationMin: number;
  running: boolean;
};

/** Clip Practice session intervals to civil `day` in Asia/Shanghai (+08:00). */
export function actualTraceOn(
  sessions: readonly Entity<"session">[],
  domainsById: ReadonlyMap<string, Entity<"domain">>,
  day: string,
  now: number,
): ActualTraceBlock[] {
  const dayStartMs = Date.parse(day + "T00:00:00+08:00");
  const dayEndMs = dayStartMs + DAY_MS;
  const blocks: ActualTraceBlock[] = [];
  for (const s of sessions) {
    if (s.deleted || s.data.status === "cancelled") continue;
    const intervals = intervalsFor(s, now);
    const domain = s.data.domainId ? domainsById.get(s.data.domainId) : undefined;
    const title = s.data.title || domain?.data.name || "推进计时";
    intervals.forEach((iv, idx) => {
      const start = Math.max(dayStartMs, iv.start);
      const end = Math.min(dayEndMs, iv.end);
      if (end <= start) return;
      const startMin = Math.floor((start - dayStartMs) / 60_000);
      const endMin = Math.max(startMin + 1, Math.ceil((end - dayStartMs) / 60_000));
      const durationMin = Math.max(1, Math.round((end - start) / 60_000));
      blocks.push({
        id: `${s.id}:${idx}`,
        sessionId: s.id,
        title,
        domainName: domain?.data.name ?? "",
        startMin,
        endMin: Math.min(1440, endMin),
        startTime: minutesToTime(startMin),
        endTime: minutesToTime(Math.min(1440, endMin)),
        durationMin,
        running: s.data.status === "running" && iv.end === now,
      });
    });
  }
  return blocks.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}

export type UnifiedTimelineItem =
  | {
      kind: "event";
      key: string;
      startMin: number;
      endMin: number;
      startTime: string;
      endTime: string;
      isPast: boolean;
      occurrence: CalendarOccurrence;
    }
  | {
      kind: "task";
      key: string;
      startMin: number;
      endMin: number;
      startTime: string;
      endTime: string;
      isPast: boolean;
      task: Task;
    }
  | {
      kind: "trace";
      key: string;
      startMin: number;
      endMin: number;
      startTime: string;
      endTime: string;
      isPast: boolean;
      trace: ActualTraceBlock;
    };

export function isSlotPast(
  day: string,
  endMin: number,
  todayIso: string,
  nowMin: number,
): boolean {
  if (day < todayIso) return true;
  if (day > todayIso) return false;
  return endMin <= nowMin;
}

export function buildTimedTimeline(
  day: string,
  timedOccurrences: readonly CalendarOccurrence[],
  timedTasks: readonly Task[],
  traces: readonly ActualTraceBlock[],
  showTraces: boolean,
  todayIso: string,
  nowMin: number,
): UnifiedTimelineItem[] {
  const list: UnifiedTimelineItem[] = [];
  for (const occ of timedOccurrences) {
    if (occ.allDay) continue;
    const startMin = timeToMinutes(occ.startTime);
    const endMin = occ.endTime ? timeToMinutes(occ.endTime) : Math.min(1440, startMin + 45);
    list.push({
      kind: "event",
      key: `ev:${occ.sourceId}:${occ.occurrenceDay}:${occ.day}`,
      startMin,
      endMin,
      startTime: occ.startTime ?? "00:00",
      endTime: occ.endTime ?? "",
      isPast: isSlotPast(day, endMin, todayIso, nowMin),
      occurrence: occ,
    });
  }
  for (const task of timedTasks) {
    const startMin = timeToMinutes(task.scheduleTime);
    const dur = task.scheduleDuration ?? 30;
    const endMin = Math.min(1440, startMin + dur);
    list.push({
      kind: "task",
      key: `tk:${task.id}`,
      startMin,
      endMin,
      startTime: task.scheduleTime,
      endTime: task.scheduleDuration ? minutesToTime(endMin) : "",
      isPast: task.status === "completed" || isSlotPast(day, endMin, todayIso, nowMin),
      task,
    });
  }
  if (showTraces) {
    for (const trace of traces) {
      list.push({
        kind: "trace",
        key: `tr:${trace.id}`,
        startMin: trace.startMin,
        endMin: trace.endMin,
        startTime: trace.startTime,
        endTime: trace.endTime,
        isPast: !trace.running && isSlotPast(day, trace.endMin, todayIso, nowMin),
        trace,
      });
    }
  }
  return list.sort(
    (a, b) =>
      a.startMin - b.startMin ||
      (a.kind === "event" ? 0 : a.kind === "task" ? 1 : 2) -
        (b.kind === "event" ? 0 : b.kind === "task" ? 1 : 2) ||
      a.key.localeCompare(b.key),
  );
}

/** Suggest up to 3 open half-hour slots on `day` for quick task Time-blocking. */
export function suggestFreeSlots(
  day: string,
  timedOccurrences: readonly CalendarOccurrence[],
  timedTasks: readonly Task[],
  durationMin: number,
  todayIso: string,
  nowMin: number,
): string[] {
  const busy: [number, number][] = [];
  for (const occ of timedOccurrences) {
    if (occ.allDay) continue;
    const s = timeToMinutes(occ.startTime);
    const e = occ.endTime ? timeToMinutes(occ.endTime) : Math.min(1440, s + 45);
    busy.push([s, e]);
  }
  for (const t of timedTasks) {
    const s = timeToMinutes(t.scheduleTime);
    const e = Math.min(1440, s + (t.scheduleDuration ?? 30));
    busy.push([s, e]);
  }
  const earliest =
    day === todayIso
      ? Math.max(8 * 60, Math.ceil(nowMin / 30) * 30)
      : 9 * 60;
  const slots: string[] = [];
  for (let start = earliest; start + durationMin <= 22 * 60 && slots.length < 3; start += 30) {
    const end = start + durationMin;
    const collides = busy.some(([bs, be]) => start < be && end > bs);
    if (!collides) {
      slots.push(minutesToTime(start));
      start += Math.max(30, durationMin) - 30;
    }
  }
  if (slots.length === 0) {
    slots.push(minutesToTime(Math.min(21 * 60, earliest)));
  }
  return slots;
}
