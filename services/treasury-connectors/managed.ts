import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type {
  TreasuryCostEvent,
  TreasurySyncRequest,
  TreasurySyncResponse,
} from "../../packages/contracts/treasury-sync.ts";
import {
  formatDecimal,
  isStablecoinSymbol,
  parseDecimal,
} from "../../modules/treasury/index.ts";
import { okxClient, fetchOkxBalances, fetchOkxSyncData } from "./okx.ts";
import { binanceClient, fetchBinanceBalances } from "./binance.ts";
import { httpJson } from "./http.ts";
import {
  record,
  records,
  exchangeScale,
  parseExchangeDecimal,
} from "./balances.ts";

type Provider = "okx" | "binance";
export type Keys = {
  provider: Provider;
  apiKey: string;
  secretKey: string;
  passphrase: string;
  proxy?: string;
  baseUrl?: string;
};
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function numeric(v: unknown) {
  if (
    !(typeof v === "string" && /^\d+$/.test(v)) &&
    !(typeof v === "number" && Number.isSafeInteger(v) && v >= 0)
  )
    throw Error("账户或成交编号不完整，已停写");
  return String(v);
}
export async function verifyExchange(keys: Keys, request = httpJson) {
  const denied = Error("请使用仅允许读取的密钥，关闭交易、提币和转账权限");
  let uid: string, mode: string;
  if (keys.provider === "okx") {
    const rows = await okxClient(keys, request).query("/api/v5/account/config");
    if (rows.length !== 1 || rows[0].perm !== "read_only") throw denied;
    uid = numeric(rows[0].uid);
    mode =
      (uid === numeric(rows[0].mainUid) ? "主账户" : "子账户") +
      (rows[0].acctLv === "1"
        ? " · 现货"
        : " · 仅现金余额，未计合约权益与负债");
  } else {
    const { query } = binanceClient(keys, request);
    const flags = record(await query("/sapi/v1/account/apiRestrictions"));
    if (
      flags.enableReading !== true ||
      flags.enableWithdrawals !== false ||
      flags.enableSpotAndMarginTrading !== false ||
      Object.entries(flags).some(
        ([k, v]) =>
          /^(enable|permit)/.test(k) &&
          !["enableReading", "enableFixReadOnly"].includes(k) &&
          v !== false,
      )
    )
      throw denied;
    const account = record(
      await query("/api/v3/account", "GET", { omitZeroBalances: "true" }),
    );
    uid = numeric(account.uid);
    mode = "现货、资金与 Simple Earn";
  }
  return {
    suffix: uid.slice(-4),
    identity: digest("selfos:live:" + keys.provider + ":" + uid),
    label:
      keys.provider.toUpperCase() + " · 尾号 " + uid.slice(-4) + " · " + mode,
  };
}

