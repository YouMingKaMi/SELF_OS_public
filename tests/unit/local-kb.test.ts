import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AnyEntity, Changes, Data, EntityType } from "../../packages/contracts/entities.ts";
import { basicSections, expandedSections, expandedTypes } from "../../services/council-gemini/sections.ts";
import { runCli } from "../../services/local-kb/cli.ts";
import {
  renderList,
  renderPortrait,
  renderRead,
  renderSearch,
  renderStatus,
  renderTimeline,
} from "../../services/local-kb/format.ts";
import { loadEntities, pairDevice, syncCache } from "../../services/local-kb/store.ts";

const endpoint = "https://selfos.example.test";
const stamp = "2026-11-29T13:00:00Z";
const uuid = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function entity(type: EntityType, n: number, data: Data, extra: Partial<AnyEntity> = {}): AnyEntity {
  return { id: uuid(n), type, data, updatedAt: stamp, version: 1, deleted: false, ...extra };
}

function home(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "selfos-kb-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const device = { id: uuid(999), name: "合成 CLI", kind: "cli" };
const credential = "synthetic-credential";
const body = { device, credential };
const thought = entity("document", 1, { title: "合成思考", kind: "thought", body: "正文" });
function page(nextCursor: string, changes: Changes["changes"] = [], hasMore = false): Response {
  return Response.json({ nextCursor, changes, hasMore } satisfies Changes);
}

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
function mockReadOnly(handler: Handler, syncState?: Handler): typeof fetch {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    assert.equal(url.origin, endpoint);
    assert.equal(init.redirect, "error");
    if (init.method === "POST") {
      assert.equal(url.pathname + url.search, "/v1/pair");
      assert.equal(headers.get("x-council-request"), "1");
      assert.deepEqual(Object.keys(JSON.parse(String(init.body))), ["code"]);
    } else {
      assert.equal(init.method, "GET");
      assert.ok(["/v1/sync-state", "/v1/changes"].includes(url.pathname));
      assert.equal(headers.get("authorization"), `Bearer ${credential}`);
      assert.equal(headers.get("x-device-id"), device.id);
      if (url.pathname === "/v1/sync-state") return syncState
        ? syncState(url, init) : new Response(null, { status: 404 });
      assert.equal(url.searchParams.get("limit"), "500");
      assert.deepEqual([...url.searchParams.keys()], syncState
        ? ["cursor", "limit", "datasetId", "generation"] : ["cursor", "limit"]);
    }
    return handler(url, init);
  };
}

function pair(dir: string) {
  return pairDevice(endpoint, "fixture-code", dir, { fetch: mockReadOnly(() => Response.json(body)) });
}

function seedCache(dir: string, cursor: string, entities: AnyEntity[]) {
  const cache = { cursor, syncedAt: stamp, entities };
  writeFileSync(join(dir, "cache.json"), JSON.stringify(cache), { mode: 0o600 });
  return cache;
}

test("pair sends the CLI pairing contract and saves private credentials atomically", async (t) => {
  const dir = home(t);
  const path = join(dir, "auth.json");
  const result = await pairDevice(endpoint + "/", "fixture-code", dir, {
    fetch: mockReadOnly((_url, init) => {
      assert.deepEqual(JSON.parse(String(init.body)), { code: "fixture-code" });
      return Response.json(body);
    }),
  });
  assert.deepEqual(result, { deviceId: device.id, deviceName: device.name });
  const original = readFileSync(path, "utf8");
  assert.deepEqual(JSON.parse(original), { endpoint, deviceId: device.id, deviceName: device.name, credential });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  await assert.rejects(pairDevice(endpoint, "web-fixture-code", dir, {
    fetch: mockReadOnly(() => Response.json({ device: { ...device, kind: "web" } })),
  }), /缺少凭证.*CLI/);
  assert.equal(readFileSync(path, "utf8"), original);
  assert.deepEqual(readdirSync(dir), ["auth.json"]);
});

