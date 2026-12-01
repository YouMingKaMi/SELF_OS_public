#!/usr/bin/env node
import { parseArgs } from "node:util";
import { focusBusinessDay } from "../../modules/focus/index.ts";
import {
  renderList,
  renderPortrait,
  renderRead,
  renderSearch,
  renderStatus,
  renderTimeline,
  scopes,
  sections,
  timelineKinds,
} from "./format.ts";
import { loadEntities, pairDevice, syncCache } from "./store.ts";

const options = {
  help: { type: "boolean", short: "h" },
  home: { type: "string" },
  "no-sync": { type: "boolean" },
  endpoint: { type: "string" },
  code: { type: "string" },
  days: { type: "string" },
  "now-day": { type: "string" },
  scope: { type: "string" },
  limit: { type: "string" },
  from: { type: "string" },
  to: { type: "string" },
  outline: { type: "boolean" },
  section: { type: "string" },
  offset: { type: "string" },
  "max-chars": { type: "string" },
  kind: { type: "string" },
} as const;

type Flag = keyof typeof options;
const flags = {
  help: [],
  pair: ["endpoint", "code"],
  sync: [],
  status: [],
  portrait: ["days", "now-day"],
  search: ["scope", "limit", "from", "to"],
  read: ["outline", "section", "offset", "max-chars"],
  timeline: ["days", "from", "to", "kind", "max-chars"],
  list: ["limit", "offset"],
} satisfies Record<string, Flag[]>;

const help = `用法：node services/local-kb/cli.ts <命令> [参数]

  pair --endpoint <url> --code <配对码>
  sync
  status
  portrait [--days 14] [--now-day YYYY-MM-DD]
  search <关键词...> [--scope core] [--limit 12] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  read <ID...> [--outline | --section <标题>] [--offset 0] [--max-chars 6000]
  timeline [--days 14] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--kind all] [--max-chars 8000]
  list <栏目> [--limit 30] [--offset 0]
  help

全局选项：--home <目录>，--no-sync（读取本地缓存）
搜索范围：${scopes.join("、")}
列表栏目：${sections.join("、")}
时间线类型：${timelineKinds.join("、")}

书摘金句：list excerpts、search <关键词> --scope excerpts、read Q-01`;

class UsageError extends Error {}

function argumentsOf(args: string[]) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch {
    throw new UsageError("选项无法识别或缺少值，请运行 help。");
  }
}

function numberOption(value: string | undefined, flag: Flag, min: number): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min) {
    throw new UsageError(`--${flag} 需要大于或等于 ${min} 的整数。`);
  }
  return number;
}

function dayOption(value: string | undefined, flag: Flag): string | undefined {
  if (value === undefined) return undefined;
  const ms = Date.parse(value + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new UsageError(`--${flag} 需要有效的 YYYY-MM-DD 日期。`);
  }
  return value;
}

function choice<T extends string>(value: string | undefined, choices: readonly T[], flag: string): T | undefined {
  if (value === undefined) return undefined;
  const result = choices.find((key) => key === value);
  if (!result) throw new UsageError(`${flag} 可选值：${choices.join("、")}。`);
  return result;
}

type Output = { out: (text: string) => void; err: (text: string) => void };

export async function runCli(
  args: string[],
  { out, err }: Output = { out: console.log, err: console.error },
): Promise<number> {
  try {
    const { values, positionals: [name = "help", ...inputs] } = argumentsOf(args);
    if (values.help || name === "help") {
      out(help);
      return 0;
    }
    if (!Object.hasOwn(flags, name)) throw new UsageError("未知命令，请运行 help。");
    const command = name as keyof typeof flags;
    const allowed: Flag[] = ["home", "no-sync", ...flags[command]];
    const unsupported = (Object.keys(values) as Flag[]).find((flag) => !allowed.includes(flag));
    if (unsupported) throw new UsageError(`${command} 不支持 --${unsupported}。`);

    const home = values.home;
    const offline = values["no-sync"];
    if (home !== undefined && !home.trim()) throw new UsageError("--home 需要目录。");
    if (["pair", "sync"].includes(command) && offline) {
      throw new UsageError(`${command} 需要连接服务，请移除 --no-sync。`);
    }
    const acceptsInputs = ["search", "read", "list"].includes(command);
    if (!acceptsInputs && inputs.length) throw new UsageError(`${command} 不接受额外参数。`);

    if (command === "pair") {
      if (!values.endpoint?.trim() || !values.code?.trim()) {
        throw new UsageError("配对需要 --endpoint 和 --code。");
      }
      const { deviceName } = await pairDevice(values.endpoint, values.code, home);
      out(`已配对 ${deviceName}。运行 sync 拉取本地缓存。`);
      return 0;
    }
    if (command === "sync") {
      const result = await syncCache(home);
      out(renderStatus(result, result.entities));
      return 0;
    }

    const query = inputs.join(" ").trim();
    if (command === "search" && !query) throw new UsageError("请输入搜索词。");
    if (command === "read" && (!inputs.length || inputs.some((id) => !id.trim()))) {
      throw new UsageError("请提供至少一个记录 ID。");
    }
    if (command === "list" && inputs.length !== 1) throw new UsageError("请提供一个列表栏目。");
    if (values.section !== undefined && (values.outline || !values.section.trim())) {
      throw new UsageError("--section 需要章节标题，且与 --outline 不能同时使用。");
    }

    const listSection = command === "list" ? choice(inputs[0], sections, "栏目") : undefined;
    const scope = choice(values.scope, scopes, "--scope");
    const kind = choice(values.kind, timelineKinds, "--kind");
    const days = numberOption(values.days, "days", 1);
    const limit = numberOption(values.limit, "limit", 1);
    const offset = numberOption(values.offset, "offset", 0);
    const maxChars = numberOption(values["max-chars"], "max-chars", 1);
    const from = dayOption(values.from, "from");
    const to = dayOption(values.to, "to");
    const nowDay = dayOption(values["now-day"], "now-day");
    if (from && to && from > to) throw new UsageError("--from 需要早于或等于 --to。");

    const result = await loadEntities({ home, sync: !offline });
    const { entities, warning } = result;
    if (warning) err(warning);
    switch (command) {
      case "status":
        out(renderStatus(result, entities));
        break;
      case "portrait":
        out(renderPortrait(entities, { days, nowDay }));
        break;
      case "search":
        out(renderSearch(entities, query, { scope, limit, from, to }));
        break;
      case "read":
        out(renderRead(entities, inputs, { outline: values.outline, section: values.section, offset, maxChars }));
        break;
      case "timeline":
        out(renderTimeline(entities, { days, from, to, kind, maxChars }));
        break;
      case "list":
        out(renderList(entities, listSection!, {
          limit, offset, nowDay: listSection === "finance" ? focusBusinessDay(Date.now()) : undefined,
        }));
        break;
    }
    return 0;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException;
    err(failure.code ? "无法访问本地知识库状态。" : failure.message || "知识库命令失败。");
    return error instanceof UsageError ? 2 : 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
