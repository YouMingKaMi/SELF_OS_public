import { browserLaunchOptions } from "./options.ts";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { applyPatch } from "../../packages/contracts/edit.ts";
import type {
  AnyEntity as Entity,
  Data,
  EntityType,
} from "../../packages/contracts/entities.ts";

const base = process.env.COUNCIL_WEB_URL ?? "http://127.0.0.1:8900";
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
test.use({
  launchOptions: browserLaunchOptions,
  viewport: { width: 1440, height: 1000 },
  serviceWorkers: "block",
});

/** An isolated synthetic API exercises real local persistence without touching a running database. */
async function syntheticWorkspace(page: Page, empty = false, delayMs = 0, initial: readonly Entity[] = []) {
  const rows = [...initial];
  const add = (id: string, type: EntityType, data: Data) =>
    rows.push({
      id,
      type,
      data,
      version: 1,
      deleted: false,
      updatedAt: new Date().toISOString(),
    });
  if (!empty) {
    add("domain-learning", "domain", { name: "学习与创造", focused: true });
    add("domain-health", "domain", { name: "健康", focused: true });
    add("activity-reading", "activity", {
      domainId: "domain-learning",
      name: "阅读与笔记",
    });
    add("problem-reading", "problem", {
      domainId: "domain-learning",
      activityId: "activity-reading",
      title: "如何把阅读变成可用的知识",
      status: "active",
    });
    add("solution-reading", "solution", {
      problemId: "problem-reading",
      title: "用自己的话写一页笔记",
      status: "active",
    });
    add("category-food", "category", { name: "餐饮", necessary: true });
    add("journal-one", "journal", {
      kind: "chronicle",
      day,
      body: "晨间散步后，整理了本周想推进的方向。",
      complete: false,
    });
    add("expense-one", "expense", {
      title: "午餐",
      day,
      amountMinor: "2800",
      categoryId: "category-food",
      necessary: true,
      mode: "immediate",
    });
    add("metric-mood", "metric", { name: "心情", unit: "分", min: 1, max: 5 });
    add("metric-log", "metricLog", { metricId: "metric-mood", day, value: 4 });
    add("session-one", "session", {
      domainId: "domain-learning",
      day,
      title: "阅读",
      status: "finished",
      elapsedSeconds: 3000,
      startedAt: day + "T01:00:00Z",
      endedAt: day + "T01:50:00Z",
      segments: [day + "T01:00:00Z/" + day + "T01:50:00Z"],
      manual: false,
    });
    add("doc-one", "document", {
      kind: "thought",
      day,
      title: "把注意力放回可以做的事",
      body: "## 留出思考的空间\n\n每天给自己留一点时间，认真做完一件小事。\n\n### 本周尝试\n\n- 完成一次深度阅读\n- 用自己的话写下收获\n\n> 记录可以很轻，回看却能看见方向。",
    });
    add("doc-two", "document", {
      kind: "thought",
      day,
      title: "关于长期积累的一点想法",
      body: "不急着把每一个空白填满，给重要的事情留出位置。",
    });
  }
  if (!empty) {
    const task = { status: "pending" } as const;
    add("task-today", "task", {
      ...task,
      title: "整理今天的阅读笔记",
      scheduleKind: "day",
      scheduleDate: day,
    });
    add("task-recent", "task", {
      ...task,
      title: "准备周末的短途出行",
      scheduleKind: "recent",
    });
    add("task-unscheduled", "task", {
      ...task,
      title: "有空再整理的想法",
      scheduleKind: "unscheduled",
    });
  }
  // The synthetic server speaks the one protocol: POST /v1/commands, GET /v1/changes.
  let revision = rows.length;
  const heads = new Map(rows.map((row, i) => [row.id, i + 1]));
  await page.route("**/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/v1/changes") {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const cursor = Number(url.searchParams.get("cursor") ?? 0);
      await route.fulfill({
        json: {
          changes: rows
            .map((entity) => ({ revision: heads.get(entity.id)!, entity }))
            .filter((change) => change.revision > cursor)
            .sort((x, y) => x.revision - y.revision)
            .map((change) => ({
              ...change,
              revision: String(change.revision),
            })),
          nextCursor: String(revision),
          hasMore: false,
        },
      });
    } else if (url.pathname === "/v1/commands") {
      const command = request.postDataJSON();
      const index = rows.findIndex((row) => row.id === command.entityId);
      const previous = rows[index];
      if ((previous?.version ?? 0) !== command.baseVersion) {
        await route.fulfill({ json: { outcome: "conflict", current: previous ?? null } });
        return;
      }
      const entity: Entity = {
        id: command.entityId,
        type: command.entityType,
        data: command.action === "patch"
          ? applyPatch(previous?.data ?? {}, command.data)
          : command.data ?? previous?.data ?? {},
        version: (previous?.version ?? 0) + 1,
        deleted: command.action === "delete",
        updatedAt: command.occurredAt,
      };
      if (index === -1) rows.push(entity);
      else rows[index] = entity;
      heads.set(entity.id, ++revision);
      await route.fulfill({
        json: { outcome: "accepted", entity, revision: String(revision) },
      });
    } else await route.fulfill({ status: 404, json: {} });
  });
  return {
    rows,
    remoteEdit(id: string, patch: Data) {
      const index = rows.findIndex((row) => row.id === id);
      const row = rows[index];
      rows[index] = {
        ...row, data: applyPatch(row.data, patch), version: row.version + 1,
      };
      heads.set(id, ++revision);
    },
  };
}

test("Mac AppLock projects synced practice, deduplicates offline time and exposes no session text", async ({ page }) => {
  const start = Date.parse(day + "T00:00:00+08:00");
  await page.clock.setFixedTime(start + 8 * 3600000);
  await page.addInitScript((midnight) => {
    const received: string[] = [];
    Reflect.set(window, "lockMessages", received);
    const status = {
      midnight, now: Date.now() / 1000, revision: "fixture", locked: ["org.example.tool"],
      today: { enabled: true, rules: [{ appID: "org.example.tool", domains: ["domain-learning"] }] },
    };
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { selfOSAppLock: { async postMessage(msg: string) {
        const body = JSON.parse(msg);
        if (body.action === "progress") received.push(msg);
        return status;
      } } } },
    });
  }, start / 1000 + 86400);
  const session = {
    type: "session" as const, version: 1, deleted: false, updatedAt: new Date(start).toISOString(),
    data: { domainId: "domain-learning", title: "private-fixture-title", timerMode: "pomodoro",
      status: "finished", elapsedSeconds: 1500, day, manual: false,
      segments: [new Date(start).toISOString() + "/" + new Date(start + 1500000).toISOString()] },
  };
  const { remoteEdit } = await syntheticWorkspace(page, false, 0, [
    { ...session, id: "study-1" }, { ...session, id: "study-2" },
  ]);
  await page.goto(base + "/home");
  const latest = () => page.evaluate(() => {
    const raw = Reflect.get(window, "lockMessages").at(-1);
    return raw && JSON.parse(raw).values;
  });
  await expect.poll(latest).toEqual({ "org.example.tool": { seconds: 1500, pomodoros: 1 } });
  remoteEdit("study-2", {
    segments: [new Date(start + 1500000).toISOString() + "/" + new Date(start + 3000000).toISOString()],
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(latest).toEqual({ "org.example.tool": { seconds: 3000, pomodoros: 2 } });
  const messages = await page.evaluate(() => Reflect.get(window, "lockMessages").join(""));
  expect(messages).not.toMatch(/private-fixture-title|domain-learning|study-1|study-2/);
});

test("renaming a point event or a moved recurrence preserves its recorded time", async ({ page }) => {
  const earlier = new Date(Date.parse(day + "T00:00:00Z") - 2 * 86_400_000).toISOString().slice(0, 10);
  const pointId = "00000000-0000-4000-8000-000000000001";
  const seriesId = "00000000-0000-4000-8000-000000000002";
  const overrideId = "00000000-0000-4000-8000-000000000003";
  const series2Id = "00000000-0000-4000-8000-000000000004";
  const override2Id = "00000000-0000-4000-8000-000000000005";
  const focusId = "00000000-0000-4000-8000-000000000099";
  const { rows } = await syntheticWorkspace(page, true, 0, [
    { id: focusId, type: "focus", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "系列原焦点", kind: "short", status: "active" } },
    ...[
      { id: pointId, title: "单时间点", startDay: day, startTime: "18:00" },
      { id: seriesId, title: "每日计划", startDay: earlier, startTime: "10:00", repeat: "daily", repeatUntil: earlier },
      { id: overrideId, title: "改期计划", startDay: day, startTime: "10:00", seriesId, occurrenceDay: earlier },
      { id: series2Id, title: "带焦点系列", startDay: earlier, startTime: "11:00", repeat: "daily", focusId },
      { id: override2Id, title: "无焦点例外", startDay: day, startTime: "11:00", seriesId: series2Id, occurrenceDay: day },
    ].map(({ id, ...data }) => ({
      id, data, type: "calendarEvent" as const, version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
    })),
  ]);
  await page.goto(base + "/schedule");
  const dialog = page.getByRole("dialog");
  for (const [id, title, time] of [[pointId, "单时间点", "18:00"], [overrideId, "改期计划", "10:00"]]) {
    await page.locator(".sch-compact-list").getByText(title, { exact: true }).click();
    await dialog.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(dialog.getByText("关联当下焦点（选填）")).toHaveCount(0);
    await expect(dialog.getByLabel("结束时间（选填）")).toHaveValue("");
    await dialog.getByLabel("日程标题").fill(title + "已改名");
    await dialog.getByRole("button", { name: "保存日程", exact: true }).click();
    if (id === overrideId) await dialog.getByRole("button", { name: /仅这一次/ }).click();
    await expect.poll(() => rows.find((row) => row.id === id)?.data).toMatchObject({
      title: title + "已改名", startDay: day, startTime: time,
    });
    expect(rows.find((row) => row.id === id)?.data.endTime).toBeUndefined();
  }
  expect(rows.find((row) => row.id === seriesId)?.data.repeatUntil).toBe(earlier);

  // Editing "all" from an override that has no focusId in Stable must preserve the series root's focusId
  await page.locator(".sch-compact-list").getByText("无焦点例外", { exact: true }).click();
  await dialog.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(dialog.getByText("关联当下焦点（选填）")).toHaveCount(0);
  await dialog.getByLabel("日程标题").fill("全系列保留焦点");
  await dialog.getByRole("button", { name: "保存日程", exact: true }).click();
  await dialog.getByRole("button", { name: /全部/ }).click();
  await expect.poll(() => rows.find((row) => row.id === series2Id)?.data.title).toBe("全系列保留焦点");
  expect(rows.find((row) => row.id === series2Id)?.data.focusId).toBe(focusId);
});

test("Mac shortcut starts, pauses and resumes one session from another page", async ({ page }) => {
  const { rows, remoteEdit } = await syntheticWorkspace(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { selfOSPractice: { postMessage() {} } } },
    });
  });
  await page.goto(base + "/home");
  await expect(page.getByLabel("计时模式")).toHaveValue("direct");
  await page.waitForFunction(() => typeof window.__selfOSPracticeShortcut === "function");
  const press = () => page.evaluate(() => window.__selfOSPracticeShortcut!());
  expect(await press()).toEqual({ kind: "blocked", text: "请先在今日工作台绑定推进快捷键" });
  await page.getByLabel("快速推进领域").selectOption("domain-learning");
  await page.getByLabel("快速推进子领域").selectOption("activity-reading");
  await page.getByRole("button", { name: "绑定 ⌃⇧T", exact: true }).click();
  await expect(page.getByRole("button", { name: "已绑定 ⌃⇧T" })).toBeDisabled();

  await page.goto(base + "/tasks");
  await page.waitForFunction(() => typeof window.__selfOSPracticeShortcut === "function");
  const sessions = () => rows.filter((e) => e.type === "session" && e.data.activityId === "activity-reading");
  expect(await press()).toEqual({ kind: "started", text: "开始计时 · 学习与创造" });
  await expect.poll(() => sessions().map(({ data }) => data.status)).toEqual(["running"]);
  const id = sessions()[0].id;
  expect(sessions()[0].data.timerMode).toBeUndefined();
  const floating = page.locator(".floating-timer");
  await expect(floating.locator("strong")).toHaveText("阅读与笔记");
  await expect(floating.locator("button")).toHaveText(["暂停", "结束", "×"]);
  await expect(floating.getByLabel("取消本次计时")).toBeVisible();

  expect(await press()).toMatchObject({ kind: "paused", text: expect.stringMatching(/^已暂停 · 学习与创造 · /) });
  await expect.poll(() => sessions().map(({ id, data }) => [id, data.status, data.runningSince, data.endedAt]))
    .toEqual([[id, "paused", undefined, undefined]]);
  const { elapsedSeconds, segments } = sessions()[0].data;
  expect(segments).toHaveLength(1);

  expect(await press()).toEqual({ kind: "resumed", text: "继续计时 · 学习与创造" });
  await expect.poll(() => sessions().map(({ id, data }) => [id, data.status, Boolean(data.runningSince), data.endedAt]))
    .toEqual([[id, "running", true, undefined]]);
  expect(sessions()[0].data).toMatchObject({ elapsedSeconds, segments });

  await page.locator(".floating-timer").getByRole("button", { name: "结束", exact: true }).click();
  await expect.poll(() => sessions().map(({ id, data }) => [id, data.status, Boolean(data.endedAt)]))
    .toEqual([[id, "finished", true]]);

  // The shortcut leaves other running sessions alone.
  remoteEdit("session-one", { status: "running", runningSince: new Date().toISOString() });
  await page.locator(".global-sync").click();
  await expect.poll(async () => (await page.getByText("阅读", { exact: true }).count()) > 0).toBe(true);
  expect((await press()).kind).toBe("blocked");
  expect(rows.find((e) => e.id === "session-one")?.data.status).toBe("running");
});

test("stable practice float matches the previous published build", async ({ page, context }) => {
  const previous = process.env.COUNCIL_PREVIOUS_WEB_URL;
  test.skip(!previous, "Requires the isolated previous-build fixture");
  const prior = await context.newPage();
  const seed = [{
    id: "paused-practice", type: "session" as const, version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
    data: { domainId: "domain-learning", title: "练习", day, status: "paused", elapsedSeconds: 72 },
  }];
  async function floatingAppearance(screen: Page, url: string) {
    await syntheticWorkspace(screen, false, 0, seed);
    await screen.goto(url + "/tasks");
    const float = screen.locator(".floating-timer");
    await expect(float).toBeVisible();
    return float.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        html: element.outerHTML, background: style.backgroundColor, position: style.position,
        borderRadius: style.borderRadius, shadow: style.boxShadow,
        gap: style.gap, right: style.right, bottom: style.bottom,
      };
    });
  }
  expect(await floatingAppearance(page, base)).toEqual(await floatingAppearance(prior, previous!));
});