test("incremental sync merges pagination, deletes rows, and commits next cursor with cache", async (t) => {
  const dir = home(t);
  await pair(dir);
  const calls: string[] = [];
  const raw = entity("journal", 2, { kind: "raw", day: "2026-11-29", body: "原料" });
  const updated = { ...thought, data: { ...thought.data, title: "修订思考" }, version: 2 };
  const fetch = mockReadOnly((url) => {
    const cursor = url.searchParams.get("cursor");
    switch (cursor) {
      case "0":
        calls.push(cursor);
        return page("2", [{ revision: "1", entity: thought }, { revision: "2", entity: raw }], true);
      case "2":
        calls.push(cursor);
        assert.deepEqual(readdirSync(dir), ["auth.json"]);
        return page("4", [
          { revision: "3", entity: updated },
          { revision: "4", entity: { ...raw, version: 2, deleted: true } },
        ]);
      case "4":
        calls.push(cursor);
        return page("4");
      default:
        assert.fail("unexpected cursor");
    }
  });
  const result = await syncCache(dir, { fetch });
  assert.equal(result.cursor, "4");
  assert.ok(Number.isFinite(Date.parse(result.syncedAt)));
  assert.deepEqual(result.entities, [updated]);
  const path = join(dir, "cache.json");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), result);
  assert.deepEqual((await syncCache(dir, { fetch })).entities, [updated]);
  assert.deepEqual(calls, ["0", "2", "4"]);
  assert.deepEqual(readdirSync(dir), ["auth.json", "cache.json"]);
});

test("HTTP 410 drops the old view and already pulled pages before one replay", async (t) => {
  const dir = home(t);
  await pair(dir);
  const before = seedCache(dir, "7", [thought]);
  const next = entity("idea", 3, { status: "pending", day: "2026-11-30", body: "新数据集" });
  const cursors: Array<string | null> = [];
  const state = await syncCache(dir, { fetch: mockReadOnly((url) => {
    const cursor = url.searchParams.get("cursor");
    cursors.push(cursor);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "cache.json"), "utf8")), before);
    if (cursor === "7") return page("9", [{ revision: "9", entity: { ...next, id: uuid(4) } }], true);
    if (cursor === "9") return new Response(null, { status: 410 });
    if (cursor === "0") return page("1", [{ revision: "1", entity: next }]);
    assert.fail("unexpected cursor");
  }) });
  assert.deepEqual(cursors, ["7", "9", "0"]);
  assert.deepEqual(state.entities, [next]);
  assert.equal(state.cursor, "1");

  const resets: Array<string | null> = [];
  await assert.rejects(syncCache(dir, { fetch: mockReadOnly((url) => {
    resets.push(url.searchParams.get("cursor"));
    return new Response(null, { status: 410 });
  }) }), /重置失败/);
  assert.deepEqual(resets, ["1", "0"]);
  assert.deepEqual(await loadEntities({ home: dir, sync: false }), state);
});

test("offline load falls back only for connectivity or transient server failure", async (t) => {
  const dir = home(t);
  const networkDown = mockReadOnly(() => { throw new TypeError("fixture connection failure"); });
  await assert.rejects(loadEntities({ home: dir, fetch: networkDown }), /尚未配对/);
  await pair(dir);
  await assert.rejects(loadEntities({ home: dir, fetch: networkDown }), /无法连接/);
  const cache = seedCache(dir, "5", [thought]);
  for (const fetch of [networkDown, mockReadOnly(() => new Response(null, { status: 503 }))]) {
    const { warning, ...contents } = await loadEntities({ home: dir, fetch });
    assert.match(warning ?? "", /本地缓存/);
    assert.deepEqual(contents, cache);
  }
  await assert.rejects(loadEntities({ home: dir, fetch: mockReadOnly(() =>
    new Response(null, { status: 401 })) }), /重新配对/);
  await assert.rejects(syncCache(dir, { fetch: mockReadOnly(() => page("5", [], true)) }), /游标无效/);
  let count = 0;
  const fetch = mockReadOnly(() => { count++; return page("5"); });
  assert.deepEqual(await loadEntities({ home: dir, sync: false, fetch }), cache);
  assert.equal(count, 0);
});

