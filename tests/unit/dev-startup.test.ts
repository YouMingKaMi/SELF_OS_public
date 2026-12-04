import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
const script = fileURLToPath(new URL("../../scripts/dev.mjs", import.meta.url));
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

async function reservePort(t: TestContext) {
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", resolve);
    });
  } catch (error) {
    if (!["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    t.skip("当前执行环境禁止绑定回环 TCP 端口");
    return;
  }
  t.after(() => server.listening ? close(server) : undefined);
  return { server, port: (server.address() as AddressInfo).port };
}

function runDev(api: number, web: number, db: number) {
  return promisify(execFile)(process.execPath, [script], {
    cwd: tmpdir(),
    timeout: 10000,
    env: {
      ...process.env,
      COUNCIL_API_PORT: String(api),
      COUNCIL_WEB_PORT: String(web),
      DATABASE_URL: `postgres://fixture@127.0.0.1:${db}/council_next`,
    },
  });
}

test("reports the occupied dev port and matching override", async (t) => {
  const occupied = await reservePort(t), available = await reservePort(t);
  if (!occupied || !available) return;
  await close(available.server);
  for (const [api, web, variable] of [
    [occupied.port, available.port, "COUNCIL_API_PORT"],
    [available.port, occupied.port, "COUNCIL_WEB_PORT"],
  ] as const) {
    await assert.rejects(runDev(api, web, available.port), {
      code: 1, stderr: new RegExp(`${occupied.port}.*已被占用.*${variable}=`),
    });
  }
});

test("reports the unreachable database before starting dev children", async (t) => {
  const api = await reservePort(t), web = await reservePort(t), db = await reservePort(t);
  if (!api || !web || !db) return;
  await Promise.all([api, web, db].map(({ server }) => close(server)));
  await assert.rejects(runDev(api.port, web.port, db.port), {
    code: 1, stderr: new RegExp(`无法连接 PostgreSQL.*127\\.0\\.0\\.1:${db.port}.*DATABASE_URL`),
  });
});