test("stable Mac event Pomodoro keeps Beta settings and records 25 active minutes", async ({ page }) => {
  const eventId = "practice-event-study";
  const { rows } = await syntheticWorkspace(page, false, 0, [{
    id: eventId, type: "practiceEvent", version: 1, deleted: false, updatedAt: new Date().toISOString(),
    data: { domainId: "domain-learning", activityId: "activity-reading", title: "复习笔记", status: "active" },
  }]);
  await page.clock.install();
  await page.addInitScript(() => {
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { selfOSPractice: { postMessage() {} } } },
    });
  });
  await page.goto(base + "/practice");
  await expect(page.getByRole("button", { name: "正式版", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "当下焦点", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "学习与创造", exact: true }).click();
  await page.getByRole("button", { name: "事件", exact: true }).click();
  await page.getByRole("button", { name: /复习笔记/ }).click();
  const picker = page.getByLabel("计时模式");
  await picker.selectOption("pomodoro");
  await page.getByRole("button", { name: "绑定 ⌃⇧T", exact: true }).click();
  await page.evaluate(() => {
    const stable = "pc-next-mac-practice-target";
    localStorage.setItem(stable + "-beta", localStorage.getItem(stable)!);
    localStorage.removeItem(stable);
  });
  await page.goto(base + "/tasks");
  await page.waitForFunction(() => typeof window.__selfOSPracticeShortcut === "function");
  const press = () => page.evaluate(() => window.__selfOSPracticeShortcut!());
  const sessions = () => rows.filter((row) => row.type === "session" && row.data.eventId === eventId);
  const data = () => sessions()[0]?.data;
  expect(await press()).toEqual({ kind: "started", text: "开始计时 · 学习与创造 · 25:00" });
  await expect(page.getByLabel("番茄钟剩余时间")).toHaveText("25:00");
  await page.clock.fastForward(60_000);
  expect(await press()).toMatchObject({ kind: "paused", text: expect.stringMatching(/^已暂停 · 学习与创造 · 剩余 /) });
  await expect.poll(() => data()?.status).toBe("paused");
  const firstPart = Number(data()?.elapsedSeconds);
  expect(firstPart).toBeGreaterThanOrEqual(60);
  const frozen = await page.getByLabel("番茄钟剩余时间").textContent();
  await page.clock.fastForward(5 * 60_000);
  await expect(page.getByLabel("番茄钟剩余时间")).toHaveText(frozen!);
  expect(await press()).toEqual({ kind: "resumed", text: "继续计时 · 学习与创造" });
  await expect.poll(() => data()?.status).toBe("running");
  const deadline = new Date(Date.parse(String(data()?.runningSince)) + Math.round((1500 - firstPart) * 1000)).toISOString();
  await page.clock.fastForward(30 * 60_000);
  await expect.poll(data).toMatchObject({ status: "finished", elapsedSeconds: 1500, endedAt: deadline });
  expect(data()?.segments).toHaveLength(2);
  expect(data()?.runningSince).toBeUndefined();
  const dismissNotice = page.getByRole("button", { name: /番茄钟完成.*点击关闭/ });
  await expect(dismissNotice).toBeVisible();
  await page.clock.fastForward(18_000);
  await expect(dismissNotice).toBeVisible();
  await dismissNotice.click();
  await expect(dismissNotice).toHaveCount(0);

  await page.goto(base + "/practice");
  await page.getByRole("button", { name: "学习与创造", exact: true }).click();
  await page.getByRole("button", { name: "事件", exact: true }).click();
  await page.getByRole("button", { name: /复习笔记/ }).click();
  await expect(picker).toHaveValue("pomodoro");
  await picker.selectOption("direct");
  expect(await press()).toEqual({ kind: "started", text: "开始计时 · 学习与创造" });
  await expect.poll(() => sessions()[1]?.data.status).toBe("running");
  expect(sessions()[1].data.timerMode).toBeUndefined();
  await page.locator(".timer-stage").getByRole("button", { name: "结束", exact: true }).click();
  await expect.poll(() => sessions()[1]?.data.status).toBe("finished");

  await picker.selectOption("pomodoro");
  await page.locator(".timer-stage").getByRole("button", { name: "开始推进", exact: true }).click();
  await expect.poll(() => sessions()[2]?.data.status).toBe("running");
  await page.clock.fastForward(90_000);
  await page.locator(".timer-stage").getByRole("button", { name: "结束", exact: true }).click();
  await expect.poll(() => sessions()[2]?.data.status).toBe("finished");
  expect(Number(sessions()[2].data.elapsedSeconds)).toBeGreaterThanOrEqual(90);
  expect(Number(sessions()[2].data.elapsedSeconds)).toBeLessThan(1500);

  await page.locator(".timer-stage").getByRole("button", { name: "开始推进", exact: true }).click();
  await expect.poll(() => sessions()[3]?.data.status).toBe("running");
  const lastStart = Date.parse(String(sessions()[3].data.runningSince));
  await page.clock.setSystemTime(lastStart + 45 * 60_000);
  await page.reload();
  await expect.poll(() => sessions()[3]?.data).toMatchObject({
    status: "finished", elapsedSeconds: 1500, endedAt: new Date(lastStart + 25 * 60_000).toISOString(),
  });
  await expect(dismissNotice).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect(dismissNotice).toHaveCount(0);
  await expect(page.getByRole("button", { name: "正式版", exact: true })).toBeVisible();
  await expect(page.getByLabel("计时模式")).toHaveValue("pomodoro");
});

test("narrow stable practice controls clear the digits and Mac receives the chosen completion sound", async ({ page }) => {
  const { rows } = await syntheticWorkspace(page);
  await page.clock.install();
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.pomodoroAlarm = "native";
      document.documentElement.dataset.pomodoroScheduler = "native";
    });
    const received: unknown[] = [];
    Object.defineProperty(window, "testPracticeMessages", { value: received });
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { selfOSPractice: { postMessage(value: unknown) { received.push(value); } } } },
    });
  });
  await page.goto(base + "/practice");
  await expect(page.getByRole("button", { name: "正式版", exact: true })).toBeVisible();
  await page.addStyleTag({ content: ".practice-cockpit { width: 350px }" });
  await page.getByLabel("计时模式").selectOption("pomodoro");
  const sound = page.getByLabel("番茄钟提醒");
  await expect(sound).toHaveValue("silent");
  await sound.selectOption("sound");
  const stage = page.locator(".timer-stage");
  expect(await stage.evaluate((root) => {
    const digits = root.querySelector(".timer-digits")!.getBoundingClientRect();
    const controls = root.querySelector(".timer-controls")!.getBoundingClientRect();
    return digits.right <= controls.left || digits.bottom <= controls.top;
  })).toBe(true);
  await stage.getByRole("button", { name: "开始推进", exact: true }).click();
  await expect.poll(() => rows.some((r) => r.type === "session" && r.data.timerMode === "pomodoro")).toBe(true);
  const session = () => rows.find((r) => r.type === "session" && r.data.timerMode === "pomodoro")!;
  const scheduled = () => page.evaluate(() =>
    Reflect.get(window, "testPracticeMessages").findLast((message: { kind: string }) => message.kind === "pomodoroSchedule"),
  );
  await expect.poll(scheduled).toMatchObject({ alarm: { sessionID: session().id, sound: true } });
  await page.clock.fastForward(60_000);
  await stage.getByRole("button", { name: "暂停", exact: true }).click();
  await expect.poll(scheduled).toMatchObject({ alarm: null });
  await page.clock.fastForward(30 * 60_000);
  await stage.getByRole("button", { name: "继续", exact: true }).click();
  await expect.poll(scheduled).toMatchObject({ alarm: { sessionID: session().id, sound: true } });
  const deadline = (await scheduled()).alarm.deadline;
  await page.clock.setSystemTime(deadline + 50);
  await page.evaluate(() => window.dispatchEvent(new Event("selfos-pomodoro-deadline")));
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "testPracticeMessages"))).toContainEqual({
    kind: "pomodoroExpired", sessionID: session().id, deadline, sound: true,
  });
  await expect.poll(() => session().data.status).toBe("finished");
  await expect(page.getByRole("button", { name: /番茄钟完成/ })).toHaveCount(0);
  await expect(sound).toHaveValue("sound");
});

test("stable mobile practice can finish early or discard a Pomodoro", async ({ page }) => {
  const { rows } = await syntheticWorkspace(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto(base + "/practice");
  await page.getByLabel("计时模式").selectOption("pomodoro");
  await page.getByRole("button", { name: "开始推进", exact: true }).click();
  await expect(page.getByLabel("番茄钟剩余时间")).toHaveText("25:00");
  await page.clock.fastForward(75_000);
  await page.getByRole("button", { name: "本次计时选项", exact: true }).click();
  await page.getByRole("button", { name: "提前结束（计入总时长）", exact: true }).click();
  await expect.poll(() => rows.find((row) => row.type === "session" && row.data.timerMode === "pomodoro")?.data.status)
    .toBe("finished");

  await page.getByRole("button", { name: "开始推进", exact: true }).click();
  await expect(page.getByLabel("番茄钟剩余时间")).toHaveText("25:00");
  await page.clock.fastForward(20_000);
  await page.getByRole("button", { name: "本次计时选项", exact: true }).click();
  await page.getByRole("button", { name: "废弃不计入", exact: true }).click();
  await expect.poll(() => rows.filter((row) => row.type === "session" && row.data.timerMode === "pomodoro" && row.data.status === "cancelled").length)
    .toBe(1);
});

test("beta mobile Pomodoro expires in the second pause and saves only focus time", async ({ page }) => {
  const { rows } = await syntheticWorkspace(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("pc-next-release-channel", "beta"));
  await page.goto(base + "/practice");
  await page.getByLabel("计时模式").selectOption("pomodoro");
  await page.getByRole("button", { name: "开始推进", exact: true }).click();
  const data = () => rows.find((row) => row.type === "session" && row.data.pomodoroPauseLimit)?.data;
  await expect.poll(data).toMatchObject({ status: "running", pomodoroPauseLimit: "enabled" });
  await page.clock.fastForward(60_000);
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await expect.poll(data).toMatchObject({ status: "paused" });
  await page.clock.fastForward(180_000);
  await page.getByRole("button", { name: "继续", exact: true }).click();
  await expect.poll(data).toMatchObject({ status: "running" });
  await page.clock.fastForward(30_000);
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await expect.poll(data).toMatchObject({ status: "paused" });
  await expect(page.getByText(/^可暂停 0[12]:/)).toBeVisible();
  const focusTime = data()?.elapsedSeconds;
  const segments = data()?.segments;
  const [first, second] = segments as string[];
  const gap = Date.parse(second.split("/")[0]) - Date.parse(first.split("/")[1]);
  const deadline = Date.parse(second.split("/")[1]) + 300_001 - gap;
  await page.clock.fastForward(121_000);
  await expect.poll(data).toMatchObject({
    status: "finished", pomodoroPauseLimit: "expired", elapsedSeconds: focusTime,
    segments, endedAt: new Date(deadline).toISOString(),
  });
  await expect(page.getByRole("button", { name: /番茄钟暂停超时.*专注时间已保留/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "继续", exact: true })).toHaveCount(0);
});

test("home refreshes the indexed daily expenses when a record moves between dates", async ({ page }) => {
  const { remoteEdit } = await syntheticWorkspace(page);
  await page.goto(base + "/home");
  const total = page.locator('[data-card="expenses"] .home-figure strong');
  await expect(total).toHaveText("¥28.00");

  remoteEdit("expense-one", { day: "2001-01-01" });
  await page.locator(".global-sync").click();
  await expect(total).toHaveText("¥0.00");

  remoteEdit("expense-one", { day, amountMinor: "3000" });
  await page.locator(".global-sync").click();
  await expect(total).toHaveText("¥30.00");
});

test("home starts a selected branch, completes today's task and captures an expense", async ({
  page,
}) => {
  const { rows } = await syntheticWorkspace(page);
  await page.goto(base + "/home");
  await expect(page.getByLabel("快速推进领域")).toContainText("学习与创造");
  await page
    .getByLabel("快速推进领域", { exact: true })
    .selectOption("domain-learning");
  await page
    .getByLabel("快速推进子领域", { exact: true })
    .selectOption("activity-reading");
  await page
    .getByLabel("快速推进问题", { exact: true })
    .selectOption("problem-reading");
  await page
    .getByLabel("快速推进方案", { exact: true })
    .selectOption("solution-reading");
  await page.getByRole("button", { name: "开始推进", exact: true }).click();
  await expect(page.locator(".home-session")).toContainText(
    "用自己的话写一页笔记",
  );
  await expect
    .poll(
      () =>
        rows.find(
          (row) => row.type === "session" && row.data.status === "running",
        )?.data.solutionId,
    )
    .toBe("solution-reading");
  await page
    .locator(".home-session")
    .getByRole("button", { name: "暂停", exact: true })
    .click();
  await expect(page.locator(".home-session")).toContainText("已暂停");
  await page
    .locator(".home-session")
    .getByRole("button", { name: "继续", exact: true })
    .click();
  await expect(page.locator(".home-session")).toContainText("正在推进");
  await page
    .locator(".home-session")
    .getByRole("button", { name: "取消误触", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "开始推进", exact: true }),
  ).toBeVisible();
  const todayCard = page.locator('[data-card="tasks"]');
  const recentCard = page.locator('[data-card="recent"]');
  await expect(todayCard).toContainText("整理今天的阅读笔记");
  await expect(todayCard).toContainText("准备周末的短途出行");
  await expect(recentCard).toContainText("准备周末的短途出行");
  await todayCard
    .getByRole("button", { name: "完成任务 整理今天的阅读笔记" })
    .click();
  await expect(todayCard).not.toContainText("整理今天的阅读笔记");
  await expect
    .poll(() => rows.find((row) => row.id === "task-today")?.data.status)
    .toBe("completed");
  await page.getByRole("button", { name: "记一笔花销", exact: true }).click();
  await page.getByLabel("消费内容", { exact: true }).fill("下午的咖啡");
  await page.getByLabel("金额（元）", { exact: true }).fill("18.50");
  await page.locator(".modal .primary").click();
  await expect(page.locator(".modal")).toHaveCount(0);
  await expect
    .poll(
      () =>
        rows.find(
          (row) => row.type === "expense" && row.data.title === "下午的咖啡",
        )?.data.amountMinor,
    )
    .toBe("1850");
  await expect(page.locator('[data-card="expenses"]')).toContainText("¥46.50");
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("home stays compact at desktop and phone widths in both themes", async ({
  page,
}, testInfo) => {
  await syntheticWorkspace(page);
  await page.goto(base + "/home");
  await expect(page.getByLabel("快速推进领域")).toContainText("学习与创造");
  await expect(page.locator(".studio-sidebar nav").getByRole("button", { name: "今日", exact: true }).locator(".icon")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("polish-home-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "浅色外观", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "开始推进", exact: true }),
  ).toHaveCSS("background-color", "rgb(85, 82, 76)");
  await page.screenshot({
    path: testInfo.outputPath("polish-home-light.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "深色外观", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "开始推进", exact: true }),
  ).toHaveCSS("background-color", "rgb(245, 245, 245)");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "开始推进", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("polish-home-mobile.png"),
    fullPage: true,
  });
});

async function dragAcrossText(page: Page, locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const { left, right, y } = await locator.evaluate((el) => {
    const text = Array.from(el.childNodes).find((node) =>
      node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
    )!;
    const range = document.createRange();
    range.selectNodeContents(text);
    const rect = range.getClientRects()[0];
    return { left: rect.left + 1, right: rect.right - 1, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(left, y);
  await page.mouse.down();
  await page.mouse.move(right, y, { steps: 10 });
  await page.mouse.up();
  return page.evaluate(() => window.getSelection()?.toString() ?? "");
}

test("interface text does not select while authored text and sidebar dragging still work", async ({ page }, testInfo) => {
  await syntheticWorkspace(page);
  await page.goto(base + "/thoughts");
  const sidebar = page.locator(".studio-sidebar nav");
  expect(await dragAcrossText(page, sidebar.locator(".nav-section-row"))).toBe("");
  const practice = sidebar.getByRole("button", { name: "个人推进台", exact: true });
  const tasks = sidebar.getByRole("button", { name: "任务", exact: true });
  await tasks.dragTo(practice);
  await expect.poll(async () => {
    const labels = (await sidebar.locator("button[draggable]").allTextContents()).map((label) => label.trim());
    return labels.slice(labels.indexOf("任务"), labels.indexOf("任务") + 2);
  }).toEqual(["任务", "个人推进台"]);
  await page.locator(".article-list").getByRole("button", { name: /把注意力放回可以做的事/ }).click();
  const paragraph = page.locator(".document-paper article").getByText(/每天给自己留一点时间/);
  expect(await dragAcrossText(page, paragraph)).toContain("每天给自己留一点时间");
  await page.screenshot({ path: testInfo.outputPath("selection-desktop.png") });

  await page.locator(".document-paper > header").getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByLabel("文章正文", { exact: true });
  await editor.press("ControlOrMeta+a");
  expect(await editor.evaluate((el: HTMLTextAreaElement) =>
    el.value.slice(el.selectionStart, el.selectionEnd),
  )).toContain("每天给自己留一点时间");
});

test("mobile journal text remains selectable beside fixed labels", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await syntheticWorkspace(page);
  await page.goto(base + "/chronicle");
  const record = page.locator(".mw-journal-text").getByText(/晨间散步后/);
  expect(await dragAcrossText(page, record)).toContain("晨间散步后");
  const editor = page.getByText("编辑记录", { exact: true });
  await expect(editor).toBeHidden();
  expect(await page.getByText("编年史", { exact: true }).first().evaluate((el) =>
    getComputedStyle(el).userSelect,
  )).toBe("none");
  await page.screenshot({ path: testInfo.outputPath("selection-mobile.png") });
  await record.click();
  await expect(editor).toBeVisible();
});

test("mobile expense capture defaults to a full meal and keeps legacy categories on old bills", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const initial = [
    { id: "transit", type: "category", data: { name: "交通", necessary: true } },
    { id: "food", type: "category", data: { name: "餐饮", necessary: true, defaultChildId: "breakfast" } },
    { id: "breakfast", type: "category", data: { name: "早餐", parentId: "food" } },
    { id: "lunch", type: "category", data: { name: "午餐", parentId: "food" } },
    { id: "dinner", type: "category", data: { name: "晚餐", parentId: "food" } },
    { id: "meal", type: "category", data: { name: "正餐", parentId: "food" } },
    { id: "coffee", type: "category", data: { name: "咖啡", parentId: "food" } },
    { id: "old-expense", type: "expense", data: { day, title: "旧账单", amountMinor: "500", mode: "immediate", categoryId: "food", subcategoryId: "breakfast" } },
  ].map((row) => ({ ...row, version: 1, deleted: false, updatedAt: day + "T00:00:00Z" })) as Entity[];
  const { rows } = await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/expenses");
  await page.getByRole("button", { name: "记一笔", exact: true }).click();
  const sheet = page.locator(".mk-sheet");
  for (const name of ["餐饮", "正餐"]) {
    await expect(sheet.getByRole("button", { name, exact: true })).toHaveClass(/\bactive\b/);
  }
  for (const name of ["早餐", "午餐", "晚餐"]) {
    await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(sheet.getByRole("button", { name: "咖啡", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "交通", exact: true }).click();
  await sheet.getByRole("button", { name: "餐饮", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "正餐", exact: true })).toHaveClass(/\bactive\b/);
  await sheet.getByPlaceholder("0", { exact: true }).fill("12");
  await sheet.getByPlaceholder("买了什么").fill("新账单");
  await sheet.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find((row) => row.data.title === "新账单")?.data)
    .toMatchObject({ categoryId: "food", subcategoryId: "meal" });
  await page.getByRole("button", { name: /旧账单/ }).click();
  await expect(sheet.getByRole("button", { name: "早餐", exact: true })).toHaveClass(/\bactive\b/);
  await sheet.getByPlaceholder("备注", { exact: true }).fill("补充备注");
  await sheet.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find((row) => row.id === "old-expense")?.data)
    .toMatchObject({ subcategoryId: "breakfast", note: "补充备注" });

  await page.goto(base + "/home");
  await page.getByRole("button", { name: "快速记录", exact: true }).click();
  await page.getByRole("button", { name: "记一笔花销", exact: true }).click();
  const quick = page.locator(".ms-sheet");
  await expect(quick.getByLabel("选择消费分类")).toHaveValue("meal");
  await quick.getByPlaceholder(/金额/).fill("18");
  await quick.getByPlaceholder(/项目名称/).fill("快捷账单");
  await quick.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find((row) => row.data.title === "快捷账单")?.data)
    .toMatchObject({ categoryId: "food", subcategoryId: "meal" });
});

test("mobile new tasks use today's date and old tasks keep their schedule", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { rows } = await syntheticWorkspace(page);
  await page.goto(base + "/tasks");
  await page.getByRole("button", { name: "新任务", exact: true }).click();
  const sheet = page.locator(".mk-sheet");
  await expect(sheet.getByRole("tab", { name: "某天", selected: true })).toBeVisible();
  await expect(sheet.locator('input[type="date"]')).toHaveValue(day);
  await sheet.getByPlaceholder("要做的事").fill("今天新建的任务");
  await sheet.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find((row) => row.data.title === "今天新建的任务")?.data)
    .toMatchObject({ scheduleKind: "day", scheduleDate: day });

  await page.locator(".mt-task-body").filter({ hasText: "准备周末的短途出行" }).click();
  await expect(sheet.getByRole("tab", { name: "近期", selected: true })).toBeVisible();
  await expect(sheet.locator('input[type="date"]')).toHaveCount(0);
});

