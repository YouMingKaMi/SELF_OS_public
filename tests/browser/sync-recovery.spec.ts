import { expect, test } from "@playwright/test";
import type { Command } from "../../packages/contracts/entities.ts";
import type { RecoveryRequest } from "../../packages/contracts/recovery.ts";
import type { Pending } from "../../apps/web/src/data/entities.ts";
import { browserLaunchOptions } from "./options.ts";

test.use({ launchOptions: browserLaunchOptions, serviceWorkers: "block" });

test("restored dataset replaces confirmed rows only after a complete snapshot, with explicit draft review", async ({
  context, page,
}) => {
  const origin = process.env.COUNCIL_BROWSER_ORIGIN ?? "http://127.0.0.1:8900";
  const datasetId = "00000000-0000-4000-a000-000000000001";
  const initial = "00000000-0000-4000-a000-000000000002";
  const restored = "00000000-0000-4000-a000-000000000003";
  const snapshotId = "00000000-0000-4000-a000-000000000004";
  const task = (id: string, title: string) => ({
    id, type: "task", data: { title, status: "pending" },
    version: 1, updatedAt: "2026-11-18T00:00:00Z", deleted: false,
  });
  const before = task("00000000-0000-4000-a000-000000000005", "旧版已同步任务");
  const after = task("00000000-0000-4000-a000-000000000006", "恢复保存的第一条任务");
  const later = task("00000000-0000-4000-a000-000000000007", "恢复保存的第二条任务");
  let generation = initial;
  let failSecondPage = true;
  let postedBefore = 0, postedAfter = 0;
  let accepted: Command | undefined;
  await context.route(origin + "/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get("cursor");
    const scope = { datasetId, generation };
    const snapshot = { ...scope, watermark: "3", snapshotId, total: 3, expiresAt: "2026-12-01T00:00:00Z" };
    switch (url.pathname) {
      case "/v1/events":
        return route.fulfill({ body: "", contentType: "text/event-stream" });
      case "/v1/sync-state":
        return route.fulfill({ json: { ...scope, watermark: generation === initial ? "1" : "3",
          scopeRequired: generation === restored } });
      case "/v1/changes":
        expect(url.searchParams.get("generation")).toBe(generation);
        return route.fulfill({ json: { changes: cursor === "0" ? [{ entity: before, revision: "1" }] : [],
          nextCursor: cursor === "0" ? "1" : cursor, hasMore: false } });
      case "/v1/snapshots":
        expect(route.request().postDataJSON()).toEqual(scope);
        return route.fulfill({ json: snapshot });
      case "/v1/snapshots/" + snapshotId:
        if (url.searchParams.get("after") === "0")
          return route.fulfill({ json: { ...snapshot, records: [after], nextPosition: "1" } });
        return failSecondPage
          ? route.fulfill({ status: 500, json: { error: "test interruption" } })
          : route.fulfill({ json: { ...snapshot,
            records: [later, task(accepted!.entityId, "回执遗失但已同步")], nextPosition: null } });
      case "/v1/recovery-matches": {
        const { probes, scope: requested, watermark } = route.request().postDataJSON() as RecoveryRequest;
        expect(requested).toEqual(scope);
        expect(watermark).toBe(snapshot.watermark);
        expect(probes.map((probe) => probe.command)).toEqual([accepted]);
        return route.fulfill({ json: { matches: [{
          operationId: accepted!.operationId, entityId: accepted!.entityId, kind: "receipt",
        }] } });
      }
      case "/v1/commands": {
        const command = route.request().postDataJSON() as Command;
        expect(command.scope).toEqual(scope);
        if (generation === initial) {
          postedBefore++;
          if (command.data?.title === "回执遗失但已同步") accepted = command;
          return route.abort();
        }
        postedAfter++;
        return route.fulfill({ json: { outcome: "accepted", revision: "3",
          entity: task(command.entityId, String(command.data?.title)) } });
      }
      default:
        return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
    }
  });

  await page.goto(origin + "/tasks");
  await expect(page.getByText(before.data.title, { exact: true })).toBeVisible();
  const composer = page.getByLabel("添加任务", { exact: true });
  await composer.fill("回执遗失但已同步");
  await composer.press("Enter");
  await expect.poll(() => postedBefore).toBeGreaterThan(0);
  await expect(page.locator(".global-sync")).toContainText("服务器连接暂不可用");
  await composer.fill("待核对的离线任务");
  await composer.press("Enter");
  await expect(page.getByText("待核对的离线任务", { exact: true })).toBeVisible();

  generation = restored;
  const interrupted = page.waitForResponse((response) => response.status() === 500 &&
    new URL(response.url()).pathname.startsWith("/v1/snapshots/"));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await interrupted;
  await expect(page.getByText(before.data.title, { exact: true })).toBeVisible();
  await expect(page.getByText(after.data.title, { exact: true })).toHaveCount(0);

  failSecondPage = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".global-sync")).toContainText("有记录待处理");
  await expect(page.getByText(after.data.title, { exact: true })).toBeVisible();
  await expect(page.getByText(later.data.title, { exact: true })).toBeVisible();
  await expect(page.getByText("回执遗失但已同步", { exact: true })).toBeVisible();
  await expect(page.getByText(before.data.title, { exact: true })).toHaveCount(0);
  await expect(page.getByText("待核对的离线任务", { exact: true })).toHaveCount(0);
  expect(postedAfter).toBe(0);

  await page.goto(origin + "/settings");
  await expect(page.getByRole("heading", { name: "任务 · 待核对的离线任务", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "任务 · 回执遗失但已同步", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "重新提交本机版本" }).click();
  await expect.poll(() => postedAfter).toBe(1);
});