type Fill = {
  symbol: string;
  quote: string;
  side: "buy" | "sell";
  price: unknown;
  size: unknown;
  fee: unknown;
  feeCcy: unknown;
  proceeds?: unknown;
  time: unknown;
  sourceId: string;
};
// Fee is signed from the holder's perspective. Keep exchange precision until both legs are netted.
export function spotEvent(fill: Fill): TreasuryCostEvent | null {
  const dec = (v: unknown) => {
    const n = parseExchangeDecimal(v);
    if (n === null) throw Error("成交数据缺失，已停写");
    return n;
  };
  const qty = dec(fill.size),
    price = dec(fill.price),
    fee = dec(fill.fee);
  const buy = fill.side === "buy";
  if (qty <= 0n || price <= 0n || (!buy && fill.side !== "sell"))
    throw Error("成交记录无效");
  if (
    !["USD", "USDT", "USDC"].includes(fill.quote) ||
    (fee !== 0n && fill.feeCcy !== fill.symbol && fill.feeCcy !== fill.quote)
  )
    return null;
  const delta = buy ? fee : -fee;
  const net = qty + (fill.feeCcy === fill.symbol ? delta : 0n);
  const total =
    (fill.proceeds === undefined
      ? qty * price
      : dec(fill.proceeds) * exchangeScale) -
    (fill.feeCcy === fill.quote ? delta * exchangeScale : 0n);
  const decimal = (n: bigint, scale: bigint) => {
    const result = formatDecimal((n * 1000000000000n) / scale, 12);
    if (n <= 0n || !parseDecimal(result)) throw Error("成交超过可记录精度");
    return result;
  };
  return {
    symbol: fill.symbol,
    side: fill.side,
    sourceId: fill.sourceId,
    at: new Date(Number(numeric(fill.time))).toISOString(),
    quantity: decimal(net, exchangeScale),
    amount: decimal(total, exchangeScale * exchangeScale),
  };
}
export type Settings = Keys & {
  walletName: string;
  walletId?: string;
  alias?: string;
  costs: string;
  earn: string;
  spot: string;
  interval?: number;
  spotThrough?: Record<string, number>;
  minValueUsd?: string;
};
const symbols = (text: string) => {
  const list = [
    ...new Set(
      text
        .toUpperCase()
        .split(/[,，\s]+/)
        .filter(Boolean),
    ),
  ].sort();
  if (list.length > 30 || list.some((s) => !/^[0-9A-Z]{1,24}$/.test(s)))
    throw Error("请用逗号分开币种代码，每组最多 30 个");
  return list;
};
export async function prepareConnection(
  input: Settings,
  post: (payload: TreasurySyncRequest) => Promise<TreasurySyncResponse>,
  request = httpJson,
) {
  const { provider, apiKey, secretKey, passphrase, walletId } = input;
  if (
    !["okx", "binance"].includes(provider) ||
    !apiKey ||
    !secretKey ||
    (provider === "okx" && !passphrase) ||
    !input.walletName.trim()
  )
    throw Error("请填完整连接信息");
  // Native setup never accepts exchange URLs from the web or from persisted input.
  const keys = { provider, apiKey, secretKey, passphrase, proxy: "" };
  const { identity, label, suffix } = await verifyExchange(keys, request);
  const id = input.alias?.trim() || identity.slice(0, 24);
  if (!/^[\w.-]{1,32}$/.test(id)) throw Error("来源代号格式无效");
  const binding = {
    connectorId: provider + ":" + id,
    identity,
    walletName: input.walletName.trim(),
    ...(walletId ? { walletId } : {}),
  };
  const costs = symbols(input.costs),
    earn = symbols(input.earn),
    spot = symbols(input.spot);
  if (provider === "binance" && (costs.length || earn.length))
    throw Error("币安请使用现货追踪");
  const tracked = [...new Set([...costs, ...spot])];
  if (
    earn.some((s) => !isStablecoinSymbol(s)) ||
    tracked.some(isStablecoinSymbol)
  )
    throw Error("稳定币请填在利息栏，其他币种填在成本或现货栏");
  const warnings = new Set<string>();
  const pending = new Set<string>();
  const base: Record<string, number> = {};
  const auditFrom: Record<string,string> = {};
  const audit = provider === "okx" ? costs.filter(s=>spot.includes(s)) : [];
  const coverage: Record<string, string> = {};
  // Only committed scans can extend coverage. A different wallet, asset or basis starts over.
  const scanStarted = Date.now();
  const covered = (s: string) => {
    const last = input.spotThrough?.[coverage[s]];
    return last && last <= scanStarted ? Math.max(base[s], last) : base[s];
  };
  if (tracked.length) {
    const prior = await post({
      ...binding,
      dryRun: true,
      zeroMissing: false,
      holdings: [],
      costTrackedSymbols: tracked,
      ...(audit.length ? {tracking:audit.map(s=>"spot:"+s)} : {}),
    });
    for (const row of prior.collectorBasis ?? prior.costReconciliation ?? []) {
      if (row.currency && row.currency !== "USD") {
        warnings.add(
          row.symbol +
            " 成本币种为 " +
            row.currency +
            "，不能混算美元成交。请从追踪列表移除该币以仅同步余额。",
        );
        pending.add(row.symbol);
      } else if (row.costBasisAt && row.assetId) {
        base[row.symbol] = Date.parse(row.costBasisAt);
        if (audit.includes(row.symbol) && row.earnFrom) auditFrom[row.symbol] = row.earnFrom;
        coverage[row.symbol] = digest(
          JSON.stringify([
            identity,
            prior.wallet.id,
            row.assetId,
            row.symbol,
            row.costBasisAt,
          ]),
        );
      }
    }
  }
  for (const s of tracked)
    if (!base[s] && !pending.has(s))
      warnings.add(s + " 未设置成本起点，本轮仅同步余额");
  const unsupported = () => {
    throw Error("有账户来源缺失，已停写");
  };
  const okx = { ...keys, onStakingUnavailable: unsupported };
  const recurring = costs.filter((s) => !pending.has(s));
  let dust: {symbol:string;quantity:string}[] = [];
  const data =
    provider === "okx" && (recurring.length || earn.length)
      ? await fetchOkxSyncData(
          {
            ...okx,
            accountId: id,
            costSymbols: recurring,
            earnSymbols: earn,
            costSinceBySymbol: base, auditFrom,
            minValueUsd: input.minValueUsd,
            onFiltered: (_, balances) => { dust = balances; },
          },
          request,
        )
      : undefined;
  for (const s of [...(data?.inFlight ?? []), ...(data?.unpricedFees ?? [])])
    pending.add(s);
  const events = [...(data?.costEvents ?? [])];
  const orders = new Set(events.map((e) => e.sourceId.split(":").at(-1)));
  const include = (fill: Fill) => {
    if (Number(numeric(fill.time)) < base[fill.symbol]) return;
    const event = spotEvent(fill);
    if (!event) pending.add(fill.symbol);
    else if (Date.parse(event.at) >= base[fill.symbol]) events.push(event);
  };
  if (spot.some((s) => base[s])) {
    if (provider === "okx") {
      const { query } = okxClient(keys, request);
      let after = "";
      const since = Math.max(
        Date.now() - 89 * 86400000,
        Math.min(
          ...spot
            .filter((s) => base[s])
            .map((s) => Math.max(base[s], covered(s) - 86400000)),
        ),
      );
      for (const s of spot) if (covered(s) < since) pending.add(s);
      for (let page = 0; ; page++) {
        if (page >= 50) throw Error("成交超出单轮上限，请核对起算点");
        if (page) await wait(220);
        const result = await query(
          "/api/v5/trade/fills-history?instType=SPOT&limit=100&begin=" +
            since +
            (after ? "&after=" + after : ""),
        );
        for (const r of result) {
          const [s, quote] = String(r.instId).split("-");
          if (!spot.includes(s) || !base[s] || orders.has(numeric(r.ordId)))
            continue;
          if (r.side !== "buy" && r.side !== "sell")
            throw Error("成交方向无效");
          include({
            symbol: s,
            quote,
            side: r.side,
            size: r.fillSz,
            price: r.fillPx,
            fee: r.fee,
            feeCcy: r.feeCcy,
            time: r.fillTime,
            sourceId:
              "okx:spot:" +
              id +
              ":" +
              r.instId +
              ":" +
              numeric(r.ordId) +
              ":" +
              numeric(r.billId),
          });
        }
        if (result.length < 100) break;
        const next = numeric(result.at(-1)?.billId);
        if (after && BigInt(next) >= BigInt(after))
          throw Error("成交分页未推进");
        after = next;
      }
    } else {
      for (const s of spot.filter((s) => base[s])) {
        const pair = s + "USDT";
        const trades = records(
          await binanceClient(keys, request).query("/api/v3/myTrades", "GET", {
            symbol: pair,
            limit: "1000",
          }),
        );
        if (trades.length === 1000 && Number(trades[0].time) >= covered(s))
          pending.add(s);
        for (const r of trades) {
          if (
            r.symbol !== pair ||
            typeof r.isBuyer !== "boolean" ||
            typeof r.commission !== "string"
          )
            throw Error("成交字段无效");
          include({
            symbol: s,
            quote: "USDT",
            side: r.isBuyer ? "buy" : "sell",
            price: r.price,
            size: r.qty,
            proceeds: r.quoteQty,
            fee: r.commission.startsWith("-")
              ? r.commission.slice(1)
              : "-" + r.commission,
            feeCcy: r.commissionAsset,
            time: r.time,
            sourceId: "binance:spot:" + id + ":" + pair + ":" + numeric(r.id),
          });
        }
      }
    }
  }
  const read = () =>
    provider === "okx"
      ? fetchOkxBalances(okx, request)
      : fetchBinanceBalances(
          { ...keys, onFundingUnavailable: unsupported },
          request,
        );
  const at = data?.at ?? new Date().toISOString();
  const first =
    (data && [...data.holdings,...dust].filter((h) => parseDecimal(h.quantity)! > 0n)
      .sort((a,b)=>a.symbol.localeCompare(b.symbol))) ??
    (await read());
  await wait(350);
  const holdings = await read();
  if (JSON.stringify(first) !== JSON.stringify(holdings))
    throw Error("两次余额不同，可能正在划转，请稍后重试");
  for (const s of [...tracked, ...earn])
    if (!holdings.some((h) => h.symbol === s))
      holdings.push({ symbol: s, quantity: "0" });
  for (const s of pending) warnings.add(s + " 存在交易、费用或历史范围待核对");
  const payload: TreasurySyncRequest = {
    ...binding,
    at,
    holdings,
    ...(dust.length ? {hideNewSymbols:dust.map(h=>h.symbol)} : {}),
    minDeltaCny: "0",
    zeroMissing: true,
    ...(input.interval ? { connection: { suffix, minutes: input.interval } } : {}),
    tracking: [
      ...costs.map((s) => "cost:" + s),
      ...earn.map((s) => "earn:" + s),
      ...spot.map((s) => "spot:" + s),
    ],
    costTrackedSymbols: tracked,
    costEvents: events,
    earnYields: data?.earnYields,
    ...(data?.earnChecks?.length ? { earnChecks:data.earnChecks } : {}),
    earnWindowStart: data?.earnWindowStart,
    costUnverifiedSymbols: [...pending],
  };
  const preview = await post({ ...payload, dryRun: true });
  if (!preview.dryRun || !preview.previewHash)
    throw Error("请先更新国库同步服务");
  const lines = [
    label,
    ...(preview.needsReview
      ? ["确认后由本机负责采集，请核对钱包、归零项和原设备。"]
      : []),
    (preview.wallet.created ? "新建钱包 · " : "使用钱包 · ") +
      preview.wallet.name,
    ...preview.applied.map(
      (r) =>
        (r.zeroed ? "归零 · " : "") +
        (r.symbol ?? "标的") +
        "  " +
        (r.previous ?? "—") +
        " → " +
        r.after +
        (r.priceCny ? "" : " · 缺价"),
    ),
    ...preview.skipped.map(
      (r) => (r.symbol ?? "标的") + "  " + r.requested + (r.reason === "DUST_NEW_ASSET" ? " · 小额未新增" : " · 未变"),
    ),
    ...(preview.costReconciliation ?? []).map(
      (r) =>
        r.symbol +
        " · 全库成本数量 " +
        r.coveredQuantity +
        " / 实际 " +
        r.actualQuantity +
        (r.status === "unreconciled" ? " · 待核对" : ""),
    ),
    ...warnings,
    "读取成交 " +
      events.length +
      " 笔 · 利息 " +
      (data?.earnYields.length ?? 0) +
      " 笔（含已记录）",
  ];
  return {
    summary: lines.join("\n"),
    // Overlap delayed fills. A gap, fee issue or disabled symbol invalidates its checkpoint.
    spotThrough: Object.fromEntries(
      spot
        .filter((s) => base[s] && !pending.has(s))
        .map((s) => [coverage[s], scanStarted - 5 * 60_000]),
    ),
    payload: { ...payload, previewHash: preview.previewHash },
    needsReview: !!preview.needsReview || pending.size > 0,
  };
}