test("the Beta idea hover menu copies just that idea's original text", async ({ page }) => {
  const text = "一条想法。\n第二行保留原样。";
  await syntheticWorkspace(page, true, 0, [{
    id: "idea-to-copy", type: "idea", data: { body: text, status: "pending", day },
    version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
  }]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => { document.documentElement.dataset.copiedIdea = value; } },
    });
  });
  await page.goto(base + "/ideas");
  const row = page.locator('[data-journal-id="idea-to-copy"]').first();
  const menu = row.locator(".row-tools");
  const button = menu.getByRole("button", { name: "复制", exact: true });
  await expect(row).toBeVisible();
  await expect(button).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("pc-next-release-channel", "beta"));
  await page.reload();
  await expect(menu).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(menu).toHaveCSS("opacity", "1");
  await button.click();
  await expect(page.locator("html")).toHaveAttribute("data-copied-idea", text);
});

test("notes import a Markdown file as a readable and editable document", async ({ page }) => {
  const { rows } = await syntheticWorkspace(page, true);
  await page.goto(base + "/notes");
  const importButton = page.getByRole("button", { name: "导入 Markdown", exact: true });
  await expect(page.getByRole("heading", { name: "资料笔记" })).toBeVisible();
  await expect(importButton).toBeVisible();
  await page.getByRole("button", { name: /新建文章/ }).click();
  await page.getByLabel("文章正文", { exact: true }).fill("保留这篇草稿");
  const body = "# 第一节\n\n保留 **原有格式**。\n";
  const picker = page.waitForEvent("filechooser");
  await importButton.click();
  await (await picker).setFiles({ name: "已有资料.MD", mimeType: "text/markdown", buffer: Buffer.from("\uFEFF" + body) });
  await expect(page.getByRole("heading", { name: "第一节" })).toBeVisible();
  await expect(page.locator("article.prose strong")).toHaveText("原有格式");
  await expect.poll(() => rows.find((row) => row.type === "document")?.data)
    .toMatchObject({ title: "已有资料", body, kind: "note", day });
  await page.locator(".document-paper").getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.getByLabel("文章正文", { exact: true })).toHaveValue(body);
  await page.getByRole("button", { name: /新建文章/ }).click();
  await expect(page.getByLabel("文章正文", { exact: true })).toHaveValue("保留这篇草稿");
});

test("mobile notes import multiple files separately and report an unreadable file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { rows } = await syntheticWorkspace(page, true);
  await page.goto(base + "/notes");
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "导入 Markdown", exact: true }).click();
  await (await picker).setFiles([
    { name: "同名.md", mimeType: "text/markdown", buffer: Buffer.from("第一份") },
    { name: "同名.markdown", mimeType: "text/markdown", buffer: Buffer.from("第二份") },
    { name: "乱码.md", mimeType: "text/markdown", buffer: Buffer.from([0xff]) },
  ]);
  await expect(page.getByRole("status")).toContainText("已导入 2 篇，1 个文件未导入");
  await expect(page.getByRole("status")).toContainText("无法读取 UTF-8 文本");
  await expect.poll(() => rows.filter((row) => row.type === "document").map((row) => row.data))
    .toEqual([
      expect.objectContaining({ title: "同名", body: "第一份", kind: "note" }),
      expect.objectContaining({ title: "同名", body: "第二份", kind: "note" }),
    ]);
});

test("article search does not change the edited document and drafts survive navigation and reload", async ({
  page,
}, testInfo) => {
  const { rows } = await syntheticWorkspace(page);
  await page.goto(base + "/thoughts");
  await expect(page.locator(".article-list")).toContainText(
    "把注意力放回可以做的事",
  );
  await page
    .locator(".article-list")
    .getByRole("button")
    .filter({ hasText: "把注意力放回可以做的事" })
    .click();
  await page
    .locator(".document-paper > header")
    .getByRole("button", { name: "编辑", exact: true })
    .click();
  await page
    .getByLabel("文章正文", { exact: true })
    .fill("## 未完成的草稿\n\n把注意力放回可以做的事。");
  await page.getByRole("button", { name: /^全部文章/ }).click();
  await page.getByLabel("搜索文章", { exact: true }).fill("长期积累");
  await expect(page.getByRole("dialog").locator(".article-list")).toContainText("关于长期积累的一点想法");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("文章标题", { exact: true })).toHaveValue(
    "把注意力放回可以做的事",
  );
  await page
    .locator(".studio-sidebar nav")
    .getByRole("button", { name: "今日", exact: true })
    .click();
  await page
    .locator(".workspace-tabs")
    .getByRole("button", { name: "个人思考", exact: true })
    .click();
  await expect(page.getByLabel("文章正文", { exact: true })).toHaveValue(
    "## 未完成的草稿\n\n把注意力放回可以做的事。",
  );
  await page.reload();
  await expect(page.getByLabel("文章正文", { exact: true })).toHaveValue(
    "## 未完成的草稿\n\n把注意力放回可以做的事。",
  );
  await page.getByRole("button", { name: "保存文章", exact: true }).click();
  await expect(page.locator(".prose")).toContainText("未完成的草稿");
  await expect
    .poll(() => rows.find((row) => row.id === "doc-one")?.data.body)
    .toContain("未完成的草稿");
  await expect(page.getByLabel("内容来源", { exact: true })).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("polish-document-desktop.png"),
    fullPage: true,
  });
});

test.describe("offline document index", () => {
  test.use({ serviceWorkers: "allow" });

  test("searches Chinese substrings with a cold offline worker and indexes saved local edits", async ({ page, context }) => {
    await syntheticWorkspace(page);
    await page.goto(base + "/thoughts");
    await expect(page.locator(".article-list")).toContainText("把注意力放回可以做的事");
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await context.setOffline(true);
    await page.reload();
    const search = page.getByRole("textbox", { name: "搜索文章" });
    const workerStarted = page.waitForEvent("worker", (worker) => worker.url().includes("document-search-worker"));
    await search.fill("深度阅读");
    const worker = await workerStarted;
    expect(await worker.evaluate(() => location.pathname)).toContain("document-search-worker");
    const list = page.locator(".article-list");
    await expect(list.getByRole("button")).toHaveCount(1);
    await expect(list).toContainText("把注意力放回可以做的事");
    await list.getByRole("button").click();
    await page.locator(".document-paper > header").getByRole("button", { name: "编辑", exact: true }).click();
    await page.getByLabel("文章正文", { exact: true }).fill("离线索引验证：新的本机文稿正文。");
    await page.getByRole("button", { name: "保存文章", exact: true }).click();
    await expect(list.getByRole("button")).toHaveCount(0);
    await search.fill("本机文稿");
    await expect(list.getByRole("button")).toHaveCount(1);
    await expect(list).toContainText("把注意力放回可以做的事");
  });
});

test("an incoming change cannot silently overwrite a document draft", async ({ page }) => {
  const { rows, remoteEdit } = await syntheticWorkspace(page);
  await page.goto(base + "/thoughts");
  await page.locator(".article-list button").filter({ hasText: "把注意力放回可以做的事" }).click();
  await page.locator(".document-paper header").getByRole("button", { name: "编辑" }).click();
  const body = page.getByLabel("文章正文");
  await body.fill("本机未提交的正文");
  remoteEdit("doc-one", { body: "另一设备的正文", tags: ["保留这个标签"] });
  await page.locator(".global-sync").click();
  const save = page.getByRole("button", { name: "保存文章", exact: true });
  await expect(save).toBeDisabled();
  await expect(body).toHaveValue("本机未提交的正文");
  await page.reload();
  await expect(body).toHaveValue("本机未提交的正文");
  await page.locator("summary").filter({ hasText: "查看当前同步版本" }).click();
  await expect(page.locator(".editor-current-version")).toContainText("另一设备的正文");
  await page.getByRole("button", { name: "保留草稿修改，从当前版本继续" }).click();
  await save.click();
  await expect.poll(() => rows.find(({ id }) => id === "doc-one")?.data.body).toBe("本机未提交的正文");
  expect(rows.find(({ id }) => id === "doc-one")?.data.tags).toEqual(["保留这个标签"]);
});