test("settings compare a session patch with the server on desktop and 390px mobile", async ({ page }) => {
  const origin = process.env.COUNCIL_BROWSER_ORIGIN ?? "http://127.0.0.1:8900";
  const id = "00000000-0000-4000-a000-0000000000b1";
  const conflict: Pending = {
    operationId: "session-conflict-fixture", entityId: id, entityType: "session",
    sequence: 1, state: "conflict", action: "patch", baseVersion: 2, occurredAt: "2026-12-14T13:05:42Z",
    data: { status: "cancelled", endedAt: "2026-12-14T13:05:42.332Z" },
    server: {
      id, type: "session", version: 4, deleted: false, updatedAt: "2026-12-14T08:37:54.220Z",
      data: { title: "单片机", status: "finished", elapsedSeconds: 1500, endedAt: "2026-12-14T08:37:53.399Z" },
    },
  };
  await page.route("**/v1/**", (route) =>
    new URL(route.request().url()).pathname === "/v1/changes"
      ? route.fulfill({ json: { changes: [], nextCursor: "0", hasMore: false } })
      : route.fulfill({ status: 404, json: {} }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/settings");
  await expect(page.locator(".global-sync")).toContainText("已同步");
  await page.evaluate(async (operation) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("council-next-v2");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("pending", "readwrite");
    tx.objectStore("pending").put(operation);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, conflict);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + "/settings");
    if (width === 390) await page.getByRole("button", { name: /待处理冲突/ }).click();
    const details = page.locator(width === 390 ? ".ms-shell" : ".conflict-list");
    await expect(details.getByText("计时记录 · 单片机", { exact: true })).toBeVisible();
    const local = details.locator("blockquote").filter({ hasText: "本机改动" });
    const server = details.locator("blockquote").filter({ hasText: "服务器当前" });
    await expect(local.getByText("状态：已取消", { exact: true })).toBeVisible();
    await expect(server.getByText("状态：已完成", { exact: true })).toBeVisible();
    await expect(server.getByText("时长：25 分钟", { exact: true })).toBeVisible();
    await expect(details).not.toContainText(/\bsession\b|一条本机修改/);
  }
});

