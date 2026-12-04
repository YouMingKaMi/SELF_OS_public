import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createConnection, createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

const host = "127.0.0.1";
const apiPort = Number(process.env.COUNCIL_API_PORT ?? 8899);
const webPort = Number(process.env.COUNCIL_WEB_PORT ?? 8900);

async function checkPort(port, variable, alternate) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`${variable} 必须是 1–65535 的端口号。`);
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject).listen(port, host, resolve);
  }).catch((error) => {
    const reason = error.code === "EADDRINUSE" ? "已被占用" : `无法绑定（${error.code}）`;
    throw new Error(`端口 ${host}:${port} ${reason}，可用 ${variable}=${alternate} npm run dev 更换。`);
  });
  await new Promise((resolve) => server.close(resolve));
}

async function preflight() {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error(`开发环境需要 Node.js 24 或更新版本，当前为 ${process.version}。`);
  if (apiPort === webPort)
    throw new Error("API 和 Web 需要不同的端口，请用 COUNCIL_API_PORT=8898 或 COUNCIL_WEB_PORT=8901 更换。");
  await checkPort(apiPort, "COUNCIL_API_PORT", 8898);
  await checkPort(webPort, "COUNCIL_WEB_PORT", 8901);

  const databaseUrl = process.env.DATABASE_URL;
  let dbHost, dbPort;
  try {
    // A socket URL can have credentials but leave the hostname empty.
    const url = new URL(databaseUrl?.replace(/^(postgres(?:ql)?:\/\/)[^/]*@\//, "$1/") ?? "postgres://127.0.0.1:55439");
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error();
    dbHost = url.searchParams.get("host") || decodeURIComponent(url.hostname) || process.env.PGHOST || "localhost";
    dbPort = Number(url.searchParams.get("port") || url.port || process.env.PGPORT || 5432);
    if (!Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535) throw new Error();
  } catch {
    throw new Error("DATABASE_URL 无效，请检查 PostgreSQL 连接地址。");
  }
  const target = dbHost.startsWith("/")
    ? { path: `${dbHost}/.s.PGSQL.${dbPort}` }
    : { host: dbHost.replace(/^\[(.+)\]$/, "$1"), port: dbPort };
  const deadline = Date.now() + 5000;
  do {
    if (await new Promise((resolve) => {
      const socket = createConnection(target);
      const finish = (connected) => {
        socket.destroy();
        resolve(connected);
      };
      socket.once("connect", () => finish(true)).once("error", () => finish(false));
      socket.setTimeout(500, () => finish(false));
    })) return;
    await delay(500);
  } while (Date.now() < deadline);

  const failure = `无法连接 PostgreSQL（${target.path ?? `${dbHost}:${dbPort}`}）。`;
  if (databaseUrl !== undefined)
    throw new Error(`${failure}请启动 PostgreSQL 并检查 DATABASE_URL。`);
  const docker = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 2000 });
  const dockerHint = docker.status === 0 ? "可运行" : "请先启动 Docker，再运行";
  throw new Error(`${failure}${dockerHint} docker compose -f infra/compose.yaml up -d --wait\n`
    + "如已直接安装 PostgreSQL，请启动它并设置连接地址，例如 DATABASE_URL=postgres://user:pass@127.0.0.1:5432/council_next npm run dev");
}

await preflight().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

const vite = "node_modules/vite/bin/vite.js";
const config = ["--config", "apps/web/vite.config.ts"];
const build = spawnSync(process.execPath, [vite, "build", ...config], { stdio: "inherit" });
if (build.error) console.error(build.error.message);
if (build.status !== 0) process.exit(build.status ?? 1);

const env = {
  ...process.env,
  // A fixed token may be passed in (e.g. to seed the demo); otherwise a fresh one per run.
  COUNCIL_DEV_TOKEN: process.env.COUNCIL_DEV_TOKEN ?? randomBytes(32).toString("hex"),
};
const children = [];
let stopping = false;
function stop(signal, code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill(signal);
}
for (const args of [
  ["services/api/server.ts"],
  [vite, "preview", ...config, "--host", host, "--port", String(webPort), "--strictPort"],
]) {
  const child = spawn(process.execPath, args, { env, stdio: "inherit" });
  children.push(child);
  child.once("exit", (code) => stop("SIGTERM", code || 1));
  child.once("error", (error) => {
    console.error(error.message);
    stop("SIGTERM", 1);
  });
}
console.log(`Web: http://${host}:${webPort}`);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => stop(signal, 0));