test("empty articles offer a clear writing action without a tall empty frame", async ({
  page,
}, testInfo) => {
  await syntheticWorkspace(page, true);
  await page.goto(base + "/monthly");
  await expect(
    page.getByRole("button", { name: "开始写月报", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("polish-document-empty.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "开始写月报", exact: true }).click();
  await expect(page.getByLabel("文章正文", { exact: true })).toBeVisible();
});

test("a narrow chart keeps a readable axis and reports the focused value", async ({
  page,
}, testInfo) => {
  await syntheticWorkspace(page, false, 150);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/metrics");
  await expect(page.locator(".ms-shell")).toBeVisible();
  await page.getByRole("button", { name: "查看 心情 趋势" }).click();
  const chart = page.locator(".mk-chart-svg");
  await expect(chart).toBeVisible();
  await expect
    .poll(async () => {
      const box = await chart.boundingBox();
      const viewBox = await chart.getAttribute("viewBox");
      return Boolean(box && box.width > 200 && viewBox && viewBox.startsWith("0 0 300 "));
    })
    .toBe(true);
  await expect(page.locator(".mk-chart-head")).toContainText("4 分");
  // Clicking near the left edge selects an earlier unrecorded day and updates the header readout
  const chartBox = (await chart.boundingBox())!;
  await page.mouse.click(chartBox.x + 12, chartBox.y + chartBox.height / 2);
  await expect(page.locator(".mk-chart-head")).toContainText("未记录");
  // Clicking near the right edge selects today's point again
  await page.mouse.click(chartBox.x + chartBox.width - 1, chartBox.y + chartBox.height / 2);
  await expect(page.locator(".mk-chart-head")).toContainText("4 分");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await chart.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("polish-chart-mobile.png"),
    fullPage: true,
  });
});

test("article validation is visible and long content reflows on a phone", async ({
  page,
}, testInfo) => {
  await syntheticWorkspace(page, true);
  await page.goto(base + "/thoughts");
  await page.getByRole("button", { name: "＋ 新建文章", exact: true }).click();
  await page.getByRole("button", { name: "保存文章", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("请填写标题");
  await expect(
    page.getByRole("button", { name: "保存文章", exact: true }),
  ).toHaveCSS("color", "rgb(24, 24, 24)");
  await page.screenshot({
    path: testInfo.outputPath("polish-document-error.png"),
    fullPage: true,
  });
  await page
    .getByRole("alert")
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await page
    .getByLabel("文章标题", { exact: true })
    .fill(
      "关于阅读、生活与长期积累的一篇较长记录：给自己留下一条可以回望的路径",
    );
  await page
    .getByLabel("文章正文", { exact: true })
    .fill(
      Array.from(
        { length: 8 },
        (_, index) =>
          `## 第${index + 1}次观察\n\n认真记录一次行动，看清它带来的变化。文字不必急着得出结论，可以从具体的小事开始，慢慢整理出自己的理解。\n\n- 先完成一件小事\n- 再写下发生了什么`,
      ).join("\n\n"),
    );
  await page.getByRole("button", { name: "保存文章", exact: true }).click();
  await expect(page.locator(".prose")).toContainText("第8次观察");
  await page.screenshot({
    path: testInfo.outputPath("polish-document-long.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".mw-doc-row").filter({ hasText: "关于阅读" }).click();
  await expect(page.locator(".mw-prose")).toContainText("第8次观察");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.locator(".mw-prose").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("polish-document-mobile.png"),
    animations: "disabled",
    fullPage: true,
  });
});

const computingId = "00000000-0000-4000-8000-000000000042";
function academyRows() {
  const start = Date.parse(day + "T00:00:00+08:00");
  const instant = (minutes: number) => new Date(start + minutes * 60000).toISOString();
  const row = (type: EntityType, data: Data, id = crypto.randomUUID() as string): Entity =>
    ({ id, type, data, version: 1, deleted: false, updatedAt: instant(90) });
  const other = crypto.randomUUID();
  const session = { domainId: computingId, day, status: "finished" };
  return [
    row("domain", { name: "音乐", order: 0 }, other),
    row("domain", { name: "计算机", order: 1 }, computingId),
    row("document", { domainId: computingId, kind: "note", day, title: "操作系统", body: "## 进程与线程\n\n调度策略与上下文切换。" }),
    row("document", { domainId: other, kind: "note", day, title: "乐理", body: "和弦" }),
    row("document", { kind: "note", day, title: "未分类资料", body: "计算机" }),
    row("session", { ...session, segments: [instant(-10) + "/" + instant(20)] }),
    row("session", { ...session, segments: [instant(10) + "/" + instant(30)] }),
    row("session", { ...session, manual: true, elapsedSeconds: 300 }),
    row("session", { ...session, manual: true, elapsedSeconds: 100, status: "cancelled" }),
    row("session", { ...session, manual: true, elapsedSeconds: 900, domainId: other }),
  ];
}

test("Academy scopes notes, reviews and practice totals by domain", async ({ page }, info) => {
  const { rows } = await syntheticWorkspace(page, true, 0, academyRows());
  await page.goto(base + "/notes");
  await expect(page.locator(".studio-sidebar nav").getByText("中科院", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /新建文章/ }).click();
  await page.getByLabel("文章正文", { exact: true }).fill("普通笔记草稿");
  await page.goto(base + "/departments");
  const academy = page.locator(".dept-head").filter({ hasText: "中科院" });
  await academy.click();
  const first = page.locator(".academy-grid button").first();
  await expect(first).toContainText("音乐");
  await page.locator(".academy-grid button").filter({ hasText: "计算机" }).click();
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await expect(page.locator(".article-list button")).toHaveCount(1);
  await expect(page.locator(".document-paper")).toContainText("进程与线程");
  await expect(page.locator(".academy-today")).toContainText("00:35:00");
  await page.screenshot({ path: info.outputPath("notes.png") });
  await page.getByText("写今日复盘").click();
  await expect(page.getByLabel("文章标题")).toHaveValue(day + " · 复盘");
  await expect(page.getByLabel("文章正文")).toHaveValue("");
  await page.getByLabel("文章正文").fill("调度算法复盘");
  await page.getByText("时间统计", { exact: true }).click();
  await expect(page.locator(".academy-totals")).toContainText("00:45:00");
  await expect(page.locator(".academy-day").first()).toContainText("00:35:00");
  await expect(page.locator(".academy-time .heat-grid i")).toHaveCount(273);
  await expect(page.locator(".academy-time .bar-chart")).toBeVisible();
  await page.locator(".academy-day").first().click();
  await expect(page.locator(".ac-day[open]")).toContainText("手动补记");
  await page.screenshot({ path: info.outputPath("time.png") });
  await page.locator(".academy-time .segmented").getByText("番茄钟").click();
  await expect(page.locator(".academy-time .pomodoro-rhythm")).toBeVisible();
  await expect(page.getByText("这个月还没有完成的番茄钟")).toBeVisible();
  await expect(page.locator(".academy-day")).toHaveCount(0);
  await page.locator(".academy-time .segmented").getByText("推进时长").click();
  await page.getByLabel("下个月").click();
  await expect(page.getByText("这个月还没有推进记录")).toBeVisible();
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await expect(page.getByLabel("文章正文")).toHaveValue("调度算法复盘");
  await page.getByText("保存文章", { exact: true }).click();
  await expect.poll(() => rows.find((r) => r.data.body === "调度算法复盘")?.data)
    .toMatchObject({ kind: "note", day, domainId: computingId });
  await page.locator('input[type="file"][accept=".md,.markdown"]').setInputFiles({
    name: "实验.md", mimeType: "text/markdown", buffer: Buffer.from("实验材料"),
  });
  await expect.poll(() => rows.find((r) => r.data.title === "实验")?.data.domainId).toBe(computingId);
  await page.getByText("个人推进台 ↗").click();
  await expect(page.locator(".domain-chips button.selected")).toContainText("计算机");
  await page.goto(base + "/notes");
  await expect(page.getByLabel("文章正文")).toHaveValue("普通笔记草稿");
});

test("Academy centers open recent notes and filter the shared rhythm by activity", async ({ page }, info) => {
  const rows = academyRows();
  const add = (type: EntityType, data: Data, id: string = crypto.randomUUID()) =>
    rows.push({ id, type, data, version: 1, deleted: false, updatedAt: day + "T00:00:00Z" });
  const ago = (n: number) => new Date(Date.parse(day + "T12:00:00Z") - 86400000 * n).toISOString().slice(0, 10);
  const branch = crypto.randomUUID();
  add("activity", { domainId: computingId, name: "数据结构" }, branch);
  add("activity", { domainId: computingId, name: "操作系统" });
  add("session", { domainId: computingId, activityId: branch, day, status: "finished", manual: true, elapsedSeconds: 3600 });
  ["AI", "英语", "自动化", "健身", "经济学", "思维与决策", "游戏开发"].forEach((name, i) => {
    const domainId = crypto.randomUUID();
    add("domain", { name, order: i + 2 }, domainId);
    for (let n = i % 3; n < 28; n += i % 4 + 1) {
      add("session", { domainId, day: ago(n), status: "finished", manual: true, elapsedSeconds: 60 * (12 + (n * 47 + i * 51) % 85) });
    }
  });
  for (let n = 1; n < 252; n++) {
    if (n % 5 && n % 7) add("session", { domainId: computingId, day: ago(n), status: "finished",
      manual: true, elapsedSeconds: 60 * (16 + (n * 71) % 125) });
  }
  ["并发与同步", "哈希表的冲突处理", "二叉树的几种遍历方式", "排序算法复盘"].forEach((title, i) =>
    add("document", { domainId: computingId, kind: "note", title, day: ago(i + 1), body: title }));
  add("progress", { domainId: computingId, day, body: "用队列模拟了进程调度，整理了线程切换的开销。" });
  add("progress", { domainId: computingId, day: ago(1), body: "完成互斥锁与信号量的对照实验。" });
  await syntheticWorkspace(page, true, 0, rows);
  await page.goto(base + "/departments");
  const shortcut = page.locator(".studio-sidebar nav").getByText("中科院", { exact: true });
  await shortcut.click();
  await expect(page.locator(".studio-sidebar nav").getByText("资料笔记", { exact: true })).toHaveCount(0);
  await expect(page.locator(".academy-grid button")).toHaveCount(9);
  await expect(page.locator(".department-card")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("directory.png") });
  await page.locator(".academy-grid button").filter({ hasText: "计算机" }).click();
  await expect(page.locator(".ac-progress")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("overview.png") });
  await page.getByRole("button", { name: /并发与同步/ }).click();
  await expect(page.locator(".document-paper")).toContainText("并发与同步");
  await page.locator(".academy-bar").getByText("时间统计").click();
  await expect(page.locator(".academy-time .heat-grid i")).toHaveCount(273);
  await page.screenshot({ path: info.outputPath("statistics.png") });
  await page.getByLabel("统计范围").selectOption(branch);
  await expect(page.locator(".academy-totals")).toContainText("01:00:00");
  await expect(page.locator(".academy-day")).toHaveCount(1);
  await shortcut.click();
  await page.getByRole("button", { name: "全部笔记" }).click();
  await expect(page.locator(".article-list")).toContainText("未分类资料");
});

test("Academy mobile keeps the review and time in the same domain", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("console", (m) => { if (m.text().includes("Maximum update depth")) errors.push(m.text()); });
  const { rows } = await syntheticWorkspace(page, true, 0, academyRows());
  await page.goto(base + "/departments");
  await page.locator(".ms-icon-item").filter({ hasText: "中科院" }).click();
  await page.locator(".academy-grid button").filter({ hasText: "计算机" }).click();
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await expect(page.locator(".mw-doc-row")).toHaveCount(1);
  await page.getByText("时间统计", { exact: true }).click();
  await expect(page.locator(".academy-totals")).toContainText("00:45:00");
  await page.screenshot({ path: info.outputPath("mobile.png") });
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await page.getByText("写今日复盘").click();
  await expect(page.getByLabel("资料领域")).toHaveValue(computingId);
  await page.locator(".ms-nav-back").click();
  await expect(page.getByText("写今日复盘")).toBeVisible();
  await page.getByText("写今日复盘").click();
  await page.getByLabel("文章正文").fill("手机复盘");
  await page.locator(".ms-nav-right").getByText("完成").click();
  await expect.poll(() => rows.find((r) => r.data.body === "手机复盘")?.data)
    .toMatchObject({ kind: "note", day, domainId: computingId });
  await page.locator(".ms-nav-back").click();
  await expect(page.locator(".mw-doc-row")).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("Academy creates a missing domain only on request", async ({ page }, info) => {
  const { rows } = await syntheticWorkspace(page, true);
  await page.addInitScript(() => {
    localStorage.setItem("pc-next-theme", JSON.stringify("light"));
  });
  await page.goto(base + "/departments");
  await page.locator(".dept-head").filter({ hasText: "中科院" }).click();
  const create = page.getByText("创建计算机领域");
  await expect(create).toBeVisible();
  expect(rows).toHaveLength(0);
  await create.click();
  await expect(page.locator(".academy-bar h1")).toHaveText("计算机");
  await expect.poll(() => rows.filter((e) => e.type === "domain")).toHaveLength(1);
  await page.screenshot({ path: info.outputPath("empty-light.png") });
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await page.locator('input[type="file"][accept=".md,.markdown"]').setInputFiles({
    name: "乱码.md", mimeType: "text/markdown", buffer: Buffer.from([0xff]),
  });
  await expect(page.getByRole("status")).toContainText("无法读取 UTF-8 文本");
  await page.screenshot({ path: info.outputPath("error.png") });
  await page.getByRole("button", { name: "返回中科院" }).click();
  await expect(create).toHaveCount(0);
  await page.locator(".academy-grid button").press("Enter");
  await page.locator(".academy-bar").getByText("资料笔记").click();
  await page.getByText("写今日复盘").click();
  await page.getByLabel("文章正文").fill("算法设计与分析。".repeat(200));
  await page.addStyleTag({ content: ".academy-bar, .academy-actions, .markdown-editor {font-size: 22px !important}" });
  await page.screenshot({ path: info.outputPath("long-large.png") });
});

test("audit discovery filters tasks and opens the exact raw record", async ({ page }) => {
  const initial = [
    { id: "example-task", type: "task", data: { title: "模拟关键词任务", status: "pending", scheduleKind: "recent" } },
    { id: "example-expense", type: "expense", data: { title: "模拟关键词消费", day, amountMinor: "300", mode: "immediate" } },
    { id: "example-raw", type: "journal", data: { body: "模拟关键词原料", kind: "raw", day: "2025-01-04" } },
  ].map(row => ({ ...row, version: 1, deleted: false, updatedAt: day + "T00:00:00Z" })) as Entity[];
  await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/discover");
  await page.locator(".global-search input").fill("模拟关键词");
  const results = page.locator(".search-results button");
  await expect(results).toHaveCount(3);
  await page.locator(".global-search select").selectOption("expense");
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("关键词消费");
  await page.locator(".global-search select").selectOption("journal");
  await results.first().click();
  await expect(page.locator('[data-journal-id="example-raw"]').first()).toBeVisible();
});

test("audit custom dining categories honor the selected default on mobile", async ({page}) => {
  const initial = [
    { id: "food", data: { name: "餐饮", necessary: true, defaultChildId: "fruit", showMealTypes: true } },
    { id: "meal", data: { name: "正餐", parentId: "food" } },
    { id: "fruit", data: { name: "水果", parentId: "food" } },
    { id: "breakfast", data: { name: "早餐", parentId: "food" } },
  ].map(row => ({ ...row, type: "category", version: 1, deleted: false, updatedAt: day + "T00:00:00Z" })) as Entity[];
  await page.setViewportSize({ width: 390, height: 844 });
  await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/expenses");
  await page.getByRole("button", { name: "记一笔", exact: true }).click();
  const sheet = page.locator(".mk-sheet");
  await expect(sheet.getByRole("button", { name: "水果", exact: true })).toHaveClass(/\bactive\b/);
  await expect(sheet.getByRole("button", { name: "早餐", exact: true })).toBeVisible();
});

for (const channel of ["stable", "beta"]) {
  test("audit mobile treasury preserves sale proceeds and yield when editing notes " + channel, async ({page}) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (channel === "beta") await page.addInitScript(() => localStorage.setItem("pc-next-release-channel", "beta"));
    const common = { walletId: "w", assetId: "a", mode: "delta" };
    const initial = [
      { id: "w", type: "wallet", data: { name: "模拟券商", category: "stock", currency: "CNY" } },
      { id: "a", type: "asset", data: { name: "模拟持仓", kind: "stock", currency: "CNY", manualPrice: "10" } },
      { id: "initial", type: "walletEntry", data: { ...common, mode: "set", at: "2026-01-01T00:00:00.000Z", quantity: "10" } },
      { id: "s", type: "walletEntry", data: { ...common, at: "2026-01-02T00:00:00.000Z", costKind: "sell", costAmount: "37.12", quantity: "-3", reason: "卖出原文" } },
      { id: "y", type: "walletEntry", data: { ...common, at: "2026-01-03T00:00:00.000Z", costKind: "yield", costAmount: "0", quantity: "1", reason: "收益原文" } },
    ].map(row => ({ ...row, version: 1, deleted: false, updatedAt: day + "T00:00:00Z" })) as Entity[];
    const { rows } = await syntheticWorkspace(page, true, 0, initial);
    await page.goto(base + "/treasury");
    await page.locator("button.mk-row").filter({ hasText: "模拟持仓" }).first().click();
    for (const row of initial.slice(-2)) {
      const reason = String(row.data.reason);
      await page.locator("button.mk-row").filter({ hasText: reason }).first().click();
      const sheet = page.locator(".mk-sheet");
      await sheet.getByPlaceholder("可选", { exact: true }).fill(reason + "更新");
      await sheet.getByRole("button", { name: "保存", exact: true }).click();
      await expect.poll(() => rows.find(r => r.id === row.id)?.data).toEqual({ ...row.data, reason: reason + "更新" });
    }
  });
}

test("compact Beta desktop aligns task dates, account actions and article text", async ({ page }, info) => {
  const rows = academyRows();
  rows.find(r => r.data.title === "操作系统")!.data.body = [
    "## 进程与线程", "今天把调度流程拆开做了两组实验，分别观察任务切换和资源占用。",
    "- 记录不同时间片下的等待时间。\n- 对比共享资源对吞吐量的影响。", "## 明天继续", "整理实验结果，补一张对照表。",
  ].join("\n\n");
  for (const name of ["模拟券商", "模拟钱包"]) {
    rows.push({ id: crypto.randomUUID(), type: "wallet", data: { name, category: "stock", currency: "CNY" },
      version: 1, deleted: false, updatedAt: day + "T00:00:00Z" });
  }
  await syntheticWorkspace(page, false, 0, rows);
  await page.addInitScript(() => {
    localStorage.setItem("pc-next-release-channel", "beta");

  });
  await page.setViewportSize({width: 1694, height: 1067});
  await page.goto(base + "/academy");
  await page.evaluate(() => { document.documentElement.dataset.shell = "macos"; });
  await page.locator(".ac-filter").getByRole("button", { name: "全部", exact: true }).click();
  await page.locator(".academy-grid button").filter({hasText:"计算机"}).click();
  await page.locator(".academy-bar").getByText("资料笔记").click();
  const paper = page.locator(".document-paper");
  await expect(paper).toContainText("进程与线程");
  await expect(paper.locator(".editorial-hero-title")).toHaveText("操作系统");
  await expect(paper.locator(".editorial-hero-meta")).toContainText("计算机");
  await expect(paper.locator(".editorial-rail")).toBeVisible();
  await paper.getByRole("group", { name: "阅读字号" }).getByText("大").click();
  await expect(paper.locator(".editorial-prose")).toHaveCSS("font-size", "18px");
  await page.screenshot({path: info.outputPath("read.png")});
  await paper.locator(".editorial-toc-btn").filter({hasText:"明天继续"}).first().click();
  await paper.locator(".doc-rail-toggle").click();
  await expect(paper.locator(".editorial-rail")).toHaveCount(0);
  await page.setViewportSize({width: 968, height: 820});
  await expect(paper.locator(".editorial-hero-title")).toBeVisible();
  await expect(page.locator(".document-index")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("narrow-reader.png")});
  await page.setViewportSize({width:1694,height:1067});
  await page.getByText("新建文章", {exact:false}).first().click();
  await expect(paper.locator("header")).toContainText("保存文章");
  await page.screenshot({path:info.outputPath("edit.png")});
  await page.setViewportSize({width:1280,height:830});
  await page.goto(base + "/tasks");
  await page.evaluate(() => { document.documentElement.dataset.shell = "macos"; });
  await page.locator(".task-content").first().click();
  await page.locator("#edit-kind").selectOption("range");
  const detail = page.locator(".detail-panel.has-task");
  await detail.screenshot({path:info.outputPath("task.png")});
  const tops = await detail.locator(".schedule-fields label").evaluateAll(labels => labels.map(el => el.getBoundingClientRect().top));
  expect(tops).toHaveLength(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
  await page.locator("#edit-kind").selectOption("day");
  await expect(page.locator("#edit-time")).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await detail.screenshot({path:info.outputPath("task-light.png")});
  await page.goto(base + "/treasury");
  await page.evaluate(() => { document.documentElement.dataset.shell = "macos"; });
  await page.locator(".asset-tree").getByText("模拟券商", {exact:true}).first().click();
  await page.getByText("＋ 设定持仓", {exact:true}).click();
  const form = page.locator(".record-form").filter({hasText:"变化类型"});
  await expect(form).toBeVisible();
  await page.locator(".modal").filter({has:form}).screenshot({path:info.outputPath("entry.png")});
  const tabs = await form.locator(".segmented").first().boundingBox();
  const wallet = await form.locator("select").first().boundingBox();
  expect(tabs!.height).toBe(26);
  expect(tabs!.height).toBe(wallet!.height);
  expect(tabs!.y).toBe(wallet!.y);
  for (const action of ["卖出","划转","校对余额","买入"]) {
    await form.getByRole("button",{name:action,exact:true}).click();
    await expect(form.locator(".entry-action .active")).toHaveText(action);
  }
});

test("treasury Stable connection passes only wallet choices into the native sheet", async ({page}) => {
  await syntheticWorkspace(page, true, 0, [{id:"w",type:"wallet",version:1,deleted:false,updatedAt:day+"T00:00:00Z",
    data:{category:"crypto",name:"模拟交易所",currency:"CNY",syncAccount:"okx:example",syncIdentity:"not-for-the-bridge"}}]);
  await page.addInitScript(() => {
    Object.assign(window,{webkit:{messageHandlers:{selfOSShell:{
      postMessage:(body:unknown)=>sessionStorage.setItem("native-test",JSON.stringify(body))
    }}}});
  });
  await page.goto(base + "/treasury");
  await expect(page.locator(".asset-tree")).toBeVisible();
  const connect=page.getByRole("button",{name:"连接交易所"});
  await expect(connect).toBeVisible();
  await connect.click();
  await expect(page.getByText(/请在已配对的新版/)).toBeVisible();
  await page.evaluate(()=>document.documentElement.dataset.treasury="native");
  await connect.click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem("native-test")??"null"))).toEqual({
    action:"treasuryConnections",wallets:[{id:"w",name:"模拟交易所",provider:"okx",alias:"example"}]
  });
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

test("treasury Stable connections render live states, pause via minimal patch, revoke safely, and handle old servers", async ({ page }, info) => {
  const wOkx = "00000000-0000-4000-8000-000000000001";
  const wLegacy = "00000000-0000-4000-8000-000000000002";
  const wManual = "00000000-0000-4000-8000-000000000003";
  const aBtc = "00000000-0000-4000-8000-000000000011";
  const initial: Entity[] = [
    { id: aBtc, type: "asset", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "BTC", symbol: "BTC", kind: "crypto", currency: "USD" } },
    { id: wOkx, type: "wallet", version: 8, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "现货主账户（超长钱包名称用于窄屏换行核验）", category: "crypto", currency: "CNY", syncAccount: "okx:main", syncPaused: false } },
    { id: wLegacy, type: "wallet", version: 3, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "旧版定时同步", category: "crypto", currency: "CNY", syncAccount: "okx:legacy" } },
    { id: wManual, type: "wallet", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "手工银行卡", category: "cny", currency: "CNY", asset: "人民币", unitPrice: "1", exchangeRate: "1" } },
    { id: "00000000-0000-4000-8000-000000000021", type: "walletEntry", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { walletId: wOkx, assetId: aBtc, mode: "set", quantity: "0.02", at: "2026-12-01T01:00:00Z", reason: "历史余额" } },
  ];
  const { rows } = await syntheticWorkspace(page, true, 0, initial);
  let connMode: "live" | "empty" | "old-server" = "live";
  let disconnected = false;
  let staleOnce = true;
  const patches: Record<string, unknown>[] = [];
  const disconnects: Record<string, unknown>[] = [];

  await page.route("**/v1/commands", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.entityType === "wallet" && body?.action === "patch") patches.push(body);
    await route.fallback();
  });

  await page.route("**/v1/treasury/connections", async (route) => {
    if (connMode === "old-server") {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "NOT_FOUND" }) });
      return;
    }
    if (route.request().method() === "POST") {
      const req = route.request().postDataJSON();
      disconnects.push(req);
      if (req.walletId === wLegacy) {
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "LEGACY_COLLECTOR" }) });
        return;
      }
      if (staleOnce) {
        staleOnce = false;
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "STALE_SYNC_PLAN" }) });
        return;
      }
      disconnected = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ revision: "42" }) });
      return;
    }
    const okxRow = rows.find((r) => r.id === wOkx);
    const paused = Boolean(okxRow?.data.syncPaused);
    const connections = connMode === "empty" ? [] : [
      {
        walletId: wOkx,
        version: okxRow?.version ?? 8,
        name: String(okxRow?.data.name ?? "现货主账户"),
        provider: "okx",
        suffix: "0067",
        deviceName: "演示 Mac",
        thisDevice: false,
        state: disconnected ? "disconnected" : paused ? "paused" : "review",
        paused,
        scope: ["cost:BTC", "earn:USDT", "partial", "filtered:DOGE"],
        pending: ["BTC"],
        intervalMinutes: 15,
        lastAttemptAt: day + "T01:15:00.000Z",
        lastSuccessAt: day + "T01:00:00.000Z",
        observedAt: day + "T00:59:57.000Z",
        gapAt: day + "T00:10:00.000Z",
      },
      {
        walletId: wLegacy,
        version: 3,
        name: "旧版定时同步",
        provider: "okx",
        state: "legacy",
        observedAt: new Date(Date.now() - 31 * 60000).toISOString(),
        thisDevice: false,
        paused: false,
        scope: ["cost:BTC"],
        pending: [],
      },
    ];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ workspaceId: "a1b2c3d4e5f6", deviceName: "演示手机", connections }),
    });
  });

  await page.goto(base + "/treasury");
  await expect(page.locator(".tc-identity")).toContainText("工作区 a1b2c3d4e5f6 · 本机 演示手机");
  await expect(page.locator(".tc-list")).toContainText("尾号 0067");
  await expect(page.locator(".tc-list")).toContainText("待复核币种：BTC");
  await expect(page.locator(".tc-list")).toContainText("部分来源未覆盖");
  await expect(page.locator(".tc-list")).not.toContainText("手工银行卡");
  await expect(page.locator(".tc-list")).toContainText("余额超过 30 分钟未更新");
  await expect(page.locator(".tc-card").filter({ hasText: "旧版定时同步" })).not.toContainText("最近成功 暂无记录");

  // 1. Pause & Resume send minimal syncPaused-only patches, confirm via fresh server state, and clear stale feedback on refresh
  const okxCard = page.locator(".tc-card").filter({ hasText: "尾号 0067" });
  await okxCard.getByRole("button", { name: "暂停接收" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].data).toEqual({ syncPaused: true });
  await expect(okxCard.getByRole("button", { name: "恢复接收" })).toBeVisible();
  await expect(okxCard).toContainText("已暂停接收（已同步生效）");
  await page.getByRole("button", { name: "刷新连接状态" }).click();
  await expect(okxCard).not.toContainText("已暂停接收（已同步生效）");
  await okxCard.getByRole("button", { name: "恢复接收" }).click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches[1].data).toEqual({ syncPaused: false });
  await expect(okxCard.getByRole("button", { name: "暂停接收" })).toBeVisible();
  await expect(okxCard).toContainText("已恢复接收（已同步生效）");
  // Pause again before testing combined paused+disconnected hint below
  await okxCard.getByRole("button", { name: "暂停接收" }).click();
  await expect.poll(() => patches.length).toBe(3);
  await expect(okxCard.getByRole("button", { name: "恢复接收" })).toBeVisible();

  // 1b. Card-level Mac action passes verified selectedWalletId, while top-bar button omits it
  await page.evaluate(() => {
    document.documentElement.dataset.treasury = "native";
    Object.assign(window, {
      webkit: {
        messageHandlers: {
          selfOSShell: {
            postMessage: (body: unknown) => sessionStorage.setItem("native-card-test", JSON.stringify(body)),
          },
        },
      },
    });
  });
  await page.getByRole("button", { name: "刷新连接状态" }).click();
  await okxCard.getByRole("button", { name: "配置 / 换机" }).click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("native-card-test") ?? "null")))
    .toMatchObject({ action: "treasuryConnections", selectedWalletId: wOkx });

  // 2. Legacy revoke shows LEGACY_COLLECTOR guidance without crashing
  const legacyCard = page.locator(".tc-card").filter({ hasText: "旧版定时同步" });
  await legacyCard.getByRole("button", { name: "撤销授权" }).click();
  await legacyCard.getByRole("button", { name: "确认撤销服务端授权" }).click();
  await expect(legacyCard).toContainText("旧连接缺少设备身份");

  // 3. Real revoke handles 409 STALE_SYNC_PLAN by closing old confirmation and requiring re-open, preserving wallet & history
  await okxCard.getByRole("button", { name: "撤销授权" }).click();
  await expect(okxCard.locator(".tc-confirm-meta")).toContainText("演示 Mac");
  await okxCard.getByRole("button", { name: "确认撤销服务端授权" }).click();
  await expect(okxCard).toContainText("已关闭原确认框并刷新最新状态");
  await expect(okxCard.getByRole("button", { name: "确认撤销服务端授权" })).toHaveCount(0);
  await okxCard.getByRole("button", { name: "撤销授权" }).click();
  await okxCard.getByRole("button", { name: "确认撤销服务端授权" }).click();
  await expect(okxCard).toContainText("授权已撤销");
  await expect(okxCard).toContainText("重新接入前请先点击「恢复接收」解除停收");
  await expect(page.locator(".asset-tree")).toContainText("0.02 BTC");

  // 4. Old server 404 renders upgrade warning, NOT "还没有账户", keeping manual wallets visible
  connMode = "old-server";
  await page.getByRole("button", { name: "刷新连接状态" }).click();
  await expect(page.locator(".tc-notice.danger")).toContainText("同步服务版本较旧");
  await expect(page.locator(".asset-tree")).toContainText("手工银行卡");

  // 5. Mobile 390x844 narrow viewport renders without horizontal overflow
  connMode = "live";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator(".tc-mobile")).toBeVisible();
  await expect(page.locator(".tc-mobile .tc-list")).toContainText("尾号 0067");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(2);
  await page.screenshot({ path: info.outputPath("treasury-mobile-connections.png") });
});

