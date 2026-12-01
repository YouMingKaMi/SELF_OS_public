import { net } from "../../modules/finance/index.ts";
import type { AnyEntity, EntityType } from "../../packages/contracts/entities.ts";

const knowledge = {
  monthly: "月报",
  thoughts: "个人思考",
  memoir: "回忆录",
  raw: "未加工信息原料",
  chronicle: "编年史",
  ideas: "想法暂存",
  notes: "资料笔记",
  reading: "阅读清单",
  excerpts: "书摘金句",
};
const labels = {
  ...knowledge,
  practice: "实践",
  focus: "当下焦点",
  tasks: "任务",
  habits: "习惯",
  schedule: "日程",
  achievements: "成就",
  storage: "储物箱",
  finance: "财务",
};
export type Section = keyof typeof labels;
export type Scope = Section | "core" | "all";
export type TimelineKind = "raw" | "chronicle" | "ideas" | "all";
export const sections = Object.keys(labels) as Section[];
export const scopes: Scope[] = ["core", ...sections, "all"];
export const timelineKinds: TimelineKind[] = ["raw", "chronicle", "ideas", "all"];

type Classification = readonly [section: Section, prefix: string];
const documentKinds: Record<string, Classification> = {
  monthly: ["monthly", "M"], thought: ["thoughts", "T"], note: ["notes", "N"],
};
const journalKinds: Record<string, Classification> = {
  raw: ["raw", "RAW"], chronicle: ["chronicle", "CHR"],
};
const types: Partial<Record<EntityType, Classification>> = {
  memoir: ["memoir", "R"],
  idea: ["ideas", "I"],
  readingItem: ["reading", "B"],
  excerpt: ["excerpts", "Q"],
  domain: ["practice", "D"],
  problem: ["practice", "P"],
  solution: ["practice", "S"],
  progress: ["practice", "PR"],
  focus: ["focus", "F"],
  task: ["tasks", "TASK"],
  taskList: ["tasks", "TL"],
  habit: ["habits", "H"],
  calendarEvent: ["schedule", "CAL"],
  importantDay: ["schedule", "DAY"],
  achievement: ["achievements", "ACH"],
  storageBox: ["storage", "BOX"],
  storageItem: ["storage", "ITEM"],
  wallet: ["finance", "W"],
  budget: ["finance", "BUD"],
  expense: ["finance", "EXP"],
  asset: ["finance", "ASSET"],
  recurringExpense: ["finance", "RECUR"],
};
const practiceTypes = new Set<EntityType>(["domain", "problem", "solution", "progress", "focus"]);
const knowledgeSections = Object.keys(knowledge) as (keyof typeof knowledge)[];
const coreSections = new Set<Section>([...knowledgeSections, "practice", "focus"]);
const periods: Record<string, [number, string]> = {
  high_school: [0, "高中"],
  middle_school: [1, "初中"],
  primary_and_below: [2, "小学及以前"],
};

type Entry = {
  entity: AnyEntity;
  section: Section;
  shortId: string;
  date: string;
  sortDate: string;
  title: string;
  body: string;
  tags: string[];
};
type DateRange = { from?: string; to?: string };

function field(entity: AnyEntity, key: string): string {
  const value = entity.data[key];
  return typeof value === "string" ? value : "";
}

function classification(entity: AnyEntity): Classification | undefined {
  if (entity.type === "document" || entity.type === "journal") {
    const kinds = entity.type === "document" ? documentKinds : journalKinds;
    const kind = field(entity, "kind");
    return Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  }
  return types[entity.type];
}