for (const keepLocal of [false, true]) {
  test("a late conflict decision never rewinds an already pulled newer version (" + (keepLocal ? "retry" : "adopt") + ")", async ({ page }) => {
    const base = process.env.COUNCIL_BROWSER_ORIGIN ?? "http://127.0.0.1:8900";
    const id = "00000000-0000-4000-a000-0000000000a1";
    const latest = { type: "idea", id, version: 3, deleted: false, updatedAt: "2026-12-02T12:00:00Z",
      data: { body: "最新正文", status: "done", day: "2026-12-02" } };
    const sent: Command[] = [];
    await page.route("**/v1/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/v1/changes") {
        await route.fulfill({ json: { changes: [], nextCursor: "3", hasMore: false } });
      } else if (url.pathname === "/v1/commands") {
        const op = route.request().postDataJSON();
        sent.push(op);
        await route.fulfill({ json: { outcome: "accepted", revision: "4", entity: {
          ...latest, version: 4, data: { ...latest.data, ...op.data },
        } } });
      } else await route.fulfill({ status: 404, json: {} });
    });
    await page.goto(base + "/settings");
    await expect(page.locator(".global-sync")).toContainText("已同步");
    await page.evaluate(async (row) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open("council-next-v2");
        req.onsuccess = () => resolve(req.result);
      });
      const tx = db.transaction(["confirmed", "pending", "meta"], "readwrite");
      tx.objectStore("confirmed").put(row);
      tx.objectStore("pending").put({
        operationId: "old", entityType: row.type, entityId: row.id,
        sequence: 1, state: "conflict", action: "patch", baseVersion: 1, occurredAt: row.updatedAt,
        data: { body: "本机正文" }, server: { ...row, version: 2, data: { ...row.data, status: "pending" } },
      });
      tx.objectStore("meta").put("1", "sequence");
      await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
      db.close();
    }, latest);
    await page.reload();
    await page.getByRole("button", { name: keepLocal ? /重新提交本机版本/ : /采用服务器版本/ }).click();
    if (keepLocal) {
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0]).toMatchObject({ baseVersion: 3, action: "patch", data: { body: "本机正文" } });
      expect(sent[0].data).not.toHaveProperty("status");
    }
    await expect.poll(() => page.evaluate(async (key) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open("council-next-v2");
        req.onsuccess = () => resolve(req.result);
      });
      const request = db.transaction("confirmed").objectStore("confirmed").get(key);
      const record = await new Promise((resolve) => { request.onsuccess = () => resolve(request.result); });
      db.close();
      return record;
    }, id)).toMatchObject({ version: keepLocal ? 4 : 3, data: { status: "done", body: keepLocal ? "本机正文" : "最新正文" } });
  });
}

test("HTTP 413 keeps the rejected draft for review without blocking unrelated edits", async ({ page }) => {
  const base = process.env.COUNCIL_BROWSER_ORIGIN ?? "http://127.0.0.1:8900";
  const sent: string[] = [];
  await page.route("**/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/v1/changes") {
      await route.fulfill({ json: { changes: [], nextCursor: "0", hasMore: false } });
    } else if (path === "/v1/commands") {
      const op = route.request().postDataJSON();
      sent.push(op.data.body);
      if (op.data.body === "超限草稿") return route.fulfill({ status: 413, body: "Request too large" });
      await route.fulfill({ json: { outcome: "accepted", revision: "1", entity: {
        id: op.entityId, type: op.entityType, data: op.data, updatedAt: op.occurredAt, version: 1, deleted: false,
      } } });
    } else await route.fulfill({ status: 404, json: {} });
  });
  await page.goto(base + "/chronicle");
  const input = page.getByPlaceholder(/今天发生了什么/);
  for (const text of ["超限草稿", "后续记录"]) {
    await input.fill(text);
    await input.press("Enter");
    await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
  }
  await expect.poll(() => sent).toEqual(["超限草稿", "后续记录"]);
  await page.goto(base + "/settings");
  await expect(page.getByText(/这条内容过大/).first()).toBeVisible();
  expect(sent).toHaveLength(2);
});