test("treasury Stable revoke guards against handover on focus/timer/409 and pause conflict never reports success", async ({ page }) => {
  const wOkx = "00000000-0000-4000-8000-000000000101";
  const initial: Entity[] = [
    {
      id: wOkx,
      type: "wallet",
      version: 8,
      deleted: false,
      updatedAt: day + "T00:00:00Z",
      data: { name: "主欧易", category: "crypto", currency: "CNY", syncAccount: "okx:main", syncPaused: false },
    },
  ];
  await page.clock.install();
  const { rows, remoteEdit } = await syntheticWorkspace(page, true, 0, initial);
  let activeDevice = "设备 A Mac";
  let activeSuffix = "0067";
  let activeVersion = 8;
  let connectionsFail = false;
  const disconnects: Array<{ walletId: string; version: number }> = [];

  await page.route("**/v1/treasury/connections", async (route) => {
    if (connectionsFail) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "UNAVAILABLE" }) });
      return;
    }
    if (route.request().method() === "POST") {
      const req = route.request().postDataJSON();
      disconnects.push(req);
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "STALE_SYNC_PLAN" }) });
      return;
    }
    const okxRow = rows.find((r) => r.id === wOkx);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        workspaceId: "a1b2c3d4e5f6",
        deviceName: "测试浏览器",
        connections: [
          {
            walletId: wOkx,
            version: Math.max(activeVersion, okxRow?.version ?? 8),
            name: String(okxRow?.data.name ?? "主欧易"),
            provider: "okx",
            suffix: activeSuffix,
            deviceName: activeDevice,
            thisDevice: false,
            state: okxRow?.data.syncPaused ? "paused" : "ok",
            paused: Boolean(okxRow?.data.syncPaused),
            scope: ["cost:BTC"],
            pending: [],
            intervalMinutes: 15,
            lastSuccessAt: day + "T01:00:00.000Z",
          },
        ],
      }),
    });
  });

  await page.goto(base + "/treasury");
  // Expand connections card (state is ok so initially collapsed)
  const toggleBtn = page.locator(".tc-toggle");
  await expect(toggleBtn).toBeVisible();
  await toggleBtn.click();

  const card = page.locator(".tc-card").filter({ hasText: "主欧易" });
  await expect(card).toContainText("设备 A Mac");

  // 1. Blocker #2 (focus refresh): Device B takes over v8 -> v9 while confirm box is open -> auto-closes, never revokes v9
  await card.getByRole("button", { name: "撤销授权" }).click();
  await expect(card.locator(".tc-confirm-meta")).toContainText("设备 A Mac");
  await expect(card.locator(".tc-confirm-meta")).toContainText("v8");
  activeDevice = "设备 B Mac";
  activeSuffix = "9988";
  activeVersion = 9;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card).toContainText("设备 B Mac");
  await expect(card.getByRole("button", { name: "确认撤销服务端授权" })).toHaveCount(0);
  await expect(card).toContainText("原撤销确认框已自动关闭");
  expect(disconnects).toHaveLength(0);

  // 2. Blocker #2 (60s timer refresh): Device C takes over v9 -> v10 while confirm box is open -> auto-closes
  await card.getByRole("button", { name: "撤销授权" }).click();
  await expect(card.locator(".tc-confirm-meta")).toContainText("设备 B Mac");
  await expect(card.locator(".tc-confirm-meta")).toContainText("v9");
  activeDevice = "设备 C Mac";
  activeSuffix = "7744";
  activeVersion = 10;
  await page.clock.fastForward(61_000);
  await expect(card).toContainText("设备 C Mac");
  await expect(card.getByRole("button", { name: "确认撤销服务端授权" })).toHaveCount(0);
  await expect(card).toContainText("原撤销确认框已自动关闭");
  expect(disconnects).toHaveLength(0);

  // 3. Blocker #2 (409 STALE_SYNC_PLAN): sends frozen v10, receives 409, closes confirm box instead of allowing stale re-click
  await card.getByRole("button", { name: "撤销授权" }).click();
  await card.getByRole("button", { name: "确认撤销服务端授权" }).click();
  await expect.poll(() => disconnects.length).toBe(1);
  expect(disconnects[0].version).toBe(10);
  await expect(card.getByRole("button", { name: "确认撤销服务端授权" })).toHaveCount(0);
  await expect(card).toContainText("已关闭原确认框并刷新最新状态");

  // 4. Blocker #3 (pause conflict -> adopt server version): NEVER reports "已同步生效"
  remoteEdit(wOkx, { name: "主欧易" }); // bumps server version without pausing
  await card.getByRole("button", { name: "暂停接收" }).click();
  await expect(card.getByRole("button", { name: "采用服务器版本" })).toBeVisible();
  await expect(card).not.toContainText("已同步生效");
  await card.getByRole("button", { name: "采用服务器版本" }).click();
  await expect(card).toContainText("已采用服务器版本：当前仍在正常接收（未停收）");
  await expect(card).not.toContainText("已同步生效");
  await expect(card.getByRole("button", { name: "暂停接收" })).toBeVisible();

  // 5. Blocker #3 (failed server verification after pause): does NOT claim success when connections refresh returns 503
  connectionsFail = true;
  await card.getByRole("button", { name: "暂停接收" }).click();
  await expect(page.locator(".tc-shell")).not.toContainText("已同步生效");
});

test("treasury Stable linked settlement rejects backdated overdraft even with a later deposit", async ({ page }) => {
  const wId = "00000000-0000-4000-8000-000000000201";
  const btcId = "00000000-0000-4000-8000-000000000211";
  const usdtId = "00000000-0000-4000-8000-000000000212";
  const initial: Entity[] = [
    { id: wId, type: "wallet", version: 1, deleted: false, updatedAt: "2026-01-01T00:00:00.000Z",
      data: { name: "测试钱包", category: "crypto", currency: "CNY" } },
    { id: btcId, type: "asset", version: 1, deleted: false, updatedAt: "2026-01-01T00:00:00.000Z",
      data: { kind: "crypto", name: "Bitcoin", symbol: "BTC", currency: "USD" } },
    { id: usdtId, type: "asset", version: 1, deleted: false, updatedAt: "2026-01-01T00:00:00.000Z",
      data: { kind: "crypto", name: "Tether", symbol: "USDT", currency: "USD" } },
    { id: "00000000-0000-4000-8000-000000000221", type: "walletEntry", version: 1, deleted: false, updatedAt: "2026-01-01T00:00:00.000Z",
      data: { walletId: wId, assetId: usdtId, mode: "set", quantity: "1000", at: "2026-01-01T00:00:00.000Z" } },
    { id: "00000000-0000-4000-8000-000000000222", type: "walletEntry", version: 1, deleted: false, updatedAt: "2026-01-03T00:00:00.000Z",
      data: { walletId: wId, assetId: usdtId, mode: "delta", quantity: "-600", at: "2026-01-03T00:00:00.000Z" } },
    { id: "00000000-0000-4000-8000-000000000223", type: "walletEntry", version: 1, deleted: false, updatedAt: "2026-01-04T00:00:00.000Z",
      data: { walletId: wId, assetId: usdtId, mode: "delta", quantity: "500", at: "2026-01-04T00:00:00.000Z" } },
  ];
  const { rows } = await syntheticWorkspace(page, true, 0, initial);
  let batchCalls = 0;
  await page.route("**/v1/commands/batch", async (route) => {
    batchCalls++;
    await route.fulfill({ status: 400, json: { error: "INSUFFICIENT_TREASURY_BALANCE" } });
  });
  await page.route("**/v1/treasury/connections", async (route) => {
    await route.fulfill({ status: 200, json: { workspaceId: "test-ws", deviceName: "测试", connections: [] } });
  });

  await page.goto(base + "/treasury");
  await page.locator(".asset-tree").getByText("测试钱包", { exact: true }).first().click();
  await page.getByText("＋ 设定持仓", { exact: true }).click();
  const form = page.locator(".record-form").filter({ hasText: "变化类型" });
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "买入", exact: true }).click();
  // Select BTC asset, 2026-01-02 timestamp, qty 1, unit price 600, funded from 本钱包 USDT
  await form.getByLabel("标的").selectOption(btcId);
  await form.locator('input[type="datetime-local"]').fill("2026-01-02T12:00");
  await form.locator("label").filter({ hasText: "买入 / 增加数量" }).locator("input").fill("1");
  await form.locator("label").filter({ hasText: "买入单价" }).locator("input").fill("600");
  await form.locator("label").filter({ hasText: "付款来源" }).locator("select").selectOption(usdtId);
  await form.getByRole("button", { name: "记录", exact: true }).click();

  await expect(form).toContainText("扣款侧当时或后续时刻余额不足");
  expect(batchCalls).toBe(0);
  expect(rows.filter((r) => r.type === "walletEntry")).toHaveLength(3);
});

