import { constants } from "node:fs";
import { link, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { fileURLToPath } from "node:url";
import { treasurySyncDefaults, treasurySyncPath, type TreasurySyncRequest,
  type TreasurySyncResponse } from "../../packages/contracts/treasury-sync.ts";
import { fetchBinanceBalances } from "./binance.ts";
import { endpointOrigin, environmentProxy, httpJson, HttpStatusError } from "./http.ts";
import { fetchOkxBalances, fetchOkxSyncData } from "./okx.ts";

type SelfOsDevice = { endpoint: string; deviceId: string; deviceName: string; credential: string };
type Account = {
  id: string; provider: "okx" | "binance"; enabled: boolean;
  walletId?: string; walletName: string; apiKey: string; secretKey: string; passphrase?: string;
  reason?: string;
  trackCostSymbols?: string[];
  baseUrl?: string; proxy?: string; zeroMissing?: boolean; minDeltaCny?: string; minValueUsd?: string; includeTradingEquity?: boolean;
};
type Config = {
  selfos?: SelfOsDevice; proxy?: string; minDeltaCny?: string; minValueUsd?: string; reason?: string; accounts: Account[];
};

const template: Config = {
  minDeltaCny: treasurySyncDefaults.minDeltaCny,
  minValueUsd: "1",
  accounts: [
    { id: "okx", provider: "okx", enabled: false, walletName: "欧易", apiKey: "", secretKey: "", passphrase: "" },
    { id: "binance", provider: "binance", enabled: false, walletName: "币安", apiKey: "", secretKey: "" },
  ],
};
const usage = [
  "SELF OS 国库同步",
  "  pair --endpoint <URL> --code <配对码>",
  "  init-config",
  "  test [--account <ID>] [--proxy <URL>]",
  "  sync [--account <ID>] [--dry-run] [--proxy <URL>]",
  "  help",
  "各命令均可使用 --home <目录>。默认目录为 ~/.config/selfos-treasury。",
].join("\n");

class CliError extends Error {}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new CliError("JSON 对象格式无效");
  return value as Record<string, unknown>;
}

const decimal = /^[0-9]{1,18}(\.[0-9]{1,12})?$/;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const isOptional = (value: unknown, type: "boolean" | "string") =>
  value === undefined || typeof value === type;
const validDecimal = (value: unknown) =>
  value === undefined || (typeof value === "string" && decimal.test(value));
const validReason = (value: unknown) =>
  value === undefined || (typeof value === "string" && Array.from(value).length <= 200);

function parseConfig(value: unknown): Config {
  const config = jsonRecord(value);
  if (!Array.isArray(config.accounts) || !isOptional(config.proxy, "string") || !validDecimal(config.minDeltaCny))
    throw new CliError("config.json 的 accounts、proxy 或 minDeltaCny 格式无效");

  if (!validDecimal(config.minValueUsd)) throw new CliError("config.json 的 minValueUsd 格式无效");
  if (!validReason(config.reason)) throw new CliError("config.json 的 reason 格式无效");

  const seen = new Set<string>();
  for (const raw of config.accounts) {
    const account = jsonRecord(raw);
    if (typeof account.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(account.id) || seen.has(account.id) ||
        (account.provider !== "okx" && account.provider !== "binance") ||
        typeof account.enabled !== "boolean" || typeof account.walletName !== "string" ||
        !account.walletName.trim() || account.walletName.length > 120 ||
        typeof account.apiKey !== "string" || typeof account.secretKey !== "string" ||
        (account.walletId !== undefined && (typeof account.walletId !== "string" || !uuid.test(account.walletId))) ||
        !isOptional(account.passphrase, "string") || !isOptional(account.baseUrl, "string") ||
        !isOptional(account.proxy, "string") || !isOptional(account.zeroMissing, "boolean") ||
        !isOptional(account.includeTradingEquity, "boolean") || !validDecimal(account.minDeltaCny))
      throw new CliError("config.json 包含无效账户或重复账户 ID");
    if (!validDecimal(account.minValueUsd)) throw new CliError("config.json 的账户 minValueUsd 格式无效");
    if (!validReason(account.reason)) throw new CliError("config.json 的账户 reason 格式无效");
    if (account.trackCostSymbols !== undefined &&
        (account.provider !== "okx" || !Array.isArray(account.trackCostSymbols) ||
          account.trackCostSymbols.length > 200 || !account.trackCostSymbols.every((symbol) =>
            typeof symbol === "string" && /^[A-Za-z0-9]{1,32}$/.test(symbol.trim())) ||
          (account.trackCostSymbols.length > 0 && account.id.length > 32)))
      throw new CliError("config.json 的 OKX trackCostSymbols 或账户 ID 格式无效");
    seen.add(account.id);
  }
  if (config.selfos !== undefined) {
    const device = jsonRecord(config.selfos);
    if (typeof device.endpoint !== "string" || typeof device.deviceId !== "string" || !uuid.test(device.deviceId) ||
        typeof device.deviceName !== "string" || typeof device.credential !== "string" || !device.credential)
      throw new CliError("config.json 的设备凭证格式无效，请重新配对");
  }
  return config as Config;
}