test("a pending sync cannot publish results from a previous pairing", async (t) => {
  const dir = home(t);
  await pair(dir);
  seedCache(dir, "5", [thought]);
  const pending = syncCache(dir, { fetch: mockReadOnly(async () => {
    await pairDevice(endpoint, "another-pair-code", dir, {
      fetch: mockReadOnly(() => Response.json({ device: { ...device, id: uuid(998) }, credential })),
    });
    return page("6", [{ revision: "6", entity: thought }]);
  }) });
  await assert.rejects(pending, /另一进程更新/);
  assert.deepEqual(readdirSync(dir), ["auth.json"]);
  assert.equal(JSON.parse(readFileSync(join(dir, "auth.json"), "utf8")).deviceId, uuid(998));
});

const records = [
  entity("document", 2, { kind: "monthly", month: "2026-10", title: "十月记录", body: "摘要第一句。后文无需出现。" }),
  entity("document", 3, { kind: "monthly", month: "2026-11", title: "十一月记录", body: "# 进展\n只在正文出现\n## 复盘 ###" }),
  entity("document", 5, { kind: "thought", day: "2026-11-28", title: "乙思考", body: "乙", tags: ["路线"] }),
  entity("document", 4, { kind: "thought", day: "2026-11-28", title: "甲思考", body: "甲", tags: ["实验"] }),
  entity("document", 6, { kind: "note", title: "读书资料", body: "资料内容" }),
  entity("memoir", 7, { period: "middle_school", order: 0, title: "初中经历", detail: "初中回忆" }),
  entity("memoir", 8, { period: "high_school", order: 2, title: "高中经历二", detail: "详情" }),
  entity("memoir", 9, { period: "high_school", order: 1, title: "高中经历一", approxTime: "高一秋", detail: "回忆内容" }),
  entity("journal", 10, { kind: "chronicle", day: "2026-11-30", body: "记录近况" }),
  entity("journal", 12, { kind: "raw", day: "2026-11-29", body: "原料第二条" }),
  entity("journal", 11, { kind: "raw", day: "2026-11-29", body: "原料第一条" + "长".repeat(250) + "末尾" }),
  entity("journal", 13, { kind: "raw", day: "2026-11-01", body: "过早记录" }),
  entity("idea", 14, { day: "2026-11-28", status: "pending", body: "待处理想法" }),
  entity("idea", 15, { day: "2026-11-30", status: "completed", body: "已处理想法" }),
  entity("readingItem", 16, { title: "阅读甲", status: "unread" }),
  entity("readingItem", 17, { title: "阅读乙", status: "read" }, { updatedAt: "2026-11-29T14:00:00Z" }),
  entity("domain", 18, { name: "实践领域", focused: true, goal: "实践目标" }),
  entity("problem", 19, { title: "进行问题", status: "pending", note: "问题背景", domainId: uuid(18) }),
  entity("problem", 20, { title: "归档问题", status: "resolved" }),
  entity("focus", 21, { title: "进展焦点", status: "active", summary: "聚焦摘要" }),
  entity("document", 22, { kind: "thought", title: "删除思考" }, { deleted: true }),
  entity("expense", 23, { title: "私有账单", day: "2026-11-28", amountMinor: "100" }),
  entity("wallet", 24, { name: "私有钱包", currency: "CNY" }),
  entity("asset", 25, { name: "私有资产" }),
  entity("budget", 26, { month: "2026-11", amountMinor: "300" }),
];

