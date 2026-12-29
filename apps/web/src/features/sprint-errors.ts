export function sprintErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const code = raw.trim();
  const map: Record<string, string> = {
    "TOO_LONG:domains": "每期最多关联 20 个领域。",
    DUPLICATE_ACTIVE_SPRINT: "当前已有进行中的 Sprint，请先结束当前期再开启下一期。",
    SPRINT_UNIT_LOCKED: "这条副线已有记录，更换单位请新建副线。",
    SPRINT_ORPHAN: "这条记录缺少所属计划，请先核对同步和备份。",
    SPRINT_UNIT_CHANGED: "单位已变化，请保留原记录，核对后再填写。",
    SPRINT_REVIEW_REQUIRED: "本期记录已变化，请先同步并重新核对，再结束本期。",
    SPRINT_DATE_REVIEW_REQUIRED: "计划有变化，请核对任务实际完成日期。",
    SPRINT_UNIT_REVIEW_REQUIRED: "请核对副线的原单位后重新保存。",
    SPRINT_START_LOCKED: "已有完成的节点，不能平移发车日；可调整截止日或撤销完成后再修改。",
    INVALID_SPRINT_PLAN_DAY: "有节点的计划日超出了新周期范围，请先调整节点计划日。",
    INVALID_SPRINT_COMPLETED_DAY: "有节点的完成日超出了周期范围。",
    "MISSING_REFERENCE:domainId": "计划关联的领域已移除，请核对领域。",
    INVALID_SPRINT_AMOUNT: "请核对打卡数量，范围为 0 到 1 万亿。",
    INVALID_SPRINT_LINE_KIND: "请核对主线与副线的记录类型。",
    SPRINT_ENTRY_OUT_OF_RANGE: "实际完成日或打卡日超出范围，请核对本期起止日期。",
    SPRINT_FUTURE_RECORD: "不能提前填写未来日期的完成记录。",
    SPRINT_CLOSED: "该 Sprint 已结束或归档，如需修改请先重新打开。",
    REFERENCED_BY_LIVE_RECORD: "当前项目下仍有未移走的子项，请先移走或删除子项后再删除。",
    DUPLICATE_SPRINT_ENTRY: "当天已有打卡记录，请刷新后直接编辑原记录。",
    INVALID_SPRINT_DURATION: "周期必须包含 21 到 42 天（3–6 周），含首尾两天。",
    INVALID_SPRINT_TITLE: "请填写 Sprint 名称与阶段目标。",
    INVALID_SPRINT_WEIGHT: "权重必须为大于等于 0 的数字。",
    INVALID_SPRINT_TOTAL: "副线总量必须大于 0。",
    INVALID_SPRINT_DAILY: "副线每日定量必须大于 0。",
    INVALID_SPRINT_MILESTONES: "里程碑数值必须为正数、严格递增且不超过总量，标签与数值数量一致。",
    INVALID_SPRINT_MOVE: "不能跨 Sprint 移动或更改线路类型。",
    DUPLICATE_SPRINT_MAIN_LINE: "本期已存在主线。",
    INVALID_SPRINT_CLOSED_DAY: "结束日期必须在周期内且不得晚于今天。",
    INVALID_DAY: "日期格式不正确，请重新选择。",
  };
  for (const [key, msg] of Object.entries(map)) {
    if (code.includes(key)) return msg;
  }
  return code || "操作失败，请稍后重试。";
}