test("mobile search enforces Beta gating, deduplicates tasks, isolates route targets, and opens exact records", async ({ page }) => {
  const focusId = "00000000-0000-4000-8000-000000000301";
  const taskId = "00000000-0000-4000-8000-000000000302";
  const thoughtId = "00000000-0000-4000-8000-000000000303";
  const domainId = "00000000-0000-4000-8000-000000000304";
  const eventId = "00000000-0000-4000-8000-000000000305";
  const scheduleId = "00000000-0000-4000-8000-000000000306";
  const initial: Entity[] = [
    { id: focusId, type: "focus", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "专属焦点XYZ", kind: "short", status: "active" } },
    { id: taskId, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "唯一任务XYZ", status: "pending", scheduleKind: "day", scheduleDate: day } },
    { id: thoughtId, type: "document", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "探针文章XYZ", kind: "thought", day, body: "全文检索探针" } },
    { id: domainId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "推进领域XYZ", focused: true } },
    { id: eventId, type: "practiceEvent", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { domainId, title: "推进事件XYZ", status: "active" } },
    { id: scheduleId, type: "calendarEvent", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "正式日程XYZ", startDay: day, startTime: "18:00", focusId } },
  ];
  const { rows } = await syntheticWorkspace(page, true, 0, initial);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/discover");

  const searchInput = page.locator(".ms-search-bar input");
  await expect(searchInput).toBeVisible();

  // Wait until full-workspace IndexedDB search is loaded by querying the Stable probe document first
  await searchInput.fill("探针文章XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);

  // Stable mode must NOT reveal Beta-only Focus in search results, while promoted Schedule IS searchable and opens cleanly
  await searchInput.fill("专属焦点XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(0);
  await expect(page.getByText("没有找到相关记录")).toBeVisible();
  await searchInput.fill("正式日程XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".ms-nav-title")).toHaveText("日程");
  await page.getByText("正式日程XYZ", { exact: true }).click();
  await expect(page.locator(".mk-sheet")).toContainText("◎ 专属焦点XYZ");
  await expect(page.locator(".mk-sheet").getByRole("button", { name: /专属焦点XYZ/ })).toHaveCount(0);
  await page.locator(".mk-sheet").getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.locator(".mk-sheet").getByText("所属当下焦点")).toHaveCount(0);
  await page.locator(".mk-sheet input").first().fill("正式日程XYZ-改名");
  await page.locator(".mk-sheet").getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find((r) => r.id === scheduleId)?.data.title).toBe("正式日程XYZ-改名");
  expect(rows.find((r) => r.id === scheduleId)?.data.endTime).toBeUndefined();
  expect(rows.find((r) => r.id === scheduleId)?.data.focusId).toBe(focusId);
  await page.locator(".ms-nav-back").click();

  // Stable mode search for task returns exactly 1 deduplicated row labeled "任务" (not "task") and opens the task directly
  await searchInput.fill("唯一任务XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await expect(page.locator(".ms-search-row").first()).toContainText("任务 ·");
  await expect(page.locator(".ms-search-row").first()).not.toContainText("task");
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".ms-nav-title")).toHaveText("任务");
  await expect(page.locator(".mk-sheet")).toBeVisible();
  await expect(page.locator(".mk-sheet textarea").first()).toHaveValue("唯一任务XYZ");

  // Close sheet, go back, re-open the same task A from search (nonce test), then enter Tasks via Departments (must NOT re-open A)
  await page.locator(".mk-sheet").getByRole("button", { name: "取消" }).click();
  await expect(page.locator(".mk-sheet")).toHaveCount(0);
  await page.locator(".ms-nav-back").click();
  await page.locator(".ms-search-bar input").fill("唯一任务XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".mk-sheet")).toBeVisible();
  await expect(page.locator(".mk-sheet textarea").first()).toHaveValue("唯一任务XYZ");
  await page.locator(".mk-sheet").getByRole("button", { name: "取消" }).click();
  await page.locator(".ms-nav-back").click();
  await page.locator(".ms-tab-pill").getByRole("button", { name: "部门" }).click();
  await page.getByRole("button", { name: "执行部", exact: true }).click();
  await page.getByRole("button", { name: "任务", exact: true }).click();
  await expect(page.locator(".ms-nav-title")).toHaveText("任务");
  await expect(page.locator(".mk-sheet")).toHaveCount(0);

  // Opening a practice event from search and tapping Back stays on Practice (does not reopen the event)
  await page.locator(".ms-nav-back").click();
  await page.locator(".ms-nav-back").click();
  await page.locator(".ms-tab-search").click();
  await page.locator(".ms-search-bar input").fill("推进事件XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".ms-nav-title")).toHaveText("推进事件XYZ");
  await page.locator(".ms-nav-back").click();
  await expect(page.locator(".ms-nav-title")).toHaveText("个人推进台");
  await page.waitForTimeout(200);
  await expect(page.locator(".ms-nav-title")).toHaveText("个人推进台");

  // Beta mode search reveals Focus and opens the exact Focus record content
  await page.addInitScript(() => localStorage.setItem("pc-next-release-channel", "beta"));
  await page.goto(base + "/discover");
  await page.locator(".ms-search-bar input").fill("专属焦点XYZ");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".ms-shell")).toContainText("专属焦点XYZ");
});

test("checklists keep archived templates out of Stable active list, patch only archived on restore, and target archived search hits safely", async ({ page }) => {
  const activeId = "00000000-0000-4000-8000-000000000401";
  const archivedId = "00000000-0000-4000-8000-000000000402";
  const archivedId2 = "00000000-0000-4000-8000-000000000403";
  const initial: Entity[] = [
    { id: activeId, type: "checklist", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "日常出门", items: ["钥匙", "手机"] } },
    { id: archivedId, type: "checklist", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "旧出差模板", items: ["护照"], archived: true } },
    { id: archivedId2, type: "checklist", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { name: "旧露营模板", items: ["帐篷"], archived: true } },
  ];
  const { rows, remoteEdit } = await syntheticWorkspace(page, true, 0, initial);
  const checklistCmds: Array<{ action: string; entityId: string; data?: Record<string, unknown> }> = [];
  let changesPulls = 0;
  await page.route("**/v1/changes**", async (route) => {
    changesPulls++;
    await route.fallback();
  });
  await page.route("**/v1/commands", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.entityType === "checklist") checklistCmds.push(body);
    await route.fallback();
  });

  // 1. Desktop Stable: archived items stay out of active list and drawer starts collapsed; restore sends exact field patch only
  await page.goto(base + "/checklists");
  await expect(page.locator(".article-list")).toContainText("日常出门");
  await expect(page.locator(".article-list")).not.toContainText("旧出差模板");
  const drawer = page.locator("details", { hasText: "已归档清单（2）" });
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(`[data-archived-id="${archivedId}"]`)).toBeHidden();
  await drawer.locator("summary").click();
  await expect(drawer.locator(`[data-archived-id="${archivedId}"]`)).toBeVisible();
  await drawer.locator(`[data-archived-id="${archivedId}"]`).getByRole("button", { name: "恢复", exact: true }).click();
  await expect(page.locator(".article-list")).toContainText("旧出差模板");
  await expect.poll(() => checklistCmds.length).toBe(1);
  expect(checklistCmds[0].action).toBe("patch");
  expect(checklistCmds[0].entityId).toBe(archivedId);
  expect(checklistCmds[0].data).toEqual({ archived: false });
  await expect.poll(() => rows.find((r) => r.id === archivedId)?.data.archived).toBe(false);

  // 2. Mobile 390px Stable: searching an archived checklist auto-expands the archived drawer & highlights it,
  // a later sync refresh does not wipe an unsaved edit on another active checklist, and restore sends exact field patch only
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/discover");
  await page.locator(".ms-search-bar input").fill("旧露营模板");
  await expect(page.locator(".ms-search-row")).toHaveCount(1);
  await page.locator(".ms-search-row").first().click();
  await expect(page.locator(".ms-nav-title")).toHaveText("准备清单");
  const archivedRow = page.locator(`[data-archived-id="${archivedId2}"]`);
  await expect(archivedRow).toBeVisible();
  await expect(archivedRow).toContainText("旧露营模板");

  // Open active checklist, edit title unsaved, pull a remote change to another checklist, verify draft survives
  await page.getByText("日常出门", { exact: true }).click();
  await expect(page.locator(".ms-nav-title")).toHaveText("日常出门");
  await page.getByRole("button", { name: "清单操作" }).click();
  await page.getByRole("button", { name: "编辑清单" }).click();
  const titleInput = page.locator(".mk-sheet input").first();
  await expect(titleInput).toHaveValue("日常出门");
  await titleInput.fill("日常出门-草稿");
  const pullsBefore = changesPulls;
  remoteEdit(archivedId, { name: "旧出差模板-远端更新" });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => changesPulls).toBeGreaterThan(pullsBefore);
  await expect(titleInput).toBeVisible();
  await expect(titleInput).toHaveValue("日常出门-草稿");
  await page.locator(".mk-sheet").getByRole("button", { name: "取消" }).click();
  await page.locator(".ms-nav-back").click();
  await expect(page.locator(".ms-nav-title")).toHaveText("准备清单");

  await archivedRow.getByRole("button", { name: "恢复", exact: true }).click();
  await expect.poll(() => checklistCmds.length).toBe(2);
  expect(checklistCmds[1].action).toBe("patch");
  expect(checklistCmds[1].entityId).toBe(archivedId2);
  expect(checklistCmds[1].data).toEqual({ archived: false });
  await expect.poll(() => rows.find((r) => r.id === archivedId2)?.data.archived).toBe(false);
});

const newYearEve = "2026-12-31T15:59:30Z";
test("an open home page crosses local midnight and catches up after sleep", async ({ page }) => {
  await page.clock.install({ time: new Date(newYearEve) });
  await syntheticWorkspace(page, true, 0, [
    { id: "expense-old-year", type: "expense", version: 1, deleted: false, updatedAt: newYearEve,
      data: { title: "晚餐", day: "2026-12-31", amountMinor: "2800", categoryId: "food", necessary: true, mode: "immediate" } },
  ]);
  await page.goto(base + "/home");
  const total = page.locator('[data-card="expenses"] .home-figure strong');
  await expect(total).toHaveText("¥28.00");
  await page.clock.fastForward(31_000);
  await expect(page.getByText("YOUR DAILY SPACE · 2027-01-01", { exact: true })).toBeAttached();
  await expect(total).toHaveText("¥0.00");
  await page.clock.setSystemTime(new Date("2027-01-03T01:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByText("YOUR DAILY SPACE · 2027-01-03", { exact: true })).toBeAttached();
});

for (const mobile of [false, true]) {
  test("expense month follows midnight but respects history " + (mobile ? "on mobile" : "on desktop"), async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: new Date(newYearEve) });
    await syntheticWorkspace(page, true);
    await page.goto(base + "/expenses");
    const month = page.locator(mobile ? ".mk-month-title" : ".stepper label span").first();
    await expect(month).toHaveText("2026年12月");
    await page.clock.fastForward(31_000);
    await expect(month).toHaveText("2027年1月");
    await page.getByRole("button", { name: mobile ? "上一月" : "上个月", exact: true }).first().click();
    await expect(month).toHaveText("2026年12月");
    await page.clock.setSystemTime(new Date("2027-02-01T01:00:00Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(month).toHaveText("2026年12月");
  });
}

test("annual achievements keep separate years and a new goal uses the current year", async ({ page }) => {
  await page.clock.install({ time: new Date(newYearEve) });
  await syntheticWorkspace(page, true, 0, ["2025", "2026"].map((year) => ({
    id: "year-" + year, type: "achievement" as const, version: 1, deleted: false, updatedAt: newYearEve,
    data: { scope: "annual", year, title: "目标 " + year, completed: false, target: 1, current: 0 },
  })));
  await page.goto(base + "/achievements");
  await expect(page.locator(".ach-group-head h2")).toHaveText(["2026 年度成就", "2025 年度成就"]);
  await page.clock.fastForward(31_000);
  await page.getByRole("button", { name: /新建成就/ }).click();
  await page.getByRole("button", { name: "年度成就", exact: true }).click();
  await expect(page.getByLabel("所属年份")).toHaveValue("2027");
  await page.getByLabel("所属年份").fill("2028");
  await page.clock.setSystemTime(new Date("2029-01-01T01:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("所属年份")).toHaveValue("2028");
});

test("a midnight rollover never changes the day of a journal draft", async ({ page }) => {
  await page.clock.install({ time: new Date(newYearEve) });
  const { rows } = await syntheticWorkspace(page, true);
  await page.goto(base + "/chronicle");
  const input = page.getByPlaceholder(/今天发生了什么/);
  await input.fill("跨年散步");
  await page.clock.fastForward(31_000);
  await expect(input).toHaveValue("跨年散步");
  await input.press("Enter");
  await expect.poll(() => rows.find((row) => row.type === "journal")?.data.day).toBe("2026-12-31");
});

test("mobile renaming preserves all desktop achievement links and a one-unit automatic target", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { rows } = await syntheticWorkspace(page, true, 0, [
    { id: "habit", type: "habit", version: 1, deleted: false, updatedAt: newYearEve,
      data: { name: "晨读", kind: "binary" } },
    ...["first", "other", "last"].map(id => ({
      id, type: "achievement" as const, version: 1, deleted: false, updatedAt: newYearEve,
      data: { title: "目标-" + id, scope: "annual", year: "2026", current: 0, target: 1, completed: false,
        ...(id === "last" ? { prevIds: ["first", "other"], autoSource: "habit_days", sourceHabitId: "habit" } : {}) },
    })),
  ]);
  await page.goto(base + "/achievements");
  await page.locator(".ma-row").filter({hasText: "目标-last"}).click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByPlaceholder(/例如：第一次去国外旅行/).fill("更新标题");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => rows.find(row => row.id === "last")?.data).toMatchObject({
    title: "更新标题", prevIds: ["first", "other"], target: 1, year: "2026",
  });
});

for (const mobile of [true, false]) {
  test("one-off days retire at midnight without deleting the record " + (mobile ? "on mobile" : "on desktop"), async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: new Date(newYearEve) });
    const rows = [
      ["仅一次测试", "2026-12-31", "once"],
      ["明天的事项", "2027-01-01", "once"],
      ["每年纪念日", "2025-12-31", "yearly"],
    ].map(([name, date, repeat], i) => ({
      id: "day-" + i, type: "importantDay" as const, deleted: false, updatedAt: newYearEve, version: 1,
      data: { name, date, repeat, calendar: "solar", remindDays: 3 },
    }));
    const server = await syntheticWorkspace(page, true, 0, rows);
    await page.goto(base + "/days");
    const retired = page.getByText("仅一次测试", { exact: true });
    await expect(retired).toBeVisible();
    await page.clock.fastForward(31_000);
    await expect(retired).not.toBeVisible();
    await expect(page.getByText("每年纪念日", { exact: true })).toBeVisible();
    await expect(page.getByText("明天的事项", { exact: true })).toBeVisible();
    if (mobile) {
      await expect(page.locator(".mfx-hero-title")).toHaveText("明天的事项");
      await expect(page.locator(".mfx-hero-num")).toHaveText("今天");
      await page.getByText(/已结束.*1/).first().click();
    } else {
      await page.locator(".days-toolbar").getByText("全部", { exact: false }).click();
    }
    await expect(retired).toBeVisible();
    await expect(page.getByText(/已过\s*1\s*天/)).toHaveCount(0);
    expect(server.rows).toEqual(rows);
    await page.clock.setSystemTime(new Date("2027-01-04T05:00:00Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    if (mobile) await expect(page.locator(".mfx-hero-title")).toHaveText("每年纪念日");
    else await expect(page.locator(".day-card.soon")).toHaveCount(0);
  });
}

test("mobile home tasks card caps at top 4 by urgency and clock and opens today filter for remaining", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const t1 = "00000000-0000-4000-8000-000000000501";
  const t2 = "00000000-0000-4000-8000-000000000502";
  const t3 = "00000000-0000-4000-8000-000000000503";
  const t4 = "00000000-0000-4000-8000-000000000504";
  const t5 = "00000000-0000-4000-8000-000000000505";
  const addDays = (offset: number) => {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const soon = addDays(6);
  const later = addDays(20);
  const initial: Entity[] = [
    { id: t1, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "后交的作业", status: "pending", scheduleKind: "deadline", scheduleDate: soon, scheduleTime: "17:45" } },
    { id: t2, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "先交的作业", status: "pending", scheduleKind: "deadline", scheduleDate: soon, scheduleTime: "17:35" } },
    { id: t3, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "今日安排", status: "pending", scheduleKind: "day", scheduleDate: day, scheduleTime: "09:00" } },
    { id: t4, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "远期截止", status: "pending", scheduleKind: "deadline", scheduleDate: later, scheduleTime: "23:55" } },
    { id: t5, type: "task", version: 1, deleted: false, updatedAt: day + "T00:00:00Z",
      data: { title: "第五项待解锁", status: "pending", scheduleKind: "recent", prerequisiteIds: [t3] } },
  ];
  await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/");

  const card = page.locator("section.ms-card").filter({ hasText: "待办" }).first();
  await expect(card).toContainText("5 项");
  const rows = card.locator(".ms-task-line");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("今日安排");
  await expect(rows.nth(1)).toContainText("先交的作业");
  await expect(rows.nth(2)).toContainText("后交的作业");
  await expect(rows.nth(3)).toContainText("远期截止");
  const moreBtn = card.getByRole("button", { name: "查看其余 1 项" });
  await expect(moreBtn).toBeVisible();

  await moreBtn.click();
  await expect(page.getByText("第五项待解锁", { exact: true })).toBeVisible();

  await page.locator(".ms-nav-back").click();
  await expect(rows).toHaveCount(4);
  await rows.nth(0).getByRole("button", { name: "完成 今日安排" }).click();
  await expect(card).toContainText("4 项");
  await expect(rows).toHaveCount(4);
  await expect(card).toContainText("第五项待解锁");
  await expect(card.getByRole("button", { name: /查看其余/ })).toHaveCount(0);
});

