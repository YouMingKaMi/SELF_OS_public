import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { entityTypes, type AnyEntity, type Changes } from "../../packages/contracts/entities.ts";

import type { SyncScope } from "../../packages/contracts/snapshot.ts";

type Auth = {
  endpoint: string;
  deviceId: string;
  deviceName: string;
  credential: string;
};
type Cache = {
  cursor: string;
  scope?: SyncScope;
  syncedAt: string;
  entities: AnyEntity[];
};
type FetchOptions = { fetch?: typeof globalThis.fetch };
type LoadOptions = FetchOptions & { home?: string; sync?: boolean };

class Unavailable extends Error {}

export function stateHome(home?: string): string {
  return resolve(home ?? (process.env.SELFOS_KB_HOME || join(homedir(), ".config", "selfos-kb")));
}

function optionalFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("无法读取本地知识库状态。");
  }
}

function parseJson(text: string, error: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(error);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const knownTypes = new Set<string>(entityTypes);
function isEntity(value: unknown): value is AnyEntity {
  return record(value) &&
    typeof value.id === "string" &&
    typeof value.type === "string" && knownTypes.has(value.type) &&
    typeof value.version === "number" &&
    typeof value.updatedAt === "string" &&
    typeof value.deleted === "boolean" &&
    record(value.data);
}

function isCursor(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{1,18}$/.test(value);
}

function syncScope(value: unknown): SyncScope | undefined {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (!record(value) || typeof value.datasetId !== "string" || !uuid.test(value.datasetId) ||
      typeof value.generation !== "string" || !uuid.test(value.generation)) return undefined;
  return { datasetId: value.datasetId, generation: value.generation };
}

function readCache(raw: string | undefined): Cache | undefined {
  if (raw === undefined) return undefined;
  const error = "本地知识库缓存格式无效。";
  const cache = parseJson(raw, error);
  if (!record(cache) || !isCursor(cache.cursor) || typeof cache.syncedAt !== "string" ||
    !Array.isArray(cache.entities) || !cache.entities.every(isEntity)) {
    throw new Error(error);
  }
  const scope = syncScope(cache.scope);
  if (cache.scope !== undefined && !scope) throw new Error(error);
  return { cursor: cache.cursor, ...(scope && { scope }), syncedAt: cache.syncedAt, entities: cache.entities };
}

function endpointUrl(endpoint: string): string {
  const error = "请输入有效的 HTTP 或 HTTPS 服务地址。";
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(error);
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
    url.search || url.hash) {
    throw new Error(error);
  }
  return url.href.replace(/\/+$/, "");
}

function readAuth(raw: string | undefined): Auth {
  if (raw === undefined) throw new Error("尚未配对，请先运行 pair。");
  const error = "本地配对状态无效，请重新配对。";
  const auth = parseJson(raw, error);
  if (!record(auth) || typeof auth.endpoint !== "string" ||
    typeof auth.deviceId !== "string" || !auth.deviceId ||
    typeof auth.deviceName !== "string" || typeof auth.credential !== "string" ||
    !auth.credential) {
    throw new Error(error);
  }
  return {
    endpoint: endpointUrl(auth.endpoint),
    deviceId: auth.deviceId,
    deviceName: auth.deviceName,
    credential: auth.credential,
  };
}

