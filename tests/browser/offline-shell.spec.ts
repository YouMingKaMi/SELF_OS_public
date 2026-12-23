import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { browserLaunchOptions } from "./options.ts";

test.use({ launchOptions: browserLaunchOptions, serviceWorkers: "allow" });

test("an installed shell handles a gateway outage but never masks authentication or API errors", async ({ page }) => {
  const worker = readFileSync(new URL("../../apps/web/public/sw.js", import.meta.url), "utf8");
  const server = createServer((req, res) => {
    if (req.url === "/sw.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end('const PRECACHE=["/", "/app.js"], ENTRY="/app.js";\n' + worker);
    } else if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end('navigator.serviceWorker.register("/sw.js")');
    } else if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end('<html><body>offline shell<script src="/app.js"></script></body></html>');
    } else {
      res.writeHead(req.url === "/forbidden" ? 403 : 503, { "Content-Type": "text/plain" });
      res.end("upstream");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener");
    const origin = "http://127.0.0.1:" + address.port;
    await page.goto(origin);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    expect((await page.goto(origin + "/notes"))?.status()).toBe(200);
    await expect(page.getByText("offline shell", { exact: true })).toBeVisible();
    for (const path of ["/v1/changes", "/ai/gemini", "/.well-known/oauth", "/forbidden"]) {
      expect((await page.goto(origin + path))?.status()).toBe(path === "/forbidden" ? 403 : 503);
      await expect(page.locator("body")).toHaveText("upstream");
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