test("Academy defaults to focused domains on cold start, deduplicates cross-domain overlap totals, and lets user switch to all", async ({ page }) => {
  const autoId = "00000000-0000-4000-8000-000000000601";
  const csId = "00000000-0000-4000-8000-000000000602";
  const fitId = "00000000-0000-4000-8000-000000000603";
  const musicId = "00000000-0000-4000-8000-000000000604";
  const initial: Entity[] = [
    { id: autoId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "自动化", focused: true, order: 0 } },
    { id: csId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "计算机", focused: true, order: 1 } },
    { id: fitId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "健身", focused: false, order: 2 } },
    { id: musicId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "音乐", focused: false, order: 3 } },
    {
      id: "00000000-0000-4000-8000-000000000611",
      type: "session",
      version: 1,
      deleted: false,
      updatedAt: day + "T10:00:00+08:00",
      data: {
        domainId: autoId,
        title: "自动化时段",
        day,
        status: "finished",
        manual: false,
        startedAt: day + "T09:00:00+08:00",
        endedAt: day + "T10:00:00+08:00",
        segments: [`${day}T09:00:00+08:00/${day}T10:00:00+08:00`],
        elapsedSeconds: 3600,
      },
    },
    {
      id: "00000000-0000-4000-8000-000000000612",
      type: "session",
      version: 1,
      deleted: false,
      updatedAt: day + "T10:30:00+08:00",
      data: {
        domainId: csId,
        title: "计算机重叠时段",
        day,
        status: "finished",
        manual: false,
        startedAt: day + "T09:30:00+08:00",
        endedAt: day + "T10:30:00+08:00",
        segments: [`${day}T09:30:00+08:00/${day}T10:30:00+08:00`],
        elapsedSeconds: 3600,
      },
    },
  ];
  await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/academy");

  // Top KPI totals must take the cross-domain union (1h 30m), not naive sum (2h).
  const stats = page.locator(".academy-directory .stats-strip > div");
  await expect(stats.filter({ hasText: "本月总推进" })).toContainText("1h 30m");
  await expect(stats.filter({ hasText: "累计投入" })).toContainText("1h 30m");

  const filterBar = page.locator(".ac-filter");
  await expect(filterBar.getByRole("button", { name: "重点 2" })).toHaveClass(/\bactive\b/);
  await expect(page.locator(".academy-grid button")).toHaveCount(2);
  await expect(page.locator(".academy-grid button").filter({ hasText: "自动化" })).toContainText("本月 1h 00m");
  await expect(page.locator(".academy-grid button").filter({ hasText: "计算机" })).toContainText("本月 1h 00m");
  await expect(page.locator(".academy-grid")).not.toContainText("健身");

  await filterBar.getByRole("button", { name: "全部", exact: true }).click();
  await expect(page.locator(".academy-grid button")).toHaveCount(4);
  await expect(page.locator(".academy-grid")).toContainText("健身");
});

test("Home Practice remembers selected branch across reloads, Academy jumps and mobile home, and updates when another target runs", async ({ page }) => {
  const autoId = "00000000-0000-4000-8000-000000000701";
  const csId = "00000000-0000-4000-8000-000000000702";
  const ctrlId = "00000000-0000-4000-8000-000000000711";
  const osId = "00000000-0000-4000-8000-000000000712";
  const initial: Entity[] = [
    { id: autoId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "自动化", focused: true, order: 0 } },
    { id: csId, type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "计算机", focused: true, order: 1 } },
    { id: ctrlId, type: "activity", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { domainId: autoId, name: "自动控制原理" } },
    { id: osId, type: "activity", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { domainId: csId, name: "操作系统" } },
  ];
  await syntheticWorkspace(page, true, 0, initial);
  await page.goto(base + "/");

  const domainSelect = page.getByLabel("快速推进领域");
  const activitySelect = page.getByLabel("快速推进子领域");
  await domainSelect.selectOption(autoId);
  await activitySelect.selectOption(ctrlId);
  await expect(activitySelect).toHaveValue(ctrlId);

  // Jumping from Academy -> 个人推进台 ↗ or browsing another domain in full Practice must NOT overwrite Home memory
  await page.goto(base + "/academy");
  await page.locator(".academy-grid button").filter({ hasText: "计算机" }).click();
  await page.getByText("个人推进台 ↗").click();
  await expect(page.locator(".domain-chips button.selected")).toContainText("计算机");

  await page.goto(base + "/");
  await expect(domainSelect).toHaveValue(autoId);
  await expect(activitySelect).toHaveValue(ctrlId);
  await page.reload();
  await expect(domainSelect).toHaveValue(autoId);
  await expect(activitySelect).toHaveValue(ctrlId);

  // Actually starting a session on 计算机 -> 操作系统 updates Home memory
  await page.goto(base + "/practice");
  await page.locator(".domain-chips button").filter({ hasText: "计算机" }).click();
  await page.locator(".activity-list button, .practice-activities button").filter({ hasText: "操作系统" }).first().click();
  await page.getByRole("button", { name: /开始推进/ }).first().click();
  const cancelBtn = page.getByRole("button", { name: /取消本次|取消误触|废弃不计入/ }).first();
  await expect(cancelBtn).toBeVisible();
  await cancelBtn.click();
  await expect(cancelBtn).toHaveCount(0);

  await page.goto(base + "/");
  await expect(domainSelect).toHaveValue(csId);
  await expect(activitySelect).toHaveValue(osId);

  // Mobile Home shares and persists the same target memory in Stable
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/");
  const mobileDomain = page.getByLabel("选择推进领域");
  const mobileActivity = page.getByLabel("选择推进子领域");
  await expect(mobileDomain).toHaveValue(csId);
  await expect(mobileActivity).toHaveValue(osId);
  await mobileDomain.selectOption(autoId);
  await mobileActivity.selectOption(ctrlId);
  await page.reload();
  await expect(mobileDomain).toHaveValue(autoId);
  await expect(mobileActivity).toHaveValue(ctrlId);
});

test("Mac AppLock UI is hidden outside Beta or without the Mac bridge", async ({ page }) => {
  // 1) Stable channel WITH Mac AppLock bridge: no UI and no read/save commands.
  await page.addInitScript(() => {
    const actions: string[] = [];
    Reflect.set(window, "appLockActions", actions);
    Object.defineProperty(window, "webkit", {
      value: {
        messageHandlers: {
          selfOSAppLock: {
            async postMessage(msg: string) {
              const body = JSON.parse(msg);
              actions.push(body.action);
              if (body.action === "probe") return null;
              throw new Error("unexpected-" + body.action);
            },
          },
        },
      },
    });
  });
  await syntheticWorkspace(page, false);
  await page.goto(base + "/settings");
  await expect(page.getByText("版本模式（正式版 / 测试版）")).toBeVisible();
  await expect(page.getByRole("button", { name: "应用锁", exact: true })).toHaveCount(0);
  const stableActions = await page.evaluate(() => Reflect.get(window, "appLockActions") as string[]);
  expect(stableActions.filter((a) => a !== "probe")).toEqual([]);

  // 2) Beta channel WITHOUT Mac AppLock bridge: no UI.
  const pageNoBridge = await page.context().newPage();
  await syntheticWorkspace(pageNoBridge, true);
  await pageNoBridge.goto(base + "/settings");
  await pageNoBridge.getByRole("button", { name: "测试版", exact: true }).click();
  await expect(pageNoBridge.getByRole("button", { name: "应用锁", exact: true })).toHaveCount(0);
  await pageNoBridge.evaluate(() => {
    localStorage.setItem("pc-next-open-tabs", JSON.stringify(["home", "appLock"]));
    localStorage.setItem("pc-next-split-right", JSON.stringify("appLock"));
  });
  await pageNoBridge.goto(base + "/appLock");
  await expect(pageNoBridge.locator(".studio-sidebar")).toBeVisible();
  await expect(pageNoBridge.locator(".applock-panel, .workspace-panes.split")).toHaveCount(0);
  await expect(pageNoBridge.getByText("应用锁", { exact: true })).toHaveCount(0);
  await pageNoBridge.close();
});

test("Mac AppLock workspace handles first setup, approval failure, deleted domains, drift, tomorrow diff and unregister", async ({ page }) => {
  const start = Date.parse(day + "T00:00:00+08:00");
  const nowSec = Math.floor((start + 10 * 3600_000) / 1000);
  const midnightSec = Math.floor(start / 1000) + 86400;
  await page.clock.install({ time: nowSec * 1000 });
  page.on("dialog", (d) => d.accept());

  await page.addInitScript(({ nowSec, midnightSec }) => {
    let failNextSaveWith: string | null = "backgroundApproval";
    let readCountAfterSave = 0;
    const savedCalls: Array<{ plan: unknown; revision: string }> = [];
    const actions: string[] = [];
    let state: Record<string, unknown> = {
      configured: false,
      today: { enabled: false, rules: [] },
      tomorrow: null,
      revision: "rev-0",
      day: "2026-12-17",
      midnight: midnightSec,
      now: nowSec,
      background: "inactive",
      monitorRunning: false,
      locked: [],
      passes: {},
      aiApps: ["com.openai.codex"],
      reviewerAvailable: true,
      waits: {},
      progress: {},
      names: {},
      history: [],
    };
    Reflect.set(window, "mockLock", {
      savedCalls,
      actions,
      getState: () => state,
      setState: (next: Record<string, unknown>) => { state = next; },
      setFailNextSave: (code: string | null) => { failNextSaveWith = code; },
    });
    Object.defineProperty(window, "webkit", {
      value: {
        messageHandlers: {
          selfOSAppLock: {
            async postMessage(msg: string) {
              const body = JSON.parse(msg);
              actions.push(body.action);
              if (body.action === "probe") {
                return (state.today as { enabled: boolean }).enabled
                  ? { midnight: state.midnight, now: state.now, revision: state.revision, locked: state.locked, today: state.today }
                  : null;
              }
              if (body.action === "read") {
                if (state.configured && state.monitorRunning === false && (state.today as { enabled: boolean }).enabled) {
                  readCountAfterSave += 1;
                  if (readCountAfterSave >= 1) state = { ...state, monitorRunning: true };
                }
                return state;
              }
              if (body.action === "choose") {
                const pickCount = actions.filter((a) => a === "choose").length;
                return pickCount === 1
                  ? { appID: "com.example.video", name: "示例视频" }
                  : { appID: "com.example.game", name: "示例游戏" };
              }
              if (body.action === "save") {
                savedCalls.push({ plan: body.plan, revision: body.revision });
                if (failNextSaveWith) {
                  const err = failNextSaveWith;
                  failNextSaveWith = null;
                  throw new Error(err);
                }
                if (body.revision !== state.revision) throw new Error("stale");
                const nextRev = "rev-" + savedCalls.length;
                const plan = body.plan as { enabled: boolean; rules: Array<{ appID: string; domains: string[]; pomodoros?: number; minutes?: number }> };
                if (!(state.today as { enabled: boolean }).enabled) {
                  state = {
                    ...state,
                    configured: true,
                    today: plan,
                    tomorrow: null,
                    revision: nextRev,
                    background: "enabled",
                    monitorRunning: false,
                    locked: plan.enabled ? plan.rules.map((r) => r.appID) : [],
                    progress: plan.enabled ? { "com.example.video": { seconds: 3599, pomodoros: 1 } } : {},
                    names: { "com.example.video": "示例视频" },
                  };
                } else if (!plan.enabled) {
                  state = { ...state, tomorrow: plan, revision: nextRev };
                } else {
                  state = { ...state, today: plan, tomorrow: null, revision: nextRev };
                }
                return state;
              }
              if (body.action === "unregister") {
                state = { ...state, background: "inactive", monitorRunning: false };
                return state;
              }
              return state;
            },
          },
        },
      },
    });
  }, { nowSec, midnightSec });

  await syntheticWorkspace(page, true, 0, [
    { id: "domain-learning", type: "domain", version: 1, deleted: false, updatedAt: day + "T00:00:00Z", data: { name: "学习与创造", order: 0 } },
  ]);
  await page.goto(base + "/settings");
  await page.getByRole("button", { name: "测试版", exact: true }).click();

  await expect(page.locator(".applock-panel")).toHaveCount(0);
  await page.locator(".studio-sidebar").getByRole("button", { name: "应用锁", exact: true }).click();
  await expect(page).toHaveURL(/\/appLock$/);
  const panel = page.locator(".applock-panel");
  const rulesTab = panel.getByRole("tab", { name: /规则编排/ });
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await rulesTab.click();
  await expect(panel).toBeVisible();
  await expect(panel.locator(".applock-pill").first()).toHaveText("未启用");

  // Enable + pick an app + configure rule
  await panel.getByRole("checkbox", { name: /启用本机应用自律锁/ }).check();
  await panel.getByRole("button", { name: "＋ 选择受限应用" }).click();
  await expect(panel.getByRole("heading", { name: "示例视频" })).toBeVisible();
  await panel.getByRole("button", { name: "指定领域", exact: true }).click();
  await panel.getByRole("button", { name: "学习与创造", exact: true }).click();
  await panel.getByLabel("示例视频 番茄钟目标").fill("2");
  await panel.getByRole("checkbox", { name: /有效时长/ }).check();
  await panel.getByLabel("示例视频 分钟目标").fill("60");
  await panel.getByRole("button", { name: "保存并首次启用自律锁" }).click();

  // Pre-auth confirmation warns first enable locks immediately
  const preAuth = panel.getByRole("region", { name: "首次启用自律锁确认" });
  await expect(preAuth).toContainText("首次启用后将立即生效");
  await preAuth.getByRole("button", { name: "确认规则并生成离线恢复密钥" }).click();

  // First save fails with backgroundApproval -> warns clearly without having generated a wasted key
  await expect(panel).toContainText("本次未生成新密钥");

  // Batch template: adding a 2nd app inherits 1st app's config; unified template applies to all while preserving per-app edits
  await panel.getByRole("button", { name: "＋ 选择受限应用" }).click();
  await expect(panel.getByLabel("示例游戏 番茄钟目标")).toHaveValue("2");
  await expect(panel.getByLabel("示例游戏 分钟目标")).toHaveValue("60");
  const roster = panel.getByLabel("受限应用编排列表");
  await roster.getByRole("button", { name: /统一规则模板/ }).click();
  await panel.getByLabel("统一模板 番茄钟目标").fill("4");
  await panel.getByRole("button", { name: /套用到全部受限应用/ }).click();
  await roster.getByRole("button", { name: /示例游戏/ }).click();
  await expect(panel.getByLabel("示例游戏 番茄钟目标")).toHaveValue("4");
  await panel.getByLabel("示例游戏 番茄钟目标").fill("6");
  await roster.getByRole("button", { name: /示例视频/ }).click();
  await expect(panel.getByLabel("示例视频 番茄钟目标")).toHaveValue("4");
  await roster.getByRole("button", { name: /示例游戏/ }).click();
  // Remove the 2nd app so subsequent single-app assertions stay clean
  await panel.getByRole("button", { name: "移除应用" }).click();
  await expect(panel.getByLabel("示例视频 番茄钟目标")).toHaveValue("4");
  await panel.getByLabel("示例视频 番茄钟目标").fill("2");

  // Second save succeeds with monitorRunning:false -> follow-up read upgrades to 保护运行中
  await panel.getByRole("button", { name: "保存并首次启用自律锁" }).click();
  await panel.getByRole("region", { name: "首次启用自律锁确认" }).getByRole("button", { name: "确认规则并生成离线恢复密钥" }).click();
  // Floor rounding: 3599s must render as 59 / 60 分钟, NEVER 60 / 60
  await expect(panel).toContainText("59 / 60 分钟");
  await page.clock.fastForward(2000);
  await expect(panel.locator(".applock-pill").first()).toHaveText("保护运行中");

  // Deleted domain preservation: inject a rule referencing deleted domain ID, edit minutes, save
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockLock");
    const cur = mock.getState();
    mock.setState({
      ...cur,
      revision: "rev-deleted-domain",
      today: {
        enabled: true,
        rules: [{ appID: "com.example.video", domains: ["deleted-domain-xyz"], mode: "all", pomodoros: 1, minutes: 30 }],
      },
    });
  });
  await panel.getByRole("button", { name: "刷新状态" }).click();
  await expect(panel).toContainText("已删除领域");
  await rulesTab.click();
  await panel.getByLabel("示例视频 分钟目标").fill("45");
  await panel.getByRole("button", { name: "保存规则" }).click();
  const savedAfterDeleted = await page.evaluate(() => Reflect.get(window, "mockLock").savedCalls.at(-1));
  expect(savedAfterDeleted.plan.rules[0].domains).toEqual(["deleted-domain-xyz"]);
  expect(savedAfterDeleted.plan.rules[0].minutes).toBe(45);

  // Dirty draft + revision drift protection: push new revision externally, verify draft is NOT clobbered
  await rulesTab.click();
  await panel.getByLabel("示例视频 分钟目标").fill("90");
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockLock");
    const cur = mock.getState();
    const next = { ...cur, revision: "rev-external-99", now: cur.now + 5 };
    mock.setState(next);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: next, unlocked: [] } }));
  });
  await expect(panel.getByLabel("示例视频 分钟目标")).toHaveValue("90");
  await expect(panel).toContainText("本机状态在编辑期间已更新");
  await panel.getByRole("button", { name: "丢弃草稿并加载最新" }).click();
  await expect(panel.getByLabel("示例视频 分钟目标")).toHaveValue("45");

  // Disabling schedules tomorrow diff; cancelling tomorrow diff works cleanly
  await panel.getByRole("checkbox", { name: /启用本机应用自律锁/ }).uncheck();
  await panel.getByRole("button", { name: "保存规则" }).click();
  await expect(panel).toContainText("明日零点待生效变更");
  await panel.getByRole("button", { name: "取消待生效改动" }).click();
  await expect(panel).not.toContainText("明日零点待生效变更");

  // Unregister appears only when today & tomorrow disabled and background != inactive
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockLock");
    const cur = mock.getState();
    mock.setState({
      ...cur,
      revision: "rev-disabled",
      today: { enabled: false, rules: [] },
      tomorrow: null,
      background: "enabled",
      monitorRunning: false,
      locked: [],
    });
  });
  await panel.getByRole("button", { name: "刷新状态" }).click();
  await rulesTab.click();
  const unregBtn = panel.getByRole("button", { name: "移除系统后台注册" });
  await expect(unregBtn).toBeVisible();
  await unregBtn.click();
  await expect(panel).toContainText("已移除自律锁的系统后台注册");
  await expect(unregBtn).toHaveCount(0);
  await page.locator(".studio-sidebar").getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "分屏查看" }).click();
  await page.locator(".split-menu").getByRole("button", { name: "应用锁" }).click();
  await expect(page.locator(".workspace-panes.split .applock-panel")).toBeVisible();
  await page.getByRole("button", { name: "正式版", exact: true }).click();
  await expect(page.locator(".applock-panel, .workspace-panes.split")).toHaveCount(0);
  await expect(page.getByText("应用锁", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("pc-next-open-tabs"))).not.toContain("appLock");
  expect(await page.evaluate(() => localStorage.getItem("pc-next-split-right"))).toBe("null");
});