test("portrait emits compact, deterministically indexed knowledge with no finance", () => {
  const result = renderPortrait(records);
  assert.equal(result, renderPortrait([...records].reverse()));
  assert.match(result, /M-01 \| 2026-11 \| 十一月记录 \| \d+字 \| 进展 \/ 复盘/);
  assert.match(result, /M-02 \| 2026-10 \| 十月记录 \| \d+字 \| 摘要第一句。/);
  assert.match(result, /T-01 \| 2026-11-28 \| 甲思考 \| \[实验\]/);
  assert.match(result, /T-02 \| 2026-11-28 \| 乙思考 \| \[路线\]/);
  assert.match(result, /R-01 \| 高中 \| 高中经历一 \| 高一秋/);
  assert.match(result, /R-03 \| 初中 \| 初中经历/);
  assert.match(result, /RAW-2026-11-29 \| 2026-11-29 \| 原料第一条长+…/);
  assert.match(result, /RAW-2026-11-29-2 \| 2026-11-29 \| 原料第二条/);
  assert.match(result, /CHR-2026-11-30.*记录近况/);
  assert.match(result, /I-02.*待处理想法/);
  assert.match(result, /D-01.*实践目标[\s\S]*P-01.*问题背景[\s\S]*F-01.*聚焦摘要/);
  assert.match(result, /N-01.*读书资料[\s\S]*待读 1 · 已读 1[\s\S]*B-01.*阅读乙/);
  assert.doesNotMatch(result, /私有|钱包|支出|资产|财务|预算|归档问题|过早记录|已处理想法|删除思考|后文无需出现|只在正文出现|末尾|a1000000/);
  assert.match(renderPortrait(records, { days: 1, nowDay: "2026-11-01" }), /过早记录/);
  const status = renderStatus({ cursor: "123", syncedAt: stamp }, records);
  assert.match(status, /同步时间 2026-11-29T13:00:00Z · 游标 123[\s\S]*个人思考 2/);
  assert.doesNotMatch(status, /私有|钱包|支出|资产|财务|预算/);
});

test("excerpt indexing is deterministic across list, search, and read", () => {
  const excerpts = [
    entity("excerpt", 53, { text: "同日第二条", day: "2026-11-30" }),
    entity("excerpt", 54, { text: "无日期书摘" }, { updatedAt: "2026-12-01T12:00:00Z" }),
    entity("excerpt", 52, {
      text: "合成段落", source: "测试书籍", author: "测试作者", location: "第三章",
      thought: "个人批注", tags: ["测试标签"], day: "2026-11-30",
    }),
    entity("excerpt", 55, { text: "已删除书摘", day: "2026-12-02" }, { deleted: true }),
    entity("document", 56, { kind: "note", title: "测试书籍笔记" }),
  ];
  const list = renderList(excerpts, "excerpts");
  assert.equal(list, renderList([...excerpts].reverse(), "excerpts"));
  assert.match(list, /书摘金句（3）/);
  assert.match(list, /Q-01 \| 2026-12-01 \| 无日期书摘[\s\S]*Q-02 \| 2026-11-30 \| 合成段落（测试书籍 · 测试作者）[\s\S]*Q-03.*同日第二条/);
  assert.doesNotMatch(list, /已删除书摘|测试书籍笔记/);
  assert.match(renderList(excerpts, "excerpts", { limit: 1, offset: 1 }), /Q-02.*合成段落[\s\S]*--offset 2/);
  const read = renderRead(excerpts, ["q-02"]);
  assert.equal(read, renderRead(excerpts, [uuid(52)]));
  assert.match(read, /Q-02[\s\S]*\[测试标签\][\s\S]*合成段落[\s\S]*来源：测试书籍[\s\S]*作者：测试作者[\s\S]*位置：第三章[\s\S]*想法：个人批注/);
  assert.match(renderRead(excerpts, [uuid(55)]), /未找到记录/);
  for (const term of ["合成段落", "测试作者", "第三章", "个人批注", "测试标签"]) {
    assert.match(renderSearch(excerpts, term), /Q-02 \| 书摘金句/);
  }
  assert.match(renderSearch(excerpts, "测试书籍"), /N-01/);
  const scoped = renderSearch(excerpts, "测试书籍", { scope: "excerpts", from: "2026-11-30" });
  assert.match(scoped, /搜索结果（1）[\s\S]*Q-02/);
  assert.match(renderSearch(excerpts, "测试书籍", { scope: "excerpts", from: "2026-12-01" }), /搜索结果（0）/);
});