async function readConfig(dir: string): Promise<Config | null> {
  try {
    const file = await open(join(dir, "config.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o777) !== 0o600)
        throw new CliError("config.json 必须是权限为 0600 的普通文件");
      return parseConfig(JSON.parse(await file.readFile("utf8")));
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof CliError) throw error;
    throw new CliError("无法读取 config.json，请检查文件权限和 JSON 格式");
  }
}

/** Only a complete, private file is ever published. A concurrent init cannot replace it. */
async function writeConfig(dir: string, value: Config, replace: boolean) {
  let stage: string | undefined;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    stage = await mkdtemp(join(dir, ".config-"));
    const pending = join(stage, "config.json");
    await writeFile(pending, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    const target = join(dir, "config.json");
    if (replace) await rename(pending, target);
    else await link(pending, target);
    return true;
  } catch (error) {
    if (!replace && (error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw new CliError("无法写入 config.json，请检查配置目录权限");
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

async function selfOsPost(endpoint: string, path: string, data: object, request: typeof httpJson, device?: SelfOsDevice) {
  try {
    return await request(new URL(path, endpointOrigin(endpoint)), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-council-request": "1",
        ...(device ? { "x-device-id": device.deviceId, authorization: "Bearer " + device.credential } : {}),
      },
      body: JSON.stringify(data),
      timeoutMs: 30_000,
    });
  } catch (error) {
    if (error instanceof HttpStatusError) {
      const guidance = error.status === 401 ? "，请重新配对"
        : error.status === 409 ? "，请核对钱包绑定和同步时间后重新读取余额"
          : path === "/v1/pair" && error.status === 400 ? "，请检查配对码是否有效" : "";
      throw new CliError("SELF OS 返回 HTTP " + error.status + guidance);
    }
    if (error instanceof Error) throw new CliError(error.message);
    throw new CliError("SELF OS 请求失败");
  }
}

function redactedOutput(config: Config, commandProxy: string | undefined, output: (line: string) => void) {
  const secrets = [config.selfos?.credential];
  for (const account of config.accounts) secrets.push(account.apiKey, account.secretKey, account.passphrase);
  for (const proxy of [commandProxy, config.proxy, environmentProxy(), ...config.accounts.map((a) => a.proxy)]) {
    if (!proxy) continue;
    secrets.push(proxy);
    try {
      const url = new URL(proxy);
      secrets.push(decodeURIComponent(url.username), decodeURIComponent(url.password));
    } catch { /* the complete value is already redacted */ }
  }
  const values = [...new Set(secrets.flatMap((secret) => secret ? [secret] : []))]
    .sort((a, b) => b.length - a.length);
  return (line: string) => {
    for (const secret of values) line = line.replaceAll(secret, "[已隐藏]");
    output(stripVTControlCharacters(line).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ""));
  };
}

function printableDiff(raw: unknown, dryRun: boolean) {
  const result = jsonRecord(raw);
  if (result.dryRun !== dryRun || !Array.isArray(result.applied) ||
      !Array.isArray(result.skipped) || !Array.isArray(result.createdAssets))
    throw new CliError("SELF OS 返回了无法识别的同步结果");
  const wallet = jsonRecord(result.wallet);
  if (typeof wallet.name !== "string" || typeof wallet.id !== "string" ||
      !uuid.test(wallet.id) || typeof wallet.created !== "boolean")
    throw new CliError("SELF OS 返回了无法识别的钱包信息");
  const { applied, skipped, createdAssets } = result as TreasurySyncResponse;
  const reason = { UNCHANGED: "无变动", BELOW_MIN_DELTA: "低于最小变动", DUST_NEW_ASSET: "尘埃资产" };
  const cell = (value: unknown) =>
    typeof value === "string" ? value.replace(/\s+/g, " ") : "—";
  const rows = applied.map((row) => [
    cell(row.symbol), cell(row.previous), cell(row.after), row.zeroed === true ? "归零" : "更新",
  ]);
  for (const row of skipped) rows.push([
    cell(row.symbol), cell(row.previous), cell(row.requested), reason[row.reason] ?? "跳过",
  ]);
  return {
    applied: applied.length, skipped: skipped.length, created: createdAssets.length, rows,
    wallet: { name: cell(wallet.name), id: wallet.id, created: wallet.created },
  };
}

function parseCommand(args: string[]) {
  try {
    return parseArgs({
      args, allowPositionals: true,
      options: {
        home: { type: "string" }, endpoint: { type: "string" }, code: { type: "string" },
        account: { type: "string" }, proxy: { type: "string" }, "dry-run": { type: "boolean" },
      },
    });
  } catch {
    throw new CliError("命令参数无效，请运行 help 查看用法");
  }
}

export async function runTreasuryCli(
  args: string[], output = console.log, errors = console.error, request = httpJson,
) {
  try {
    const { values, positionals: [command = "help", ...extra] } = parseCommand(args);
    const allowed = new Map([
      ["help", []], ["init-config", []], ["pair", ["endpoint", "code"]],
      ["test", ["account", "proxy"]], ["sync", ["account", "proxy", "dry-run"]],
    ]);
    const options = allowed.get(command);
    if (!options || extra.length || Object.keys(values).some((key) => key !== "home" && !options.includes(key)))
      throw new CliError("命令参数无效，请运行 help 查看用法");
    if (command === "help") {
      output(usage);
      return 0;
    }

    if (values.home !== undefined && !values.home.trim()) throw new CliError("--home 需要非空目录");
    const dir = resolve(values.home ?? (process.env.SELFOS_TREASURY_HOME || join(homedir(), ".config", "selfos-treasury")));
    if (command === "init-config") {
      const created = await writeConfig(dir, template, false);
      output(created ? "已创建 config.json（0600）。填入只读密钥并启用账户后运行 test。"
        : JSON.stringify(template, null, 2));
      return 0;
    }
    const config = await readConfig(dir);
    if (command === "pair") {
      if (!values.endpoint || !values.code) throw new CliError("pair 需要 --endpoint 和 --code");
      const endpoint = endpointOrigin(values.endpoint);
      const paired = jsonRecord(await selfOsPost(endpoint, "/v1/pair", { code: values.code }, request));
      const device = jsonRecord(paired.device);
      if (device.kind !== "cli" || typeof device.id !== "string" || !uuid.test(device.id) ||
          typeof device.name !== "string" || typeof paired.credential !== "string" || !paired.credential)
        throw new CliError("请使用 kind 为 cli 的设备配对码");
      await writeConfig(dir, {
        ...(await readConfig(dir) ?? template),
        selfos: { endpoint, deviceId: device.id, deviceName: device.name, credential: paired.credential },
      }, true);
      output("SELF OS CLI 已配对，设备凭证已保存到本机 config.json。");
      return 0;
    }

    if (!config?.selfos) throw new CliError("请先运行 pair 完成 SELF OS CLI 配对");
    const device = config.selfos;
    const accounts = values.account === undefined
      ? config.accounts.filter((account) => account.enabled)
      : config.accounts.filter((account) => account.id === values.account);
    if (!accounts.length) throw new CliError("没有匹配的账户，请检查 --account 或启用配置中的账户");
    const dryRun = command === "test" || values["dry-run"] === true;
    const print = redactedOutput(config, values.proxy, output);
    const printError = redactedOutput(config, values.proxy, errors);
    let failed = false;
    for (const account of accounts) {
      try {
        if (!account.apiKey || !account.secretKey || (account.provider === "okx" && !account.passphrase))
          throw new CliError("请填写账户的只读 API 凭证");
        const startedAt = new Date().toISOString();
        const exchange = {
          apiKey: account.apiKey, secretKey: account.secretKey, baseUrl: account.baseUrl,
          proxy: values.proxy ?? account.proxy ?? config.proxy,
          minValueUsd: account.minValueUsd ?? config.minValueUsd,
        };
        let missingSource: string | undefined;
        const binding = { walletId: account.walletId, walletName: account.walletName, category: "crypto" as const };
        const costSymbols = [...new Set((account.trackCostSymbols ?? []).map((symbol) => symbol.trim().toUpperCase()))];
        const okx = {
          ...exchange, passphrase: account.passphrase!, includeTradingEquity: account.includeTradingEquity,
          onStakingUnavailable: () => { missingSource = "OKX 链上赚币"; },
        };
        let costData: Awaited<ReturnType<typeof fetchOkxSyncData>> | undefined;
        if (costSymbols.length) {
          const baseline = jsonRecord(await selfOsPost(device.endpoint, treasurySyncPath, {
            ...binding, holdings: [], dryRun: true, zeroMissing: false, costTrackedSymbols: costSymbols,
          }, request, device));
          const reconciliation = baseline.costReconciliation;
          if (!Array.isArray(reconciliation)) throw new CliError("SELF OS 尚未提供国库成本同步");
          const sinceMs = Math.min(...costSymbols.map((symbol) => {
            const row = reconciliation.find((item: unknown) => jsonRecord(item).symbol === symbol);
            if (!row) throw new CliError("SELF OS 返回的国库成本基线不完整");
            const at = jsonRecord(row).costBasisAt;
            if (at === undefined) return 0;
            const time = typeof at === "string" ? Date.parse(at) : NaN;
            if (!Number.isFinite(time)) throw new CliError("SELF OS 返回的国库成本基线无效");
            return time;
          }));
          costData = await fetchOkxSyncData({ ...okx, accountId: account.id, costSymbols, sinceMs }, request);
        }
        const holdings = costData?.holdings ?? (account.provider === "binance"
          ? await fetchBinanceBalances({
            ...exchange, onFundingUnavailable: () => { missingSource = "Binance 资金钱包"; },
          }, request)
          : await fetchOkxBalances(okx, request));
        if (missingSource) {
          const partial = missingSource + "未提供余额，快照可能少计同币种持仓";
          if (!dryRun && account.zeroMissing !== false)
            throw new CliError(partial + "。可先运行 test 检查，确认仅同步可读取来源时设置 zeroMissing: false。");
          printError(account.id + " · " + partial + "。本次保留缺失资产。");
        }
        const payload: TreasurySyncRequest = {
          ...binding, at: costData?.at ?? startedAt,
          ...(costData ? {
            costTrackedSymbols: costSymbols, costEvents: costData.costEvents, earnYields: costData.earnYields,
            costUnverifiedSymbols: [...new Set([...costData.inFlight, ...costData.unpricedFees])],
          } : {}),
          reason: account.reason ?? config.reason ?? "",
          minDeltaCny: account.minDeltaCny ?? config.minDeltaCny ?? treasurySyncDefaults.minDeltaCny,
          zeroMissing: !missingSource && (account.zeroMissing ?? treasurySyncDefaults.zeroMissing),
          holdings, dryRun,
        };
        const raw = jsonRecord(await selfOsPost(device.endpoint, treasurySyncPath, payload, request, device));
        const result = printableDiff(raw, dryRun);
        print(account.id + " · " + (dryRun ? "预览" : "同步完成") + " · 更新 " + result.applied +
          " · 跳过 " + result.skipped + " · 新建标的 " + result.created);
        if (Array.isArray(raw.costReconciliation)) {
          for (const row of raw.costReconciliation as NonNullable<TreasurySyncResponse["costReconciliation"]>) {
            const status = { none: "无成本记录", reconciled: "已核对", unreconciled: "待核对" };
            print(account.id + " · " + row.symbol + " · " + status[row.status] +
              " · 成本数量 " + row.coveredQuantity + " / 实际数量 " + row.actualQuantity +
              " · 差额 " + row.unreconciledDelta + (row.averageCost === null ? "" : " · 均价 " + row.averageCost));
          }
        }
        if (dryRun) {
          print("钱包 " + result.wallet.name + (result.wallet.created
            ? "（待创建）" : " · " + result.wallet.id));
          if (result.rows.length) {
            print("标的\t当前数量\t快照数量\t结果");
            for (const row of result.rows) print(row.join("\t"));
          }
        }
      } catch (error) {
        failed = true;
        const detail = error instanceof Error ? error.message : "未知错误";
        printError(account.id + " · 同步失败 · " + detail);
      }
    }
    return failed ? 1 : 0;
  } catch (error) {
    errors(error instanceof CliError ? error.message : "操作失败，请检查 API 地址或配置文件");
    return 1;
  }
}

const invokedPath = process.argv[1];
const modulePath = fileURLToPath(import.meta.url);
if (invokedPath && (resolve(invokedPath) === modulePath || await realpath(invokedPath).catch(() => undefined) === modulePath))
  process.exitCode = await runTreasuryCli(process.argv.slice(2));
