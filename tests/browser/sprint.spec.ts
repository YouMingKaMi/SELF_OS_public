import { expect, test } from "@playwright/test";
import { browserLaunchOptions } from "./options.ts";
import { buildApp, developmentAuth } from "../../services/api/app.ts";
import { composeRules } from "../../services/api/compose.ts";
import { MemoryStore, SyncService } from "../../modules/kernel/server.ts";

test.use({
  launchOptions: browserLaunchOptions,
  viewport: { width: 1440, height: 950 },
});

test("Sprint Beta: empty deletion, draft refresh, precise entry and reopening", async ({ page }) => {
  const url = "http://127.0.0.1:" + (process.env.COUNCIL_WEB_PORT ?? "8900") + "/sprint";
  await page.addInitScript(() => {
    Object.assign(window, { SelfOSAndroid: { isLocalMode: () => true } });
  });
  await page.route("**/v1/**", (route) => route.abort());
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto(url);
  await expect(page.getByText("今日", { exact: true }).first()).toBeVisible();
  await expect(button("创建新一期 Sprint")).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("pc-next-release-channel", "beta"));
  await page.goto(url);
  async function create() {
    await button("创建新一期 Sprint").click();
    await dialog.locator("input").first().fill("合成验收");
    await dialog.locator("textarea").first().fill("阅读");
    await button("创建 Sprint").click();
    await button("调整线路").click();
  }
  await create();
  await button("整期设置").click();
  page.once("dialog", (message) => message.accept());
  await button("删除空 Sprint").click();
  await create();
  await dialog.getByRole("button", { name: /每日定量副线/ }).click();
  await dialog.getByPlaceholder("例如：英文原版书阅读").fill("读书");
  await button("+ 添加副线").click();
  await expect(dialog.getByText("读书", { exact: true }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "完成", exact: true }).click();
  await button("补记 / 改备注").click();
  await dialog.locator('input[type="number"]').fill("1.125");
  await dialog.locator("textarea").fill("切换窗口不丢字");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.locator("textarea")).toHaveValue("切换窗口不丢字");
  await button("保存记录").click();
  await expect(page.locator(".sp-leg").first()).toContainText("1.125");
  await button("复盘 / 结束").click();
  await button("确认结束本期").click();
  await expect(button("创建新一期 Sprint")).toBeVisible();
  await page.getByText("合成验收", { exact: true }).first().click();
  await button("重新打开").click();
  await button("补记 / 改备注").click();
  await expect(dialog.locator('input[type="number"]')).toHaveValue("1.125");
  await expect(dialog.locator("textarea")).toHaveValue("切换窗口不丢字");
});