test("portrait shows at most six excerpts with starred entries first and bounded previews", () => {
  const excerpts = Array.from({ length: 8 }, (_, i) => entity("excerpt", 100 + i, {
    text: `摘录 ${i}`, day: `2026-11-0${8 - i}`, starred: i >= 6,
  }));
  const long = entity("excerpt", 108, {
    text: "😀".repeat(130) + "尾段", source: "合成读本", author: "测试作者",
    day: "2026-10-01", starred: true, thought: "不进入摘要的批注",
  });
  const input = [...excerpts, long];
  const portrait = renderPortrait(input);
  assert.equal(portrait, renderPortrait([...input].reverse()));
  assert.match(portrait, /书摘金句 9/);
  assert.match(renderStatus({}, input), /书摘金句 9/);
  const rows = portrait.split("## 书摘金句摘录\n")[1].split("\n\n")[0].split("\n");
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((row) => row.slice(2, 6)), ["Q-07", "Q-08", "Q-09", "Q-01", "Q-02", "Q-03"]);
  const preview = rows[2].split(" | ")[2];
  assert.equal([...preview].length, 100);
  assert.match(preview, /^😀+…（合成读本 · 测试作者）$/u);
  assert.doesNotMatch(portrait, /尾段|不进入摘要的批注/);
});

test("Gemini only includes excerpts in the expanded read sections", () => {
  assert.equal(Object.hasOwn(basicSections, "excerpts"), false);
  assert.deepEqual(expandedSections.excerpts, ["excerpt"]);
  assert.ok(expandedTypes.includes("excerpt"));
});

test("search ranks term coverage, title and tag hits, picks a match window and gates scopes", () => {
  const inputs = [
    entity("document", 31, { kind: "note", title: "café", body: "只有一个词", day: "2026-11-01" }),
    entity("document", 32, { kind: "thought", title: "标题命中 CAFÉ", tags: ["C++"], body: "索".repeat(180) + " CAFÉ 和 C++ " + "尾".repeat(180), day: "2026-11-02" }),
    entity("document", 33, { kind: "monthly", title: "正文命中", body: "café C++", month: "2026-11" }),
    entity("task", 34, { title: "任务外圈 CAFÉ C++" }),
    entity("expense", 35, { title: "账单 CAFÉ C++", day: "2026-11-10", amountMinor: "600" }),
    entity("idea", 36, { body: "匹配 İ", day: "2026-11-15" }),
  ];
  const result = renderSearch(inputs, "café    c++");
  assert.match(result, /T-01.*标题命中[\s\S]*M-01.*正文命中[\s\S]*N-01/);
  const snippet = result.split("\n")[2].trim();
  assert.match(snippet, /^…索+ CAFÉ 和 C\+\+ 尾+…$/);
  assert.ok([...snippet].length <= 160);
  assert.doesNotMatch(result, /任务外圈|账单|a1000000/);
  assert.match(renderSearch(inputs, "İ"), /I-01/);
  assert.match(renderSearch(inputs, "CAFÉ", { scope: "all" }), /任务外圈/);
  assert.doesNotMatch(renderSearch(inputs, "CAFÉ", { scope: "all", limit: 1 }), /任务外圈/);
  assert.doesNotMatch(renderSearch(inputs, "CAFÉ", { scope: "all" }), /账单/);
  assert.match(renderSearch(inputs, "CAFÉ", { scope: "finance" }), /账单/);
  assert.doesNotMatch(renderSearch(inputs, "CAFÉ", { from: "2026-11-03" }), /标题命中/);
  assert.match(renderSearch(inputs, "CAFÉ", { from: "2026-11-03", to: "2026-11-03" }), /M-01/);
});