function bodyOf(entity: AnyEntity): string {
  if (entity.type === "excerpt") {
    const details = [
      ["来源", field(entity, "source")],
      ["作者", field(entity, "author")],
      ["位置", field(entity, "location")],
      ["想法", field(entity, "thought")],
    ].filter(([, value]) => value).map(([label, value]) => `${label}：${value}`);
    return [field(entity, "text"), ...details].join("\n\n");
  }
  const { data } = entity;
  const keys = {
    memoir: ["detail"],
    domain: ["goal"],
    problem: ["note"],
    solution: ["reason"],
    focus: ["summary", "nextAction", "acceptanceCriteria", "acceptanceItems"],
    achievement: ["description", "note"],
    calendarEvent: ["location", "note"],
    storageBox: ["zone", "location"],
    storageItem: ["aliases", "note"],
    habit: ["items"],
  } satisfies Partial<Record<EntityType, string[]>>;
  const fields: Partial<Record<EntityType, string[]>> = keys;
  return (fields[entity.type] ?? ["body", "note"])
    .flatMap((key) => {
      const value = data[key];
      return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
    })
    .filter(Boolean)
    .join("\n\n");
}

function sortDateOf(entity: AnyEntity): string {
  return field(entity, "month") || field(entity, "day") || field(entity, "startDay") ||
    field(entity, "scheduleDate") || field(entity, "scheduleStart") || field(entity, "date") ||
    entity.updatedAt;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function newestFirst(a: Entry, b: Entry): number {
  return compare(b.sortDate, a.sortDate) || compare(a.entity.id, b.entity.id);
}

function periodOf(entity: AnyEntity): [number, string] {
  return periods[field(entity, "period")] ?? [3, "—"];
}

function orderOf(entity: AnyEntity): number {
  return typeof entity.data.order === "number" ? entity.data.order : 0;
}

function indexOrder(a: Entry, b: Entry): number {
  if (a.section === "memoir" && b.section === "memoir") {
    return periodOf(a.entity)[0] - periodOf(b.entity)[0] ||
      orderOf(a.entity) - orderOf(b.entity) ||
      compare(b.entity.updatedAt, a.entity.updatedAt) || compare(a.entity.id, b.entity.id);
  }
  return newestFirst(a, b);
}

function index(entities: readonly AnyEntity[], scope: Scope = "all"): Entry[] {
  const groups = new Map<string, Entry[]>();
  for (const entity of entities) {
    if (entity.deleted) continue;
    const category = classification(entity);
    if (!category) continue;
    const [section, prefix] = category;
    if (!inScope(section, entity.type, scope)) continue;
    const sortDate = sortDateOf(entity);
    const date = sortDate.slice(0, 10);
    const body = bodyOf(entity);
    const tags = entity.data.tags;
    const dated = section === "raw" || section === "chronicle";
    const group = dated ? `${prefix}-${date}` : prefix;
    const entry = {
      entity, section, date, sortDate, body, shortId: "",
      title: field(entity, "title") || field(entity, "name") || labels[section],
      tags: Array.isArray(tags) ? tags : [],
    };
    const entries = groups.get(group);
    if (entries) entries.push(entry);
    else groups.set(group, [entry]);
  }
  return [...groups].flatMap(([prefix, entries]) =>
    entries.sort(indexOrder).map((entry, i) => ({
      ...entry,
      shortId: entry.section === "raw" || entry.section === "chronicle"
        ? prefix + (i === 0 ? "" : `-${i + 1}`)
        : `${prefix}-${String(i + 1).padStart(2, "0")}`,
    }))
  );
}

function charCount(text: string): number {
  let size = 0;
  for (const _ of text) size++;
  return size;
}

function take(text: string, count: number, offset = 0): string {
  let start = 0;
  let end = 0;
  let position = 0;
  for (const char of text) {
    if (position === offset + count) break;
    end += char.length;
    if (position < offset) start = end;
    position++;
  }
  return text.slice(start, end);
}

function clipped(text: string, max: number): string {
  const head = take(text, max);
  return head.length < text.length ? take(head, max - 1) + "…" : head;
}

function inline(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function cell(text: string, max = 120): string {
  return clipped(inline(text), max).replaceAll("|", "\\|") || "—";
}

function literal(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type Heading = { level: number; title: string; index: number };
function headings(text: string): Heading[] {
  const result: Heading[] = [];
  let fence: string | undefined;
  for (const line of text.matchAll(/^.*$/gm)) {
    const marker = line[0].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    const heading = line[0].match(/^ {0,3}(#{1,4})(?:[ \t]+|$)(.*)$/);
    if (heading) {
      result.push({
        level: heading[1].length,
        title: heading[2].replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim(),
        index: line.index,
      });
    }
  }
  return result;
}

function summary(text: string): string {
  const outline = headings(text).map(({ title }) => title).filter(Boolean);
  const first = inline(text.trimStart().split(/\r?\n/, 1)[0]);
  const sentence = first.match(/^.*?[。！？!?]|^.*?\.(?=\s|$)/)?.[0] ?? first;
  return cell(outline.join(" / ") || sentence, 70);
}

function listing(title: string, rows: string[]): string {
  return `## ${title}\n${rows.length ? rows.map((row) => "- " + row).join("\n") : "无"}`;
}

function counts(entries: Entry[], sections: readonly Section[]): string {
  const totals = new Map<Section, number>();
  for (const { section } of entries) totals.set(section, (totals.get(section) ?? 0) + 1);
  return sections.map((key) => `${labels[key]} ${totals.get(key) ?? 0}`).join(" · ");
}

export function renderStatus(meta: { cursor?: string; syncedAt?: string }, entities: readonly AnyEntity[]): string {
  return [
    "# 本地知识库",
    `同步时间 ${meta.syncedAt || "尚未同步"} · 游标 ${meta.cursor ?? "0"}`,
    counts(index(entities, "core"), [...coreSections]),
  ].join("\n\n");
}

function shiftDay(day: string, days: number): string {
  const ms = Date.parse(day + "T00:00:00Z") + days * 86_400_000;
  return new Date(Math.max(ms, Date.parse("0000-01-01T00:00:00Z"))).toISOString().slice(0, 10);
}

function inRange(entry: Entry, { from, to }: DateRange): boolean {
  // A monthly report overlaps every date in its month.
  const date = entry.date;
  return (!from || date >= from.slice(0, date.length)) &&
    (!to || date.slice(0, to.length) <= to.slice(0, date.length));
}

function overviewRow(entry: Entry): string {
  return `${entry.shortId} | ${entry.date} | ${cell(entry.title)}`;
}

function excerptRow(entry: Entry): string {
  const attribution = ["source", "author"]
    .map((key) => clipped(inline(field(entry.entity, key)), 24))
    .filter(Boolean)
    .join(" · ");
  const suffix = attribution ? `（${attribution}）` : "";
  const quote = clipped(inline(field(entry.entity, "text")), 100 - charCount(suffix));
  return `${entry.shortId} | ${entry.date} | ${cell(quote + suffix, 100)}`;
}

function tagsOf(entry: Entry): string {
  return entry.tags.length ? `[${cell(entry.tags.join(", "), 100)}]` : "—";
}

export function renderPortrait(
  entities: readonly AnyEntity[],
  { days = 14, nowDay }: { days?: number; nowDay?: string } = {},
): string {
  const entries = index(entities, "core");
  const group = (section: Section) => entries.filter((entry) => entry.section === section);
  const journal = entries.filter((entry) => entry.section === "raw" || entry.section === "chronicle")
    .sort(newestFirst);
  const end = nowDay ?? journal[0]?.date;
  const recent = end ? journal.filter((entry) => inRange(entry, {
    to: end, from: shiftDay(end, 1 - days),
  })) : [];
  const pending = group("ideas").filter(({ entity }) => entity.data.status === "pending").slice(0, 15);
  const problems = group("practice").filter(({ entity }) =>
    entity.type === "problem" && ["active", "pending"].includes(field(entity, "status")));
  const focus = group("focus").filter(({ entity }) => entity.data.status === "active");
  const activeDomains = new Set([...problems, ...focus].map(({ entity }) => field(entity, "domainId")));
  const domains = group("practice").filter(({ entity }) =>
    entity.type === "domain" && (entity.data.focused === true || activeDomains.has(entity.id)));
  const excerpts = group("excerpts").sort((a, b) =>
    Number(b.entity.data.starred === true) - Number(a.entity.data.starred === true) || newestFirst(a, b));
  const reading = group("reading");
  const read = reading.filter(({ entity }) => entity.data.status === "read").length;
  const unread = reading.filter(({ entity }) => entity.data.status === "unread").length;
  return [
    "# 个人知识库概览",
    counts(entries, knowledgeSections),
    listing("月报目录", group("monthly").map((entry) =>
      `${overviewRow(entry)} | ${charCount(entry.body)}字 | ${summary(entry.body)}`)),
    listing("个人思考目录", group("thoughts").map((entry) =>
      `${overviewRow(entry)} | ${tagsOf(entry)} | ${charCount(entry.body)}字 | ${summary(entry.body)}`)),
    listing("回忆录目录", group("memoir").map((entry) =>
      `${entry.shortId} | ${periodOf(entry.entity)[1]} | ${cell(entry.title)} | ${cell(field(entry.entity, "approxTime"))} | ${charCount(entry.body)}字`)),
    listing("近期未加工信息原料与编年史", recent.map((entry) =>
      `${entry.shortId} | ${entry.date} | ${cell(entry.body, 220)}`)) +
      (recent.length ? "\n\n使用 `timeline` 查看时间线，或用 `read <ID>` 阅读全文。" : ""),
    listing("待消化想法暂存", pending.map((entry) =>
      `${entry.shortId} | ${entry.date} | ${cell(entry.body, 100)}`)),
    listing("当前实践领域与焦点", [...domains, ...problems, ...focus].map((entry) => {
      const text = entry.entity.type === "focus" ? field(entry.entity, "summary") : entry.body;
      return `${entry.shortId} | ${cell(entry.title)}${text ? ` | ${cell(text, 140)}` : ""}`;
    })),
    listing("书摘金句摘录", excerpts.slice(0, 6).map(excerptRow)),
    listing("资料笔记与阅读清单", [
      ...group("notes").slice(0, 12).map(overviewRow),
      `待读 ${unread} · 已读 ${read}`,
      ...reading.slice(0, 8).map((entry) => `${entry.shortId} | ${cell(entry.title)}`),
    ]),
  ].join("\n\n");
}

function inScope(section: Section, type: EntityType, scope: Scope): boolean {
  if (scope === "core") return coreSections.has(section);
  if (scope === "all") return section !== "finance";
  if (scope === "practice") return practiceTypes.has(type);
  return section === scope;
}

function priority(section: Section): number {
  if (section === "thoughts" || section === "monthly") return 2;
  return ["memoir", "raw", "ideas"].includes(section) ? 1 : 0;
}

function snippet(body: string, match?: RegExpExecArray): string {
  if (!match) return cell(body, 160);
  const context = Math.max(0, 78 - Math.floor(charCount(match[0]) / 2));
  const left = [...body.slice(Math.max(0, match.index - 2 * context), match.index)]
    .slice(-context).join("");
  const start = match.index - left.length;
  const window = take(body.slice(start), 158);
  return cell((start ? "…" : "") + window + (start + window.length < body.length ? "…" : ""), 160);
}

export function renderSearch(
  entities: readonly AnyEntity[],
  query: string,
  { scope = "core", limit = 12, from, to }: DateRange & { scope?: Scope; limit?: number } = {},
): string {
  const words = query.trim().split(/\s+/u).filter(Boolean);
  if (!words.length) throw new Error("请输入搜索词。");
  const unique = new Map(words.map((word) => [word.toLowerCase(), word]));
  const terms = [...unique.values()].map((word) => new RegExp(literal(word), "iu"));
  const hits = index(entities, scope).filter((entry) => inRange(entry, { from, to }))
    .flatMap((entry) => {
      let matched = 0;
      let weight = 0;
      let best: RegExpExecArray | undefined;
      let bestWeight = -1;
      const body = inline(entry.body);
      for (const term of terms) {
        const title = term.test(entry.title);
        const tag = entry.tags.some((value) => term.test(value));
        const match = term.exec(body);
        const score = title ? 3 : tag ? 2 : match ? 1 : 0;
        if (score) {
          matched++;
          weight += score;
        }
        if (match && (score > bestWeight ||
          (score === bestWeight && match[0].length > (best?.[0].length ?? 0)))) {
          best = match;
          bestWeight = score;
        }
      }
      return matched ? [{ entry, matched, weight, body, best }] : [];
    })
    .sort((a, b) => b.matched - a.matched || b.weight - a.weight ||
      priority(b.entry.section) - priority(a.entry.section) || newestFirst(a.entry, b.entry));
  return listing(`搜索结果（${hits.length}）`, hits.slice(0, limit).map(({ entry, body, best }) =>
    `${entry.shortId} | ${labels[entry.section]} | ${entry.date} | ${cell(entry.title)} | ${charCount(entry.body)}字\n  ${snippet(body, best)}`));
}

export function renderRead(
  entities: readonly AnyEntity[],
  ids: readonly string[],
  { outline = false, section, offset = 0, maxChars = 6000 }:
    { outline?: boolean; section?: string; offset?: number; maxChars?: number } = {},
): string {
  const lookup = new Map<string, Entry>();
  for (const entry of index(entities)) {
    lookup.set(entry.shortId.toLowerCase(), entry);
    lookup.set(entry.entity.id.toLowerCase(), entry);
  }
  return ids.map((id) => {
    const entry = lookup.get(id.toLowerCase());
    if (!entry) return `未找到记录 ${cell(id)}。`;
    const header = `## ${entry.shortId} | ${cell(entry.title)}\n${entry.date} | ${tagsOf(entry)} | ${charCount(entry.body)}字`;
    const headingsInBody = outline || section ? headings(entry.body) : [];
    if (outline) {
      const rows = headingsInBody.map(({ level, title, index }) =>
        `${"  ".repeat(level - 1)}- ${cell(title)}（偏移 ${charCount(entry.body.slice(0, index))}）`);
      return `${header}\n\n${rows.join("\n") || "无 Markdown 标题。"}`;
    }
    let body = entry.body;
    if (section) {
      const term = literal(section.trim());
      const exact = new RegExp(`^${term}$`, "iu");
      const partial = new RegExp(term, "iu");
      let i = headingsInBody.findIndex(({ title }) => exact.test(title));
      if (i === -1) i = headingsInBody.findIndex(({ title }) => partial.test(title));
      if (i === -1) return `${header}\n\n未找到章节 ${cell(section)}。`;
      const start = headingsInBody[i];
      const end = headingsInBody.slice(i + 1).find(({ level }) => level <= start.level);
      body = body.slice(start.index, end?.index).trimEnd();
    }
    const slice = take(body, maxChars, offset);
    if (!slice) return `${header}\n\n${body ? "偏移处无正文。" : "无正文。"}`;
    const next = offset + charCount(slice);
    const more = next < charCount(body) ? `\n\n> ${entry.shortId} 续读：\`--offset ${next}\`` : "";
    return `${header}\n\n${slice}${more}`;
  }).join("\n\n");
}

export function renderTimeline(
  entities: readonly AnyEntity[],
  { days = 14, from, to, kind = "all", maxChars = 8000 }:
    DateRange & { days?: number; kind?: TimelineKind; maxChars?: number } = {},
): string {
  const timeline = index(entities, "core").filter((entry) =>
    entry.section === "raw" || entry.section === "chronicle" || entry.section === "ideas")
    .sort(newestFirst);
  const latest = timeline[0]?.date;
  const range = !from && !to && latest
    ? { from: shiftDay(latest, 1 - days), to: latest }
    : { from, to };
  const entries = timeline.filter((entry) => (kind === "all" || entry.section === kind) && inRange(entry, range));
  let output = "## 时间线";
  const hint = (entry: Entry) => `\n\n> 时间线已截断，使用 \`read ${entry.shortId}\` 阅读该条全文。`;
  for (const [i, entry] of entries.entries()) {
    const block = `\n\n### ${entry.shortId} | ${entry.date} | ${labels[entry.section]}\n${entry.body}`;
    const next = entries[i + 1];
    if (charCount(output + block) + (next ? charCount(hint(next)) : 0) <= maxChars) {
      output += block;
    } else {
      const message = hint(entry);
      const room = maxChars - charCount(output) - charCount(message);
      if (room < 0) return clipped(output + message, maxChars);
      return output + take(block, room).trimEnd() + message;
    }
  }
  return clipped(entries.length ? output : output + "\n无", maxChars);
}

function cny(minor: bigint): string {
  const sign = minor < 0n ? "-" : "";
  const amount = minor < 0n ? -minor : minor;
  return `${sign}¥${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

function financeSummary(entities: readonly AnyEntity[], limit: number, offset: number, nowDay?: string): string {
  const active = entities.filter((entity) => !entity.deleted);
  const wallets = active.filter((entity) => entity.type === "wallet")
    .sort((a, b) => compare(field(a, "name"), field(b, "name")) || compare(a.id, b.id));
  const budgets = active.filter((entity) => entity.type === "budget")
    .sort((a, b) => compare(field(b, "month"), field(a, "month")) ||
      compare(b.updatedAt, a.updatedAt) || compare(a.id, b.id));
  const latestBudgets = [...new Set(budgets.map((entry) => field(entry, "month")))].slice(0, 2);
  const expenses = active.filter((entity) => entity.type === "expense");
  const latest = expenses.reduce((day, entity) => {
    const date = field(entity, "day");
    return date > day ? date : day;
  }, "");
  const month = (nowDay || latest).slice(0, 7);
  const months = month ? [month, shiftDay(month + "-01", -1).slice(0, 7)] : [];
  const totals = new Map(months.map((key) => [key, 0n]));
  for (const expense of expenses) {
    const day = field(expense, "day");
    const key = day.slice(0, 7);
    const total = totals.get(key);
    if (total !== undefined && (!nowDay || day <= nowDay)) totals.set(key, total + net(expense));
  }
  return [
    listing(`活跃钱包（${wallets.length}）`, wallets.slice(offset, offset + limit)
      .map((wallet) => `${cell(field(wallet, "name"))} | ${cell(field(wallet, "currency"))}`)) +
      (offset + limit < wallets.length ? `\n\n下一页 \`--offset ${offset + limit}\`` : ""),
    listing("最近预算", latestBudgets.map((key) => {
      const budget = budgets.find((entry) => field(entry, "month") === key)!;
      return `${key} | ${cny(BigInt(field(budget, "amountMinor")))}`;
    })),
    listing("近两个月净支出", [...totals].map(([key, total]) => `${key} | ${cny(total)}`)),
  ].join("\n\n");
}

export function renderList(
  entities: readonly AnyEntity[],
  section: Section,
  { limit = 30, offset = 0, nowDay }: { limit?: number; offset?: number; nowDay?: string } = {},
): string {
  if (section === "finance") return financeSummary(entities, limit, offset, nowDay);
  const entries = index(entities, section).sort(indexOrder);
  const next = limit + offset;
  const rows = entries.slice(offset, next).map((entry) => {
    if (entry.section === "excerpts") return excerptRow(entry);
    if (entry.section === "raw" || entry.section === "chronicle" || entry.section === "ideas") {
      return `${entry.shortId} | ${entry.date} | ${cell(entry.body, 100)}`;
    }
    return overviewRow(entry);
  });
  return listing(`${labels[section]}（${entries.length}）`, rows) +
    (next < entries.length ? `\n\n下一页 \`--offset ${next}\`` : "");
}