test("Sprint sync: desktop and narrow phone share one entry and preserve a stale draft", async ({
  browser,
}) => {
  const sync = new SyncService(new MemoryStore(), composeRules());
  const owner = "sprint-browser";
  const app = buildApp(sync, developmentAuth("test-sprint", owner));
  const url = "http://127.0.0.1:" + (process.env.COUNCIL_WEB_PORT ?? "8900") + "/sprint";
  const desktop = await browser.newPage({ serviceWorkers: "block" });
  const phone = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  try {
    for (const p of [desktop, phone]) {
      await p.addInitScript(() => localStorage.setItem("pc-next-release-channel", "beta"));
      await p.route("**/v1/**", async (route) => {
        const req = route.request();
        const { pathname, search } = new URL(req.url());
        if (pathname === "/v1/events") return route.abort();
        const response = await app.inject({
          method: req.method() === "POST" ? "POST" : "GET",
          url: pathname + search,
          headers: { ...req.headers(), authorization: "Bearer test-sprint" },
          payload: req.postData() ?? undefined,
        });
        await route.fulfill({
          status: response.statusCode,
          contentType: "application/json",
          body: response.body,
        });
      });
    }
    const dialog = desktop.getByRole("dialog");
    await desktop.goto(url);
    await desktop.getByText("创建新一期 Sprint", { exact: true }).click();
    await dialog.locator("input").first().fill("同步验收");
    await dialog.locator("textarea").first().fill("练习阅读");
    await dialog.getByText("创建 Sprint", { exact: true }).click();
    await desktop.getByText("调整线路", { exact: true }).click();
    await dialog.getByPlaceholder(/新节点标题/).fill("学习".repeat(55));
    await dialog.getByText("+ 加节点", { exact: true }).click();
    await expect(dialog.getByText("已添加节点。")).toBeVisible();
    await dialog.getByRole("button", { name: /每日定量副线/ }).click();
    await dialog.getByPlaceholder("例如：英文原版书阅读").fill("读书");
    await dialog.getByText("+ 添加副线", { exact: true }).click();
    await expect(dialog.getByText("读书", { exact: true }).first()).toBeVisible();
    await dialog.getByRole("button", { name: "完成", exact: true }).click();
    const rows = async () => (await sync.readLive(owner, ["sprintLine", "sprintNode", "sprintEntry"])).rows;
    const entryAmounts = async () =>
      (await rows()).filter((r) => r.type === "sprintEntry").map((r) => r.data.amount);
    await expect.poll(async () => (await rows()).length).toBe(3);
    await phone.goto(url);
    await phone.locator(".sp-leg .sp-check-btn").first().click();
    await expect
      .poll(async () => (await rows()).find((r) => r.type === "sprintNode")?.data.completedDay)
      .toBe(0);
    await expect
      .poll(() => phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBeTruthy();
    const open = "补记 / 改备注";
    await desktop.getByText(open, { exact: true }).click();
    await dialog.locator('input[type="number"]').fill("9");
    await phone.getByText(open, { exact: true }).click();
    await phone.getByRole("dialog").locator('input[type="number"]').fill("3.25");
    await phone.getByText("保存记录", { exact: true }).click();
    await expect.poll(entryAmounts).toEqual([3.25]);
    await desktop.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(dialog.getByText(/3.25/).first()).toBeVisible();
    await dialog.getByText("保存记录", { exact: true }).click();
    await expect(dialog.getByText(/草稿已保留/)).toBeVisible();
    await expect(dialog.locator('input[type="number"]')).toHaveValue("9");
    await dialog.getByText("取消", { exact: true }).click();
    await desktop.getByText(open, { exact: true }).click();
    await dialog.locator('input[type="number"]').fill("5");
    await dialog.getByText("保存记录", { exact: true }).click();
    await expect.poll(entryAmounts).toEqual([5]);

    // A refresh while the review is open must not silently approve a different score.
    await desktop.getByText("复盘 / 结束", { exact: true }).click();
    await dialog.locator("textarea").first().fill("正在写的复盘");
    await phone.evaluate(() => window.dispatchEvent(new Event("online")));
    await phone.getByText(open, { exact: true }).click();
    const phoneDialog = phone.getByRole("dialog");
    await expect(phoneDialog.locator('input[type="number"]')).toHaveValue("5");
    await phoneDialog.locator('input[type="number"]').fill("6");
    await phone.getByText("保存记录", { exact: true }).click();
    await expect.poll(entryAmounts).toEqual([6]);
    await desktop.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(dialog.getByText(/读书 6\//)).toBeVisible();
    await dialog.getByText("确认结束本期", { exact: true }).click();
    await expect(dialog.getByText(/核对下方最新进度/)).toBeVisible();
    await expect(dialog.locator("textarea").first()).toHaveValue("正在写的复盘");
    const plan = async () => (await sync.readLive(owner, ["sprint"])).rows[0].data;
    expect((await plan()).status).toBe("active");
    await dialog.getByText("确认结束本期", { exact: true }).click();
    await expect.poll(async () => (await plan()).status).toBe("completed");
    await phone.evaluate(() => window.dispatchEvent(new Event("online")));
    for (const p of [desktop, phone]) await p.locator(".sp-hl-btn").first().click();
    await dialog.locator("textarea").fill("电脑保留这段");
    await phoneDialog.locator("textarea").fill("手机的复盘");
    await phoneDialog.getByText("保存复盘", { exact: true }).click();
    await expect.poll(async () => (await plan()).result).toBe("手机的复盘");
    await desktop.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(dialog.getByText(/最新复盘为/)).toBeVisible();
    await expect(dialog.locator("textarea")).toHaveValue("电脑保留这段");
    await dialog.getByText("保存复盘", { exact: true }).click();
    await expect(dialog.getByText(/另一台设备已修改/)).toBeVisible();
    expect((await plan()).result).toBe("手机的复盘");
    await dialog.getByText("已对照，继续编辑").click();
    await dialog.locator("textarea").fill("电脑保留这段，合并手机的复盘");
    await dialog.getByText("保存复盘", { exact: true }).click();
    await expect.poll(async () => (await plan()).result).toBe("电脑保留这段，合并手机的复盘");
  } finally {
    await desktop.close();
    await phone.close();
    await app.close();
  }
});

test("Sprint editing: duration edges, long node ordering and reload", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { SelfOSAndroid: { isLocalMode: () => true } });
    localStorage.setItem("pc-next-release-channel", "beta");
  });
  await page.route("**/v1/**", (route) => route.abort());
  await page.goto("http://127.0.0.1:" + (process.env.COUNCIL_WEB_PORT ?? "8900") + "/sprint");
  const dialog = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("创建新一期 Sprint");
  await dialog.locator("input").first().fill("周期验收");
  await dialog.locator("textarea").first().fill("学习");
  const dates = dialog.locator('input[type="date"]');
  await dates.first().fill("2025-03-01");
  for (const end of ["2025-03-20", "2025-04-12"]) {
    await dates.last().fill(end);
    await click("创建 Sprint");
    await expect(dialog.getByText(/当前选择了/)).toBeVisible();
  }
  await dates.last().fill("2025-04-11");
  await click("创建 Sprint");
  await click("调整线路");
  const long = "这是一个很长的任务标题".repeat(10);
  const nodes = dialog.locator(".sp-node-item");
  for (let i = 1; i <= 24; i++) {
    await dialog.getByPlaceholder(/新节点标题/).fill(i + "-" + long);
    await dialog.getByLabel("计划第几天").fill(String(i));
    await click("+ 加节点");
    await expect(nodes).toHaveCount(i);
  }
  await nodes.first().getByRole("button", { name: "删", exact: true }).click();
  await expect(nodes).toHaveCount(23);
  await click("上移节点 3-" + long);
  await expect(nodes.first()).toContainText("3-" + long);
  await click("整期设置");
  await dates.last().fill("2025-03-21");
  await click("保存整期设置");
  await expect(dialog.getByText(/计划日超出了新周期/)).toBeVisible();
  await page.reload();
  await click("调整线路");
  await expect(nodes.first()).toContainText("3-" + long);
  await click("整期设置");
  await expect(dates.last()).toHaveValue("2025-04-11");
});
