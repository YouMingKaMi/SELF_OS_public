import type { Data, Pending } from "../data/entities.ts";
import { money } from "./finance-model.ts";

export const KIND_LABELS: Record<string, string> = {
  sprint: "Sprint 计划", sprintLine: "Sprint 线路", sprintStage: "Sprint 阶段",
  sprintNode: "Sprint 节点", sprintEntry: "Sprint 打卡",
  department: "部门", workspaceConfig: "工作区配置", domain: "领域", activity: "子领域",
  problem: "问题", solution: "方案", practiceEvent: "推进事件", session: "计时记录",
  progress: "进展", taskList: "任务清单", task: "任务", checklist: "准备清单",
  checklistRun: "清单勾选", focus: "当下焦点", achievement: "成就", habit: "习惯",
  habitRule: "习惯规则", habitLog: "习惯打卡", budget: "月度预算", category: "消费分类",
  expense: "消费", recurringExpense: "固定支出", wallet: "国库账户", asset: "资产",
  assetPrice: "资产行情", walletEntry: "国库记录", document: "文章", journal: "每日记录",
  idea: "想法", memoir: "回忆录", excerpt: "书摘金句", readingItem: "收藏",
  metric: "指标", metricLog: "指标记录", importantDay: "重要日子", calendarEvent: "日程",
  storageBox: "储物箱", storageItem: "储物物品",
};

const TITLE_KEYS = ["title", "name", "text", "body"];
const FIELD_LABELS: Record<string, string> = {
  amount: "当日数量", recordedUnit: "记录单位", completedOn: "实际完成日", completedDay: "完成日偏移",
  closedDay: "实际结束日", result: "复盘", planDay: "计划日偏移", total: "总目标", weight: "权重",
  daily: "每日目标", unit: "单位", goal: "阶段目标", why: "初衷", order: "顺序", meta: "说明",
  title: "标题", name: "名称", body: "内容", text: "内容", note: "备注", status: "状态",
  day: "日期", startDay: "日期", scheduleDate: "日期", endDay: "结束日期", scheduleTime: "时间",
  startedAt: "开始时间", endedAt: "结束时间", elapsedSeconds: "时长", timerMode: "计时模式",
  archived: "归档", checked: "勾选", value: "数值", amountMinor: "金额", quantity: "数量", location: "地点",
};
const STATUS_LABELS: Record<string, string> = {
  pending: "待办", done: "已完成", running: "进行中", paused: "已暂停",
  finished: "已完成", cancelled: "已取消", active: "进行中", resolved: "已解决",
  discarded: "已废弃", completed: "已完成", archived: "已归档",
};

function firstText(sources: (Data | undefined)[], keys: string[]) {
  for (const data of sources) {
    for (const key of keys) {
      const value = data?.[key];
      if (typeof value === "string" && value.trim()) return Array.from(value.trim()).slice(0, 60).join("");
    }
  }
}

function localTime(stamp: string) {
  const date = new Date(stamp);
  if (Number.isNaN(date.getTime())) return stamp;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function orderedKeys(data: Data, type: string) {
  const priority = type === "session" ? ["status", "endedAt", "elapsedSeconds", ...TITLE_KEYS]
    : type === "sprintEntry" ? ["day", "amount", "recordedUnit", "note"]
    : type === "sprint" ? ["name", "status", "closedDay", "result", "goal"]
    : type === "sprintNode" ? ["title", "completedOn", "planDay", "meta"]
    : TITLE_KEYS;
  const keys = [...priority.filter((key) => Object.hasOwn(data, key)),
    ...Object.keys(data).filter((key) => !priority.includes(key)).sort()];
  // Compare facts, not foreign keys or the (potentially very long) close proof.
  return type.startsWith("sprint") ? keys.filter(key =>
    key !== "closeBasis" && !key.endsWith("Id") && !(key === "completedDay" && "completedOn" in data)) : keys;
}

function fieldValue(key: string, value: Data[string]): string {
  if (value === undefined) return "未设置";
  if (value === null) return "已清空";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (Array.isArray(value)) return value.length ? value.map((item) => fieldValue(key, item)).join("、") : "空列表";
  if (typeof value === "object") {
    return Object.keys(value).sort().map((k) => `${k}＝${fieldValue(k, (value as Data)[k])}`).join("、");
  }
  if (key === "elapsedSeconds" && typeof value === "number") {
    const seconds = Math.trunc(value);
    if (seconds < 60) return `${seconds} 秒`;
    const remainder = seconds % 60;
    return `${Math.floor(seconds / 60)} 分钟` + (remainder ? ` ${remainder} 秒` : "");
  }
  const text = String(value);
  if (key === "status" && Object.hasOwn(STATUS_LABELS, text)) return STATUS_LABELS[text];
  if (key === "timerMode" && text === "pomodoro") return "番茄钟";
  if (key === "amountMinor" && /^-?\d+$/.test(text)) return money(text);
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? localTime(text) : text;
}

function summaryLines(type: string, data: Data, keys: string[]) {
  const lines = keys.slice(0, 4).map((key) => {
    const label = Object.hasOwn(FIELD_LABELS, key) ? FIELD_LABELS[key] : key;
    const text = fieldValue(key, data[key]);
    if ((type === "sprint" && key === "result") || (type === "sprintEntry" && key === "note"))
      return label + "：" + text;
    const value = Array.from(text);
    return `${label}：${value.length > 160 ? value.slice(0, 160).join("") + "…" : value.join("")}`;
  });
  if (keys.length > 4) lines.push(`等 ${keys.length} 项`);
  return lines.length ? lines : ["无字段明细"];
}

export function pendingSummary(op: Pending, localData?: Data) {
  const sources = [op.data, op.recoveryDraft?.data, op.server?.data, localData];
  const name = firstText(sources, TITLE_KEYS) ?? firstText(sources, ["day", "startDay"]);
  const kind = KIND_LABELS[op.entityType] ?? "记录";
  const deleting = op.action === "delete" || op.recoveryDraft?.deleted === true;
  const action = deleting ? "删除" : op.baseVersion === 0 ? "新建" : "修改";
  const session = op.entityType === "session";
  const edit = op.recoveryDraft?.data ?? op.data ?? {};
  const data: Data = op.entityType === "sprintEntry"
    ? { day: localData?.day, amount: localData?.amount, recordedUnit: localData?.recordedUnit, ...edit }
    : edit;
  const keys = deleting ? [] : orderedKeys(data, op.entityType);

  let server;
  if (op.server) {
    const { data: current, updatedAt, version, deleted } = op.server;
    const serverKeys = keys.length ? [...keys] : orderedKeys(current, op.entityType);
    if (session && current.elapsedSeconds !== undefined && !serverKeys.includes("elapsedSeconds")) {
      serverKeys.splice(3, 0, "elapsedSeconds");
    }
    server = {
      metadata: `v${version} · ${localTime(updatedAt)}`,
      lines: deleted ? ["已移入回收站"] : summaryLines(op.entityType, current, serverKeys),
    };
  }

  return {
    title: name ? `${kind} · ${name}` : kind,
    metadata: `${action} · ${localTime(op.occurredAt)}`,
    local: deleting ? ["删除此记录"] : summaryLines(op.entityType, data, keys),
    server,
  };
}
