export const features = [
  { key: "home", name: "今日" },
  { key: "focus", name: "当下焦点" },
  { key: "sprint", name: "Sprint 阶段目标" },
  { key: "schedule", name: "日程" },
  { key: "practice", name: "个人推进台" },
  { key: "tasks", name: "任务" },
  { key: "achievements", name: "成就" },
  { key: "habits", name: "习惯记录库" },
  { key: "ideas", name: "想法暂存" },
  { key: "reading", name: "待研究清单" },
  { key: "checklists", name: "准备清单" },
  { key: "expenses", name: "花销" },
  { key: "treasury", name: "国库" },
  { key: "freedom", name: "自由指南灯" },
  { key: "chronicle", name: "编年史" },
  { key: "memoir", name: "回忆录" },
  { key: "excerpts", name: "书摘金句" },
  { key: "storage", name: "储物箱" },
  { key: "raw", name: "未加工信息原料" },
  { key: "monthly", name: "月报" },
  { key: "metrics", name: "每日指标" },
  { key: "days", name: "重要日子" },
  { key: "notes", name: "资料笔记" },
  { key: "thoughts", name: "个人思考" },
  { key: "departments", name: "部门与知识库" },
  { key: "academy", name: "中科院" },
  { key: "discover", name: "发现" },
  { key: "settings", name: "设置" },
] as const;
export type FeatureKey = (typeof features)[number]["key"];
export const feature = (key: string) =>
  features.find((f) => f.key === key) ?? features[0];
export type Navigate = (key: FeatureKey) => void;