test("Mac AppLockHost handles block->hideFailed upgrade, Codex AI review, daily AI card, 23:55 cutoff, and history", async ({ page }) => {
  const start = Date.parse(day + "T00:00:00+08:00");
  const nowSec = Math.floor((start + 14 * 3600_000) / 1000);
  const midnightSec = Math.floor(start / 1000) + 86400;
  await page.clock.install({ time: nowSec * 1000 });

  await page.addInitScript(({ nowSec, midnightSec }) => {
    const actions: Array<{ action: string; appID?: string; reason?: string; consent?: boolean; revision?: string }> = [];
    let beginAttempts = 0;
    let lockedBeforeRecovery: string[] = [];
    const historyRows = [
      ...Array.from({ length: 31 }, (_, i) => ({
        at: nowSec - 3600 + i, kind: "requested", appID: "com.example.video", reason: "历史申请-" + i,
      })),
      { at: nowSec - 1800, kind: "requested", appID: "com.example.video", reason: "临时查课程回放" },
      { at: nowSec - 1700, kind: "denied", appID: "com.example.video", reason: "想看一会儿视频" },
      { at: nowSec - 1600, kind: "unavailable", appID: "com.example.video", reason: "断网时提交" },
      { at: nowSec - 1500, kind: "approved", appID: "com.example.video", reason: "临时查课程回放" },
      { at: nowSec - 900, kind: "temporary", appID: "com.example.video", reason: "临时查课程回放", until: nowSec + 900 },
      { at: nowSec - 600, kind: "aiCard", until: nowSec + 300 },
      { at: nowSec - 300, kind: "recovery", until: midnightSec },
    ];
    let state: Record<string, unknown> = {
      configured: true,
      today: {
        enabled: true,
        rules: [
          { appID: "com.example.video", domains: ["domain-learning"], mode: "all", pomodoros: 1, minutes: 30 },
          { appID: "com.openai.codex", domains: ["domain-learning"], mode: "all", pomodoros: 1, minutes: 30 },
        ],
      },
      tomorrow: null,
      revision: "rev-1",
      day: "2026-12-17",
      midnight: midnightSec,
      now: nowSec,
      background: "enabled",
      monitorRunning: true,
      locked: ["com.example.video", "com.openai.codex"],
      passes: {},
      aiApps: ["com.openai.codex"],
      reviewerAvailable: true,
      waits: {},
      progress: {
        "com.example.video": { seconds: 600, pomodoros: 0 },
        "com.openai.codex": { seconds: 600, pomodoros: 0 },
      },
      names: { "com.example.video": "示例视频", "com.openai.codex": "Codex 测试" },
      history: historyRows,
      lastBlock: null,
    };
    Reflect.set(window, "mockHostLock", {
      actions,
      getState: () => state,
      setState: (next: Record<string, unknown>) => { state = next; },
    });
    Object.defineProperty(window, "webkit", {
      value: {
        messageHandlers: {
          selfOSAppLock: {
            async postMessage(msg: string) {
              const body = JSON.parse(msg);
              actions.push(body);
              if (body.action === "probe") {
                return { midnight: state.midnight, now: state.now, revision: state.revision, locked: state.locked, today: state.today };
              }
              if (body.action === "read") return state;
              if (body.action === "begin") {
                if (!body.consent) throw new Error("consentRequired");
                beginAttempts += 1;
                if (beginAttempts === 1) throw new Error("reviewTiming");
                if (beginAttempts === 2) throw new Error("reviewUnavailable");
                state = {
                  ...state,
                  waits: {
                    [body.appID]: {
                      reason: body.reason,
                      approvedAt: state.now as number,
                      readyAt: (state.now as number) + 300,
                      expiresAt: (state.now as number) + 900,
                    },
                  },
                };
                return state;
              }
              if (body.action === "confirm") {
                state = {
                  ...state,
                  locked: (state.locked as string[]).filter((id) => id !== body.appID),
                  waits: {},
                  passes: { [body.appID]: (state.now as number) + 1800 },
                };
                return state;
              }
              if (body.action === "useCard") {
                if (state.aiCardUntil != null) throw new Error("cardUsed");
                if (body.revision !== state.revision) throw new Error("stale");
                const aiSet = new Set(state.aiApps as string[]);
                const until = Math.min(state.midnight as number, (state.now as number) + 900);
                state = {
                  ...state,
                  aiCardUntil: until,
                  locked: (state.locked as string[]).filter((id) => !aiSet.has(id)),
                };
                return state;
              }
              if (body.action === "recover") {
                lockedBeforeRecovery = state.locked as string[];
                state = {
                  ...state,
                  locked: [],
                  recoveredUntil: state.midnight,
                };
                return state;
              }
              if (body.action === "cancelRecovery") {
                state = {
                  ...state,
                  locked: lockedBeforeRecovery,
                  recoveredUntil: undefined,
                };
                return state;
              }
              return state;
            },
          },
        },
      },
    });
  }, { nowSec, midnightSec });

  await syntheticWorkspace(page, true);
  await page.goto(base + "/settings");
  await page.getByRole("button", { name: "测试版", exact: true }).click();
  await page.goto(base + "/tasks");

  // 1) Block event -> banner appears; non-AI app does NOT show daily AI card button; same-second hideFailed upgrades in place
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const blkAt = cur.now - 1;
    const s1 = { ...cur, lastBlock: { appID: "com.example.video", at: blkAt, kind: "blocked" } };
    mock.setState(s1);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: s1, unlocked: [] } }));
  });
  const banner = page.locator(".applock-banner[role='alert']");
  await expect(banner).toContainText("「示例视频」当前受限");
  await expect(banner).toContainText("10 分钟");
  await expect(banner.getByRole("button", { name: /使用今日 AI 卡/ })).toHaveCount(0);

  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const s2 = { ...cur, lastBlock: { appID: "com.example.video", at: cur.lastBlock.at, kind: "hideFailed" } };
    mock.setState(s2);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: s2, unlocked: [] } }));
  });
  await expect(banner).toContainText("未能自动隐藏「示例视频」窗口");

  // 2) Scheme A emergency unlock with Codex AI review: denied -> unavailable -> approved -> wait -> confirm
  await banner.getByRole("button", { name: "紧急解锁" }).click();
  const modal = page.getByRole("dialog", { name: "自律锁紧急解锁" });
  await expect(modal).toBeVisible();
  await expect(modal.locator("input[type='password']")).toHaveCount(0);
  await expect(modal).toContainText("将把理由及目标应用标识交给 Codex 审核");

  // Verify idle modal does NOT keep sending read
  const readsBeforeIdle = await page.evaluate(() =>
    (Reflect.get(window, "mockHostLock").actions as Array<{ action: string }>).filter((a) => a.action === "read").length,
  );
  await page.clock.fastForward(3000);
  const readsAfterIdle = await page.evaluate(() =>
    (Reflect.get(window, "mockHostLock").actions as Array<{ action: string }>).filter((a) => a.action === "read").length,
  );
  expect(readsAfterIdle).toBe(readsBeforeIdle);

  // Attempt 1: reviewTiming
  await modal.getByLabel("紧急解锁原因").fill("只是想看一眼");
  await modal.getByRole("button", { name: "提交 AI 审核" }).click();
  await expect(modal).toContainText("还缺少现在就要处理的原因");

  // Attempt 2: reviewUnavailable
  await modal.getByLabel("紧急解锁原因").fill("需要紧急回复一条工作资料并导出文件");
  await modal.getByRole("button", { name: "提交 AI 审核" }).click();
  await expect(modal).toContainText("AI 审核暂不可用");

  // Attempt 3: approved -> enters 5-min cooldown with consent: true
  await modal.getByRole("button", { name: "提交 AI 审核" }).click();
  await expect(modal).toContainText("AI 审核已通过 · 冷却等待中");
  const lastBegin = await page.evaluate(() =>
    (Reflect.get(window, "mockHostLock").actions as Array<{ action: string; consent?: boolean }>).filter((a) => a.action === "begin").at(-1),
  );
  expect(lastBegin?.consent).toBe(true);

  // Advance clock past 5 min cooldown -> confirm button becomes visible
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    mock.setState({ ...cur, now: cur.now + 310 });
  });
  await page.clock.fastForward(310_000);
  await modal.getByRole("button", { name: "确认临时放行" }).click();
  await expect(modal).toContainText("已临时放行「示例视频」");
  await expect(banner).toHaveCount(0);

  // 3) 23:55 midnight cutoff disables Scheme A; Scheme B recover + CLI command remain available
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const late = cur.midnight - 240; // 23:56 Shanghai
    const sLate = { ...cur, now: late, locked: ["com.example.video"], passes: {}, waits: {} };
    mock.setState(sLate);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: sLate, unlocked: [] } }));
  });
  await expect(modal).toContainText("距离上海时间零点已不足 5 分钟");
  await modal.getByRole("button", { name: "网页不可用时的终端恢复命令" }).click();
  await expect(modal).toContainText("SelfOSAppLock\" recover");
  await modal.getByRole("button", { name: "用离线密钥放行全部应用" }).click();
  await expect(modal).toContainText("离线密钥验证成功");
  await modal.getByRole("button", { name: "关闭", exact: true }).click();

  await page.locator(".studio-sidebar").getByRole("button", { name: "应用锁", exact: true }).click();
  const recoveredPanel = page.locator(".applock-panel");
  await expect(recoveredPanel).toContainText("离线密钥全量放行中");
  await recoveredPanel.getByRole("button", { name: /取消放行/ }).click();
  await expect(recoveredPanel).toContainText("已取消离线密钥放行，未达到目标的应用已恢复锁定");
  await expect(recoveredPanel.getByRole("button", { name: /取消放行/ })).toHaveCount(0);
  const cancelRecoverySent = await page.evaluate(() =>
    (Reflect.get(window, "mockHostLock").actions as Array<{ action: string }>)
      .some((a) => a.action === "cancelRecovery"),
  );
  expect(cancelRecoverySent).toBe(true);

  // 4) Daily AI Card in block banner & lock workspace (next day after midnight): unused -> active -> used -> midnight reset
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const nextMidnight = (cur.midnight as number) + 86400;
    const t = (cur.midnight as number) + 3600; // 01:00 next day (monotonically after previous write)
    const sAi = {
      ...cur,
      now: t,
      midnight: nextMidnight,
      recoveredUntil: undefined,
      aiCardUntil: undefined,
      locked: ["com.openai.codex"],
      lastBlock: { appID: "com.openai.codex", at: t - 1, kind: "blocked" },
    };
    mock.setState(sAi);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: sAi, unlocked: [] } }));
  });
  await expect(banner).toContainText("「Codex 测试」当前受限");
  await banner.getByRole("button", { name: "使用今日 AI 卡 · 15 分钟" }).click();
  await expect(page.locator(".applock-banner.unlocked")).toContainText("今日 AI 卡");

  // Already in the lock workspace: verify active -> used -> midnight reset.
  const panel = page.locator(".applock-panel");
  await expect(panel).toContainText("每日 AI 卡");
  await expect(panel).toContainText("使用中");

  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const expired = { ...cur, now: (cur.aiCardUntil as number) + 10, locked: ["com.openai.codex"] };
    mock.setState(expired);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: expired, unlocked: [] } }));
  });
  await expect(panel).toContainText("今日已用");

  // Midnight rollover clears aiCardUntil -> card becomes available again
  await page.evaluate(() => {
    const mock = Reflect.get(window, "mockHostLock");
    const cur = mock.getState();
    const nextDay = {
      ...cur,
      now: (cur.midnight as number) + 60,
      midnight: (cur.midnight as number) + 86400,
      aiCardUntil: undefined,
      locked: ["com.openai.codex"],
    };
    mock.setState(nextDay);
    window.dispatchEvent(new CustomEvent("selfos-lock-changed", { detail: { state: nextDay, unlocked: [] } }));
  });
  await expect(panel.getByRole("button", { name: "使用今日 AI 卡 · 15 分钟" })).toBeVisible();

  // 5) History viewer distinguishes all 7 kinds and groups by date
  await panel.getByRole("tab", { name: /解锁记录/ }).click();
  await expect(panel).toContainText("发起审核");
  await expect(panel).toContainText("审核拒绝");
  await expect(panel).toContainText("审核失败");
  await expect(panel).toContainText("审核获批");
  await expect(panel).toContainText("临时放行");
  await expect(panel).toContainText("使用每日 AI 卡");
  await expect(panel).toContainText("离线密钥全量放行");
  await expect(panel).toContainText("临时查课程回放");
  await panel.getByRole("button", { name: "仅看申请理由", exact: true }).click();
  await expect(panel.locator(".al-history-entry")).toHaveCount(30);
  await expect(panel.locator(".al-history-groups")).not.toContainText("审核获批");
  await panel.getByRole("button", { name: /加载更早 30 条记录/ }).click();
  await expect(panel).toContainText("历史申请-0");
});

test("Android mobile fixes: light readability, finance concurrency/budget ID, IME guard and back dismiss", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const month = day.slice(0, 7);
  const { rows, remoteEdit } = await syntheticWorkspace(page, false, 0, [
    {
      id: "ios-budget-uuid-1",
      type: "budget",
      version: 1,
      deleted: false,
      updatedAt: day + "T00:00:00Z",
      data: { month, amountMinor: "200000" },
    },
    {
      id: "exp-concurrent-1",
      type: "expense",
      version: 1,
      deleted: false,
      updatedAt: day + "T01:00:00Z",
      data: {
        title: "咖啡",
        day,
        amountMinor: "1800",
        categoryId: "category-food",
        necessary: true,
        mode: "immediate",
      },
    },
  ]);

  await page.addInitScript(() => {
    localStorage.setItem("pc-next-theme", JSON.stringify("light"));
  });

  // 1) Light-mode prose & active search button contrast + Today running timer size + Android Back
  await page.goto(base + "/thoughts");
  await page.getByText("把注意力放回可以做的事").click();
  const proseColor = await page.locator(".mw-prose").evaluate((el) => getComputedStyle(el).color);
  expect(proseColor).not.toMatch(/255,\s*255,\s*255/);
  await page.locator(".ms-nav-back").click();
  await page.locator(".ms-nav-back").click();
  await page.getByRole("button", { name: "搜索" }).click();
  await expect
    .poll(() =>
      page
        .locator(".ms-tab-search.active")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .toBe("rgb(24, 24, 24)");

  // 2) Today live timer stays 40px and Android back dismisses its action sheet
  await page.getByRole("button", { name: "今日" }).click();
  await page.locator(".ms-play-circle").click();
  const timerFontSize = await page.locator(".ms-live-digits .timer-digits").evaluate((el) => getComputedStyle(el).fontSize);
  expect(timerFontSize).toBe("40px");
  await page.getByRole("button", { name: "本次计时选项" }).click();
  await expect(page.getByRole("dialog", { name: "本次计时" })).toBeVisible();
  const handled = await page.evaluate(() => window.__selfOSHandleBack?.() ?? false);
  expect(handled).toBe(true);
  await expect(page.getByRole("dialog", { name: "本次计时" })).toBeHidden();

  // 3) Mobile Finance: budget edit reuses iPhone UUID (no duplicate) & expense title edit preserves concurrent remote amount
  await page.goto(base + "/expenses");
  await page.getByRole("button", { name: "更多花销选项" }).click();
  await page.getByRole("button", { name: "月度预算" }).click();
  await page.locator('.mk-sheet input[inputmode="decimal"]').fill("3200");
  await page.locator(".mk-sheet").getByRole("button", { name: "保存" }).click();
  await expect.poll(() => rows.filter((r) => r.type === "budget").length).toBe(1);
  await expect.poll(() => rows.find((r) => r.id === "ios-budget-uuid-1")?.data.amountMinor).toBe("320000");

  await page.getByText("咖啡").click();
  await expect(page.locator(".mk-sheet")).toBeVisible();
  remoteEdit("exp-concurrent-1", { amountMinor: "2600" });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.locator('.mk-sheet input[placeholder="买了什么"]').fill("拿铁咖啡");
  await page.locator(".mk-sheet").getByRole("button", { name: "保存" }).click();
  await expect.poll(() => rows.find((r) => r.id === "exp-concurrent-1")?.data.title).toBe("拿铁咖啡");
  expect(rows.find((r) => r.id === "exp-concurrent-1")?.data.amountMinor).toBe("2600");

  // 4) IME composition Enter on InkComposer does not submit prematurely
  await page.goto(base + "/raw");
  const composer = page.locator(".mk-composer-input");
  await composer.fill("中文输入测试");
  await composer.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await expect(composer).toHaveValue("中文输入测试");
  expect(rows.filter((r) => r.type === "journal" && r.data.kind === "raw")).toHaveLength(0);
});