function atomicWrite(home: string, name: string, value: Auth | Cache, beforeRename: () => void) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmpDir = mkdtempSync(join(home, ".write-"));
  try {
    const tmp = join(tmpDir, name);
    writeFileSync(tmp, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
    commit(home, () => {
      beforeRename();
      renameSync(tmp, join(home, name));
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Guard the check and rename against other local CLI processes. Network reads happen outside the lock.
function commit(home: string, write: () => void) {
  const lock = join(home, ".state-lock");
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("本地知识库正在更新，请重试。");
    }
    throw error;
  }
  try {
    write();
  } finally {
    rmdirSync(lock);
  }
}

async function request(url: string, init: RequestInit, options: FetchOptions): Promise<Response> {
  try {
    return await (options.fetch ?? globalThis.fetch)(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Unavailable("暂时无法连接 SELF OS。");
  }
}

async function responseJson(response: Response, error: string): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new Unavailable("读取 SELF OS 响应时连接中断。");
  }
  return parseJson(text, error);
}

export async function pairDevice(
  endpoint: string,
  code: string,
  home?: string,
  options: FetchOptions = {},
): Promise<{ deviceId: string; deviceName: string }> {
  const base = endpointUrl(endpoint);
  const dir = stateHome(home);
  const response = await request(base + "/v1/pair", {
    method: "POST",
    headers: { "content-type": "application/json", "x-council-request": "1" },
    body: JSON.stringify({ code }),
  }, options);
  if (response.status === 400) throw new Error("配对码无效或已过期。");
  if (!response.ok) throw new Error(`配对失败（HTTP ${response.status}）。`);
  const error = "SELF OS 返回的设备资料无效。";
  const paired = await responseJson(response, error);
  if (!record(paired)) throw new Error(error);
  const { device, credential } = paired;
  if (typeof credential !== "string" || !credential.trim()) {
    throw new Error("配对响应缺少凭证，请使用 CLI 设备配对码。");
  }
  if (!record(device) || typeof device.id !== "string" || !device.id) {
    throw new Error(error);
  }

  const auth = {
    endpoint: base,
    deviceId: device.id,
    deviceName: typeof device.name === "string" && device.name ? device.name : "CLI 设备",
    credential,
  };
  atomicWrite(dir, "auth.json", auth, () => {
    // Cursors and cached data belong to the previous pairing.
    rmSync(join(dir, "cache.json"), { force: true });
  });
  return { deviceId: auth.deviceId, deviceName: auth.deviceName };
}

async function changesPage(response: Response, cursor: string): Promise<Changes> {
  const error = "SELF OS 返回的变化页格式无效。";
  const page = await responseJson(response, error);
  if (!record(page) || !isCursor(page.nextCursor) || typeof page.hasMore !== "boolean" ||
    !Array.isArray(page.changes)) {
    throw new Error(error);
  }
  let previous = BigInt(cursor);
  const changes = page.changes.map((change: unknown) => {
    if (!record(change) || !isCursor(change.revision) || !isEntity(change.entity) ||
      BigInt(change.revision) <= previous) {
      throw new Error(error);
    }
    previous = BigInt(change.revision);
    return { revision: change.revision, entity: change.entity };
  });
  if (BigInt(page.nextCursor) !== previous || (page.hasMore && changes.length === 0)) {
    throw new Error("SELF OS 返回的同步游标无效。");
  }
  return { changes, nextCursor: page.nextCursor, hasMore: page.hasMore };
}

function checkSyncResponse(response: Response) {
  if (response.status === 401 || response.status === 403)
    throw new Error("配对凭证不可用，请重新配对。");
  if (response.status >= 500)
    throw new Unavailable(`SELF OS 暂不可用（HTTP ${response.status}）。`);
  if (!response.ok) throw new Error(`同步失败（HTTP ${response.status}）。`);
}

export async function syncCache(home?: string, options: FetchOptions = {}): Promise<Cache> {
  const dir = stateHome(home);
  const authPath = join(dir, "auth.json");
  const cachePath = join(dir, "cache.json");
  const rawAuth = optionalFile(authPath);
  const auth = readAuth(rawAuth);
  const rawCache = optionalFile(cachePath);
  const cached = readCache(rawCache);
  let cursor = cached?.cursor ?? "0";
  const entities = new Map(cached?.entities.filter((entity) => !entity.deleted)
    .map((entity) => [entity.id, entity]));
  const init = {
    method: "GET",
    headers: { authorization: `Bearer ${auth.credential}`, "x-device-id": auth.deviceId },
  };
  const readState = async () => {
    const response = await request(auth.endpoint + "/v1/sync-state", init, options);
    if (response.status === 404) return undefined; // Older v1 servers.
    checkSyncResponse(response);
    const error = "SELF OS 返回的同步状态无效。";
    const state = await responseJson(response, error);
    const scope = syncScope(state);
    if (!scope || !record(state) || !isCursor(state.watermark)) throw new Error(error);
    return { scope, watermark: state.watermark };
  };
  const resetView = () => {
    cursor = "0";
    entities.clear();
  };
  let state = await readState();
  if (state && (cached?.scope?.datasetId !== state.scope.datasetId ||
      cached.scope.generation !== state.scope.generation || BigInt(cursor) > BigInt(state.watermark)))
    resetView();

  let reset = false;
  for (;;) {
    const params = new URLSearchParams({ cursor, limit: "500", ...state?.scope });
    const response = await request(auth.endpoint + "/v1/changes?" + params, init, options);
    const failure = response.status === 409 ? await response.json().catch(() => null) : null;
    if (response.status === 410 || (failure && [
      "GENERATION_MISMATCH", "DATASET_MISMATCH", "CURSOR_AHEAD", "SYNC_UPGRADE_REQUIRED",
    ].includes(failure.error))) {
      if (reset) throw new Error("同步游标重置失败。");
      resetView();
      reset = true;
      if (response.status === 409) state = await readState();
      continue;
    }
    checkSyncResponse(response);
    const page = await changesPage(response, cursor);
    for (const { entity } of page.changes) {
      if (entity.deleted) entities.delete(entity.id);
      else entities.set(entity.id, entity);
    }
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }

  const result = { cursor, ...(state && { scope: state.scope }), syncedAt: new Date().toISOString(), entities: [...entities.values()] };
  atomicWrite(dir, "cache.json", result, () => {
    if (optionalFile(authPath) !== rawAuth || optionalFile(cachePath) !== rawCache) {
      throw new Error("本地知识库已由另一进程更新，请重试。");
    }
  });
  return result;
}

export async function loadEntities(options: LoadOptions = {}): Promise<Cache & { warning?: string }> {
  const home = stateHome(options.home);
  if (options.sync !== false) {
    try {
      return await syncCache(home, options);
    } catch (error) {
      if (!(error instanceof Unavailable)) throw error;
      const cached = readCache(optionalFile(join(home, "cache.json")));
      if (!cached) throw error;
      return { ...cached, warning: "同步暂不可用，正在读取本地缓存。" };
    }
  }
  const cached = readCache(optionalFile(join(home, "cache.json")));
  if (!cached) throw new Error("尚无本地缓存，请先配对并运行 sync。");
  return cached;
}