test("read accepts short IDs and UUIDs and supports nested Markdown sections and Unicode offsets", () => {
  const article = entity("document", 40, { kind: "thought", title: "测试文章", day: "2026-11-07", tags: ["标签"], body:
    "# 开场\n😀甲乙丙\n## 复盘准备\n准备内容\n## 复盘 ##\n复盘正文\n\x60\x60\x60md\n# 伪标题\n\x60\x60\x60\n### 细节\n细节正文\n## 下一章节\n下一段" });
  const memo = entity("memoir", 41, { period: "high_school", title: "回忆标题", detail: "纪事正文" });
  const inputs = [article, memo, entity("document", 42, { kind: "thought", title: "删除" }, { deleted: true })];
  const outline = renderRead(inputs, ["t-01"], { outline: true });
  assert.match(outline, /T-01 \| 测试文章\n2026-11-07 \| \[标签\] \| \d+字/);
  assert.match(outline, /开场（偏移 0）[\s\S]*细节（偏移 \d+）/);
  assert.doesNotMatch(outline, /伪标题|复盘正文/);
  const selected = renderRead(inputs, [article.id.toUpperCase()], { section: "复盘" });
  assert.match(selected, /## 复盘 ##[\s\S]*细节正文/);
  assert.doesNotMatch(selected, /准备内容|下一章节|下一段/);
  const slice = renderRead(inputs, ["T-01"], { offset: 5, maxChars: 2 });
  assert.match(slice, /\n\n😀甲\n\n> T-01 续读：\x60--offset 7\x60/);
  assert.match(renderRead(inputs, ["T-01", memo.id], { maxChars: 30 }), /T-01[\s\S]*R-01.*回忆标题[\s\S]*纪事正文/);
  assert.match(renderRead(inputs, ["t-02"]), /未找到/);
});

test("timeline uses inclusive date and kind filters, returns newest first, and respects total budget", () => {
  const range = renderTimeline(records, { from: "2026-11-28", to: "2026-11-29" });
  assert.match(range, /RAW-2026-11-29[\s\S]*RAW-2026-11-29-2[\s\S]*I-02/);
  assert.doesNotMatch(range, /CHR-|过早记录|已处理想法/);
  const ideas = renderTimeline(records, { kind: "ideas", days: 1 });
  assert.match(ideas, /已处理想法/);
  assert.doesNotMatch(ideas, /RAW-|CHR-|待处理想法/);
  const capped = renderTimeline(records, { kind: "raw", maxChars: 105 });
  assert.match(capped, /时间线已截断.*read RAW-2026-11-29/);
  assert.ok([...capped].length <= 105);
});

test("list pages categories and finance reports only active wallets, latest budgets and net totals", () => {
  const inputs = [
    entity("wallet", 51, { name: "合成钱包", currency: "CNY" }),
    entity("wallet", 52, { name: "已删钱包", currency: "USD" }, { deleted: true }),
    entity("budget", 53, { month: "2027-01", amountMinor: "30000" }),
    entity("budget", 54, { month: "2026-12", amountMinor: "20000" }),
    entity("budget", 55, { month: "2026-11", amountMinor: "10000" }),
    entity("expense", 56, { title: "原始账单", day: "2027-01-03", amountMinor: "1200", recoveryMinor: "300" }),
    entity("expense", 57, { title: "原始退款", day: "2026-12-10", amountMinor: "-300" }),
    entity("expense", 58, { title: "上月支出", day: "2026-12-03", amountMinor: "1000" }),
    entity("expense", 59, { title: "已删账单", day: "2027-01-03", amountMinor: "9000" }, { deleted: true }),
    entity("expense", 60, { title: "过早账单", day: "2026-11-03", amountMinor: "7400" }),
  ];
  const result = renderList(inputs, "finance");
  assert.match(result, /活跃钱包（1）[\s\S]*合成钱包 \| CNY/);
  assert.match(result, /最近预算[\s\S]*2027-01 \| ¥300.00[\s\S]*2026-12 \| ¥200.00/);
  assert.match(result, /近两个月净支出[\s\S]*2027-01 \| ¥9.00[\s\S]*2026-12 \| ¥7.00/);
  assert.doesNotMatch(result, /2026-11|账单|原始退款|上月支出|已删钱包/);
  assert.match(renderList(inputs, "finance", { nowDay: "2027-01-02" }), /近两个月净支出[\s\S]*2027-01 \| ¥0.00/);
  assert.match(renderList(records, "thoughts", { limit: 1 }), /T-01.*甲思考[\s\S]*--offset 1/);
  assert.match(renderList(records, "thoughts", { limit: 1, offset: 1 }), /T-02.*乙思考/);
  assert.match(renderList(records, "practice"), /F-01/);
  assert.doesNotMatch(renderList(records, "notes"), /私有|账单|钱包/);
});

test("CLI routes commands and options with isolated home and a stubbed fetch", async (t) => {
  const dir = home(t);
  const calls: string[] = [];
  const excerpt = entity("excerpt", 60, { text: "测试摘录", day: "2026-11-30" });
  t.mock.method(globalThis, "fetch", mockReadOnly((url, init) => {
    calls.push(`${init.method} ${url.pathname}`);
    return init.method === "POST" ? Response.json(body) : page("2", [
      { revision: "1", entity: thought }, { revision: "2", entity: excerpt },
    ]);
  }));
  const out: string[] = [];
  const err: string[] = [];
  const run = (...args: string[]) => runCli([...args, "--home", dir], {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  });

  assert.equal(await run("help"), 0);
  assert.match(out.at(-1) ?? "", /用法[\s\S]*list excerpts[\s\S]*read Q-01/);
  assert.equal(await run("status"), 1);
  assert.match(err.at(-1) ?? "", /尚未配对/);
  assert.equal(await run("pair", "--endpoint", endpoint, "--code", "fixture-code"), 0);
  assert.doesNotMatch(out.at(-1) ?? "", /synthetic-credential|fixture-code/);
  assert.equal(await run("sync"), 0);
  assert.match(out.at(-1) ?? "", /游标 2[\s\S]*书摘金句 1/);
  assert.equal(await run("search", "测试摘录", "--scope", "excerpts", "--no-sync"), 0);
  assert.match(out.at(-1) ?? "", /Q-01.*书摘金句/);
  assert.equal(await run("list", "excerpts", "--no-sync"), 0);
  assert.match(out.at(-1) ?? "", /Q-01.*测试摘录/);
  assert.equal(await run("read", "Q-01", "--no-sync"), 0);
  assert.match(out.at(-1) ?? "", /Q-01[\s\S]*测试摘录/);
  assert.equal(await run("--no-sync", "search", "合成", "思考"), 0);
  assert.match(out.at(-1) ?? "", /T-01.*合成思考/);
  assert.equal(await run("read", "T-01", "--no-sync", "--max-chars", "1"), 0);
  assert.match(out.at(-1) ?? "", /--offset 1/);
  assert.equal(await run("timeline", "--from", "2026-02-30"), 2);
  assert.match(err.at(-1) ?? "", /--from/);
  assert.equal(await run("sync", "--no-sync"), 2);
  assert.equal(await run("list", "finance", "--limit", "0"), 2);
  assert.deepEqual(calls, ["POST /v1/pair", "GET /v1/changes"]);
});

test("a generation mismatch drops staged pages and replays scoped heads without the purged row", async (t) => {
  const dir = home(t);
  await pair(dir);
  const datasetId = uuid(201);
  const old = uuid(202), next = uuid(203);
  const kept = entity("document", 12, { title: "Kept", kind: "note", body: "Content" });
  let stateReads = 0;
  const requests: [string | null, string | null][] = [];
  const fetch = mockReadOnly((url) => {
    const generation = url.searchParams.get("generation");
    const cursor = url.searchParams.get("cursor");
    requests.push([generation, cursor]);
    assert.equal(url.searchParams.get("datasetId"), datasetId);
    if (generation === old && cursor === "0")
      return page("7", [{ revision: "7", entity: thought }], true);
    if (generation === old)
      return Response.json({ error: "GENERATION_MISMATCH" }, { status: 409 });
    assert.equal(cursor, "0");
    return page("9", [{ revision: "9", entity: kept }]);
  }, () => Response.json({
    datasetId, generation: stateReads++ === 0 ? old : next, watermark: "9", scopeRequired: true,
  }));
  const result = await syncCache(dir, { fetch });
  assert.deepEqual(requests, [[old, "0"], [old, "7"], [next, "0"]]);
  assert.deepEqual(result.entities, [kept]);
  assert.deepEqual(result.scope, { datasetId, generation: next });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "cache.json"), "utf8")), result);
});
