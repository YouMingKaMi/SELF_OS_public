import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import tls from "node:tls";
import { Balances, filterHoldingsByMinUsd } from "../../services/treasury-connectors/balances.ts";
import { fetchBinanceBalances } from "../../services/treasury-connectors/binance.ts";
import { runTreasuryCli as cli } from "../../services/treasury-connectors/cli.ts";
import { httpJson, HttpStatusError } from "../../services/treasury-connectors/http.ts";
import { fetchOkxBalances, fetchOkxSyncData } from "../../services/treasury-connectors/okx.ts";

const runTreasuryCli=(args:string[], log:(line:string)=>void, errors:(line:string)=>void, transport:typeof httpJson)=>
  cli(args,log,errors,async(url,opts)=>{
    if(url.pathname==="/api/v5/account/config") return {code:"0",data:[{uid:"123",mainUid:"123",perm:"read_only",acctLv:"1"}]};
    if(url.pathname==="/sapi/v1/account/apiRestrictions") return {enableReading:true,enableWithdrawals:false,enableSpotAndMarginTrading:false};
    const response=await transport(url,opts);
    if(url.pathname==="/api/v3/account") return {...response as object,uid:123};
    return response;
  });

const exchange = {
  apiKey: "synthetic-exchange-key", secretKey: "synthetic-hmac-secret",
  baseUrl: "https://exchange.invalid", proxy: "http://proxy.invalid:7890",
};
const passphrase = "synthetic-passphrase";
const tickerError = { message: "无法获取交易所现货行情，已中止同步以避免尘埃资产写入" };
const credential = "synthetic-selfos-credential";
const pairCode = "SYNTH-PAIR";
const deviceId = randomUUID();

test("OKX signs read-only requests and merges funding, cash or equity, savings and staked principal exactly", async () => {
  const calls = new Set<string>();
  const fixtures: Record<string, unknown[]> = {
    "/api/v5/asset/balances": [{ ccy: "btc", bal: "9007199254740993.000000000001" }],
    "/api/v5/account/balance": [{ details: [{ ccy: "BTC", cashBal: "0.000000000001", eq: "2" }] }],
    "/api/v5/finance/savings/balance": [{ ccy: "BTC", amt: "0.000000000001" }],
    "/api/v5/finance/staking-defi/orders-active": [{ investData: [
      { ccy: "BTC", amt: "0.000000000001" }, { ccy: "eth", amt: "2" },
    ], earningData: [{ ccy: "BTC", earnings: "500" }] }],
  };
  const transport: typeof httpJson = async (url, options) => {
    const headers = options?.headers;
    assert.equal(url.origin, exchange.baseUrl);
    assert.equal(options?.proxy, exchange.proxy);
    const timestamp = headers?.["OK-ACCESS-TIMESTAMP"];
    assert.match(timestamp!, /^\d{4}-.*Z$/);
    assert.equal(headers?.["OK-ACCESS-KEY"], exchange.apiKey);
    assert.equal(headers?.["OK-ACCESS-PASSPHRASE"], passphrase);
    assert.equal(headers?.["OK-ACCESS-SIGN"], createHmac("sha256", exchange.secretKey)
      .update(timestamp + "GET" + url.pathname).digest("base64"));
    assert.equal(options?.method ?? "GET", "GET");
    calls.add(url.pathname);
    return { code: "0", data: fixtures[url.pathname] };
  };
  const base = { ...exchange, passphrase };
  assert.deepEqual(await fetchOkxBalances(base, transport), [
    { symbol: "BTC", quantity: "9007199254740993.000000000004" },
    { symbol: "ETH", quantity: "2" },
  ]);
  const equity = await fetchOkxBalances({ ...base, includeTradingEquity: true }, transport);
  assert.equal(equity[0].quantity, "9007199254740995.000000000003");
  assert.deepEqual(calls, new Set(Object.keys(fixtures)));
});

test("OKX rounds 16–18 decimal balances only after merging funding, trading and savings", async () => {
  const fixtures: Record<string, unknown[]> = {
    "/api/v5/asset/balances": [
      { ccy: "BTC", bal: "1.9999999999991001" }, { ccy: "ETH", bal: "0.0000000000001999" },
    ],
    "/api/v5/account/balance": [{ details: [
      { ccy: "BTC", cashBal: "0.00000000000020001" }, { ccy: "ETH", cashBal: "0.00000000000019999" },
    ] }],
    "/api/v5/finance/savings/balance": [
      { ccy: "BTC", amt: "0.000000000000199891" }, { ccy: "ETH", amt: "0.000000000000100109" },
    ],
  };
  const transport: typeof httpJson = async (url) => ({ code: "0", data: fixtures[url.pathname] ?? [] });
  assert.deepEqual(await fetchOkxBalances({ ...exchange, passphrase }, transport), [{ symbol: "BTC", quantity: "2" }]);
});

test("exchange balance aggregation handles scientific notation and preserves 36 fractional digits", () => {
  const amounts = new Balances();
  amounts.add("BTC", " 1.25e-10 ", "4E-12");
  amounts.add("ETH", "2.5e-13", "2.5e-13");
  amounts.add("SOL", "5e-13");
  amounts.add("USDC", "1.5e+2", "-0.5");
  amounts.add("USDT", "4.99999999999999999999999e-13", "1e-36");
  amounts.add("XRP", "5e-13", "-1e-36");
  amounts.add("OKB", "1000.0000000000000000000000000000000000000000e-000000000003");
  assert.deepEqual(amounts.holdings(), [
    { symbol: "BTC", quantity: "0.000000000129" },
    { symbol: "ETH", quantity: "0.000000000001" },
    { symbol: "OKB", quantity: "1" },
    { symbol: "SOL", quantity: "0.000000000001" },
    { symbol: "USDC", quantity: "149.5" },
    { symbol: "USDT", quantity: "0.000000000001" },
  ]);
});

test("exchange balances reject invalid amounts, out-of-range precision and negative net totals", () => {
  const amounts = new Balances();
  for (const value of [1, null, undefined, "", " ", "NaN", "Infinity", "1,000", "1e", "1.2.3",
    "1e18", "1e9999999999", "1e-37"]) {
    assert.throws(() => amounts.add("BTC", "1", value), /余额超出支持/);
  }
  assert.deepEqual(amounts.holdings(), []);
  amounts.add("BTC", "1000000000000000000e-1");
  assert.deepEqual(amounts.holdings(), [{ symbol: "BTC", quantity: "100000000000000000" }]);
  amounts.add("ETH", "999999999999999999.9999999999995");
  assert.throws(() => amounts.holdings(), /合并后的余额超出支持的范围/);

  const negative = new Balances();
  negative.add("BTC", "5e-13", "-6e-13");
  assert.throws(() => negative.holdings(), /交易所返回负持仓/);
});

test("minimum USD filtering compares exact products and keeps holdings with unusable prices", () => {
  const holdings = [
    { symbol: "BELOW", quantity: "0.999999999999" },
    { symbol: "EXACT", quantity: "1" },
    { symbol: "PRODUCT_BELOW", quantity: "0.000000000001" },
    { symbol: "PRODUCT_EXACT", quantity: "0.000000000001" },
    { symbol: "PRODUCT_ABOVE", quantity: "0.000000000001" },
    { symbol: "OKSOL", quantity: "0.00023327" },
    { symbol: "USDC", quantity: "0.00461" },
    { symbol: "USDT", quantity: "555.28" },
    { symbol: "UNKNOWN", quantity: "0.000000000001" },
    { symbol: "DAI", quantity: "0.01" },
    { symbol: "PYUSD", quantity: "0.01" },
    { symbol: "TUSD", quantity: "0.01" },
    { symbol: "USDE", quantity: "2" },
  ];
  const prices = new Map([
    ["BELOW", "1"], ["EXACT", "1"],
    ["PRODUCT_BELOW", "999999999999.999999999999999999999999999999999999"],
    ["PRODUCT_EXACT", "1e12"],
    ["PRODUCT_ABOVE", "1000000000000.000000000000000000000000000000000001"],
    ["OKSOL", "72.24"],
    ["DAI", "NaN"], ["PYUSD", "0"], ["TUSD", "-1"], ["USDE", "0.4"],
  ]);
  assert.strictEqual(filterHoldingsByMinUsd(holdings, prices), holdings);
  assert.strictEqual(filterHoldingsByMinUsd(holdings, prices, "0.000"), holdings);
  assert.deepEqual(filterHoldingsByMinUsd(holdings, prices, "1").map(({ symbol }) => symbol), [
    "EXACT", "PRODUCT_EXACT", "PRODUCT_ABOVE", "USDT", "UNKNOWN", "DAI", "PYUSD", "TUSD",
  ]);
});

test("OKX filters with unsigned spot tickers and rejects unavailable USD prices", async () => {
  const tickers = [
    { instId: "OKSOL-USDT", last: "72.24" },
    { instId: "OKSOL-USDC", last: "9000" },
    { instId: "ETH-USDC", last: "3000" },
    { instId: "EXACT-USD", last: "4" },
    { instId: "UNKNOWN-BTC", last: "0.00001" },
    { instId: "BAD-USDT", last: "0" },
  ];
  const account = [
    { ccy: "ETH", bal: "0.00000001" }, { ccy: "EXACT", bal: "0.25" },
    { ccy: "UNKNOWN", bal: "0.001" }, { ccy: "USDC", bal: "0.00461" },
    { ccy: "USDT", bal: "555.28" }, { ccy: "BAD", bal: "0.001" },
  ];
  let tickerResponse: unknown = { code: "0", data: tickers };
  const calls: Parameters<typeof httpJson>[] = [];
  const transport: typeof httpJson = async (url, options) => {
    if (url.pathname === "/api/v5/market/tickers") {
      calls.push([url, options]);
      if (tickerResponse instanceof Error) throw tickerResponse;
      return tickerResponse;
    }
    if (url.pathname === "/api/v5/asset/balances") return { code: "0", data: account };
    if (url.pathname === "/api/v5/finance/staking-defi/orders-active")
      return { code: "0", data: [{ investData: [{ ccy: "OKSOL", amt: "0.00023327" }] }] };
    return { code: "0", data: [] };
  };
  const options = { ...exchange, passphrase, minValueUsd: "1" };
  const all = ["BAD", "ETH", "EXACT", "OKSOL", "UNKNOWN", "USDC", "USDT"];
  for (const minValueUsd of [undefined, "0"]) {
    const holdings = await fetchOkxBalances({ ...options, minValueUsd }, transport);
    assert.deepEqual(holdings.map(({ symbol }) => symbol), all);
  }
  assert.equal(calls.length, 0);

  const holdings = await fetchOkxBalances(options, transport);
  assert.deepEqual(calls, [[new URL("/api/v5/market/tickers?instType=SPOT", exchange.baseUrl), { proxy: exchange.proxy }]]);
  assert.deepEqual(holdings, [
    { symbol: "BAD", quantity: "0.001" },
    { symbol: "EXACT", quantity: "0.25" },
    { symbol: "UNKNOWN", quantity: "0.001" },
    { symbol: "USDT", quantity: "555.28" },
  ]);
  for (const failure of [new HttpStatusError(503), { code: "50000", data: tickers }, { code: "0", data: [] },
    { code: "0", data: null }, { code: "0", data: tickers.slice(-2) }]) {
    tickerResponse = failure;
    await assert.rejects(fetchOkxBalances(options, transport), tickerError);
  }
});

test("Binance filters with unsigned spot tickers in quote priority order and rejects unavailable USD prices", async () => {
  const tickers = [
    { symbol: "BTCUSDC", price: "100000" }, { symbol: "BTCUSDT", price: "50000" },
    { symbol: "ETHUSDC", price: "2000" }, { symbol: "ETHFDUSD", price: "1" },
    { symbol: "BNBFDUSD", price: "100" }, { symbol: "SOLUSD", price: "100" },
    { symbol: "USDT", price: "0.01" }, { symbol: "FDUSD", price: "0.01" },
    { symbol: "BTCBUSD", price: "50000" }, { symbol: "BADUSDT", price: 1 },
  ];
  const balances = [
    { asset: "BTC", free: "0.00001", locked: "0" }, { asset: "ETH", free: "0.0005", locked: "0" },
    { asset: "SOL", free: "0.01", locked: "0" }, { asset: "USDT", free: "1", locked: "0" },
    { asset: "FD", free: "0.01", locked: "0" }, { asset: "BNBFD", free: "0.001", locked: "0" },
    { asset: "BTCB", free: "0.00001", locked: "0" }, { asset: "BAD", free: "0.01", locked: "0" },
  ];
  let tickerResponse: unknown = tickers;
  const calls: Parameters<typeof httpJson>[] = [];
  const transport: typeof httpJson = async (url, options) => {
    if (url.pathname === "/api/v3/ticker/price") {
      calls.push([url, options]);
      if (tickerResponse instanceof Error) throw tickerResponse;
      return tickerResponse;
    }
    if (url.pathname === "/api/v3/account") return { balances };
    if (url.pathname.endsWith("/get-funding-asset")) return [];
    if (url.pathname.endsWith("/flexible/position")) return { rows: [{ asset: "BNB", totalAmount: "0.001" }], total: 1 };
    return { rows: [], total: 0 };
  };
  const options = { ...exchange, minValueUsd: "1" };
  const all = ["BAD", "BNB", "BNBFD", "BTC", "BTCB", "ETH", "FD", "SOL", "USDT"];
  for (const minValueUsd of [undefined, "0"]) {
    const holdings = await fetchBinanceBalances({ ...options, minValueUsd }, transport);
    assert.deepEqual(holdings.map(({ symbol }) => symbol), all);
  }
  assert.equal(calls.length, 0);

  const holdings = await fetchBinanceBalances(options, transport);
  assert.deepEqual(calls, [[new URL("/api/v3/ticker/price", exchange.baseUrl), { proxy: exchange.proxy }]]);
  assert.deepEqual(holdings.map(({ symbol }) => symbol), ["BAD", "BNBFD", "BTCB", "ETH", "FD", "SOL", "USDT"]);

  for (const failure of [new HttpStatusError(503), { code: -1003 }, [], tickers.slice(-2)]) {
    tickerResponse = failure;
    await assert.rejects(fetchBinanceBalances(options, transport), tickerError);
  }
});

test("OKX treats empty strings as zero in funding, cash, equity, savings and staking", async () => {
  const fixtures: Record<string, unknown[]> = {
    "/api/v5/asset/balances": [{ ccy: "BTC", bal: "" }],
    "/api/v5/account/balance": [{ details: [{ ccy: "BTC", cashBal: "", eq: "" }] }],
    "/api/v5/finance/savings/balance": [{ ccy: "BTC", amt: "" }],
    "/api/v5/finance/staking-defi/orders-active": [{ investData: [
      { ccy: "BTC", amt: "" }, { ccy: "BTC", amt: "1" }, { ccy: "ETH", amt: "" },
    ] }],
  };
  const options = { ...exchange, passphrase };
  const transport: typeof httpJson = async (url) => ({ code: "0", data: fixtures[url.pathname] });
  const expected = [{ symbol: "BTC", quantity: "1" }];
  assert.deepEqual(await fetchOkxBalances(options, transport), expected);
  assert.deepEqual(await fetchOkxBalances({ ...options, includeTradingEquity: true }, transport), expected);
  for (const bal of [0, null, " ", "not-a-balance"]) {
    await assert.rejects(fetchOkxBalances(options, async (url, request) => url.pathname === "/api/v5/asset/balances"
      ? { code: "0", data: [{ ccy: "BTC", bal }] }
      : transport(url, request)), /余额超出支持/);
  }
});

test("OKX skips an unsupported staking endpoint only, and fails on incomplete required data", async () => {
  let unavailable = false;
  const options = { ...exchange, passphrase, onStakingUnavailable() { unavailable = true; } };
  const transport: typeof httpJson = async (url) => {
    if (url.pathname.endsWith("orders-active")) throw new HttpStatusError(404);
    return { code: "0", data: [] };
  };
  assert.deepEqual(await fetchOkxBalances(options, transport), []);
  assert.equal(unavailable, true);
  await assert.rejects(fetchOkxBalances(options, async () => ({ code: "50120", msg: passphrase })), (error: Error) =>
    error.message.includes("50120") && !error.message.includes(passphrase));
  await assert.rejects(fetchOkxBalances(options, async (url) =>
    url.pathname.endsWith("orders-active") ? transport(url) : { code: "0" }), /余额列表无效/);
});

test("Binance verifies signed GET and POST, paginates both Earn products and excludes LD receipts", async () => {
  const pages = new Map<string, string[]>();
  const transport: typeof httpJson = async (url, options) => {
    assert.equal(options?.headers?.["X-MBX-APIKEY"], exchange.apiKey);
    const query = new URLSearchParams(options?.method === "POST" ? options.body : url.search);
    const signature = query.get("signature");
    query.delete("signature");
    assert.equal(signature, createHmac("sha256", exchange.secretKey).update(query.toString()).digest("hex"));
    assert.equal(query.get("recvWindow"), "10000");
    assert.match(query.get("timestamp")!, /^\d{13}$/);
    if (url.pathname === "/api/v3/account") {
      return { balances: [
        { asset: "USDT", free: "9007199254740993.000000000001", locked: "0.000000000002" },
        { asset: "LDUSDT", free: "100000000000000000", locked: "5" },
        { asset: "LDO", free: "10", locked: "0" },
      ] };
    }
    if (url.pathname === "/sapi/v1/asset/get-funding-asset") {
      assert.equal(options?.method, "POST");
      assert.equal(url.search, "");
      assert.equal(options.headers?.["content-type"], "application/x-www-form-urlencoded");
      return [{ asset: "USDT", free: "0.000000000001", locked: "1", freeze: "2", withdrawing: "3" }];
    }
    assert.equal(query.get("size"), "100");
    const page = query.get("current")!;
    const seen = pages.get(url.pathname) ?? [];
    seen.push(page);
    pages.set(url.pathname, seen);
    assert.match(url.pathname, /\/simple-earn\/(flexible|locked)\/position$/);
    const flexible = url.pathname.includes("/flexible/");
    const amount = flexible ? { totalAmount: "0.000000000001" } : { amount: "0.02" };
    const length = page === "1" ? 100 : 1;
    return { total: 101, rows: Array.from({ length }, () => ({ asset: "USDT", ...amount })) };
  };

  assert.deepEqual(await fetchBinanceBalances(exchange, transport), [
    { symbol: "LDO", quantity: "10" },
    { symbol: "USDT", quantity: "9007199254741001.020000000105" },
  ]);
  assert.deepEqual([...pages.values()], [["1", "2"], ["1", "2"]]);
});

test("Binance treats empty funding as empty, errors on incomplete pagination, and reports 451 safely", async () => {
  const empty: typeof httpJson = async (url) => url.pathname.includes("funding") ? null
    : url.pathname.endsWith("/account") ? { balances: [] } : { total: 0, rows: [] };
  assert.deepEqual(await fetchBinanceBalances(exchange, empty), []);
  await assert.rejects(fetchBinanceBalances(exchange, async (url) =>
    url.pathname.includes("/simple-earn/") ? { total: 1, rows: [] } : empty(url)), /未完整/);
  await assert.rejects(fetchBinanceBalances(exchange, async () => { throw new HttpStatusError(451); }),
    (error: Error) => /地区限制.*--proxy.*台湾/.test(error.message) && !error.message.includes(exchange.secretKey));
});

test("HTTPS transport uses CONNECT and keeps exchange headers and proxy authorization separate", async (t) => {
  const socket = new net.Socket();
  const connect = t.mock.method(http, "request", (options: http.RequestOptions) => {
    assert.equal(options.method, "CONNECT");
    assert.equal(options.path, "exchange.invalid:443");
    assert.equal(options.hostname, "proxy.invalid");
    assert.deepEqual(options.headers, {
      host: "exchange.invalid:443",
      "proxy-authorization": "Basic " + Buffer.from("proxy-user:proxy-secret").toString("base64"),
    });
    const request = new EventEmitter();
    return Object.assign(request, {
      end() { queueMicrotask(() => request.emit("connect", { statusCode: 200 }, socket, Buffer.alloc(0))); },
    });
  });
  const tlsConnect = t.mock.method(tls, "connect", (options: tls.ConnectionOptions) => {
    assert.equal(options.socket, socket);
    assert.equal(options.servername, "exchange.invalid");
    assert.equal(options.rejectUnauthorized, true);
    return socket;
  });
  t.mock.method(https, "request", (url: URL, options: https.RequestOptions, respond: (res: unknown) => void) => {
    assert.equal(url.origin, "https://exchange.invalid");
    const headers = options.headers as http.OutgoingHttpHeaders;
    assert.equal(headers.authorization, "Bearer " + credential);
    assert.equal(headers["proxy-authorization"], undefined);
    assert.equal((options.agent as http.Agent).createConnection({}), socket);
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    return Object.assign(new EventEmitter(), { end() {
      respond(response);
      response.emit("data", Buffer.from('{"ok":true}'));
      response.emit("end");
    } });
  });
  assert.deepEqual(await httpJson(new URL("https://exchange.invalid"), {
    proxy: "http://proxy-user:proxy-secret@proxy.invalid:7890", headers: { authorization: "Bearer " + credential },
  }), { ok: true });
  assert.equal(connect.mock.callCount(), 1);
  assert.equal(tlsConnect.mock.callCount(), 1);
  assert.equal(socket.destroyed, true);
});

async function listen(t: TestContext, server: http.Server) {
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
  } catch (error) {
    if (!["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    t.skip("当前执行环境禁止绑定回环 TCP 端口");
    return null;
  }
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));
  const address = server.address() as net.AddressInfo;
  return new URL("http://127.0.0.1:" + address.port);
}

test("HTTP CONNECT tunnels to a real loopback server and enforces a deadline", async (t) => {
  let originAuthorization: string | undefined;
  const target = await listen(t, http.createServer((req, res) => {
    if (req.url === "/stall") return;
    originAuthorization = req.headers.authorization;
    assert.equal(req.headers["proxy-authorization"], undefined);
    res.end(JSON.stringify({ method: req.method, path: req.url }));
  }));
  if (!target) return;
  const tunnels = new Set<net.Socket>();
  const proxyServer = http.createServer();
  proxyServer.on("connect", (req, socket, head) => {
    assert.equal(req.url, target.host);
    assert.equal(req.headers.authorization, undefined);
    const upstream = net.connect({ host: "127.0.0.1", port: Number(target.port) }, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    for (const peer of [socket, upstream]) {
      tunnels.add(peer as net.Socket);
      peer.on("error", () => { socket.destroy(); upstream.destroy(); });
      peer.once("close", () => {
        tunnels.delete(peer as net.Socket);
        socket.destroy();
        upstream.destroy();
      });
    }
  });
  const proxy = await listen(t, proxyServer);
  if (!proxy) return;
  try {
    const options = { proxy: proxy.origin, headers: { authorization: "Bearer " + credential } };
    assert.deepEqual(await httpJson(new URL("/snapshot", target), options), { method: "GET", path: "/snapshot" });
    assert.equal(originAuthorization, "Bearer " + credential);
    await assert.rejects(httpJson(new URL("/stall", target), { ...options, timeoutMs: 100 }), /超时/);
  } finally {
    for (const socket of tunnels) socket.destroy();
  }
});

test("CLI pairs into a 0600 config, previews and syncs while redacting local credentials", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "config.json");
  const logs: string[] = [];
  const errors: string[] = [];
  const writes: { dryRun: boolean; reason?: string; walletId?: string; connectorId?: string }[] = [];
  let routedProxy: string | undefined;
  let failedExchange = false;
  let unsupportedStaking = false;
  const transport: typeof httpJson = async (url, options) => {
    if (url.origin === "https://selfos.invalid") {
      assert.equal(options?.proxy, undefined);
      assert.equal(options?.headers?.["x-council-request"], "1");
      if (url.pathname === "/v1/pair") {
        assert.deepEqual(JSON.parse(options!.body!), { code: pairCode });
        return { device: { id: deviceId, name: "CLI", kind: "cli" }, credential };
      }
      assert.equal(options?.headers?.authorization, "Bearer " + credential);
      assert.equal(options?.headers?.["x-device-id"], deviceId);
      assert.equal(url.pathname, "/v1/treasury/sync-balances");
      const body = JSON.parse(options!.body!);
      for (const secret of [exchange.apiKey, exchange.secretKey, passphrase, credential])
        assert.ok(!options!.body!.includes(secret));
      writes.push(body);
      return {
        dryRun: body.dryRun, needsReview: body.dryRun, createdAssets: [],
        wallet: { name: "欧易", id: deviceId, created: false },
        applied: [{ symbol: exchange.apiKey, previous: "0", after: "1" }], skipped: [],
      };
    }
    assert.equal(url.origin, exchange.baseUrl);
    routedProxy = options?.proxy;
    if (failedExchange) throw new Error("upstream " + exchange.secretKey + " " + passphrase);
    if (unsupportedStaking && url.pathname.endsWith("/orders-active")) throw new HttpStatusError(404);
    if (url.pathname === "/api/v5/market/tickers") return { code: "0", data: [{ instId: "BTC-USDT", last: "50000" }] };
    if (url.pathname.endsWith("/balances")) return { code: "0", data: [{ ccy: "BTC", bal: "1" }] };
    return { code: "0", data: [] };
  };
  const run = (...args: string[]) =>
    runTreasuryCli([...args, "--home", dir], (line) => logs.push(line), (line) => errors.push(line), transport);

  assert.equal(await run("init-config"), 0);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const cfg = JSON.parse(await readFile(file, "utf8"));
  cfg.accounts[0] = { ...cfg.accounts[0], ...exchange, passphrase, enabled: true };
  await writeFile(file, JSON.stringify(cfg), { mode: 0o600 });
  assert.equal(await run("pair", "--endpoint", "https://selfos.invalid", "--code", pairCode), 0);
  const paired = JSON.parse(await readFile(file, "utf8"));
  assert.equal(paired.selfos.credential, credential);
  assert.equal(paired.accounts[0].secretKey, exchange.secretKey);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await run("init-config"), 0);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), paired);
  assert.equal(await run("test", "--account", "okx", "--proxy", "http://override.invalid"), 0);
  assert.equal(routedProxy, "http://override.invalid");
  assert.equal(await run("sync", "--dry-run"), 0);
  assert.equal(routedProxy, exchange.proxy);
  assert.equal(await run("sync"), 0);
  assert.deepEqual(writes.map(({ dryRun, reason }) => [dryRun, reason]), [
    [true, ""], [true, ""], [false, ""],
  ]);
  assert.ok(logs.some((line) => line.includes("当前数量")));
  assert.ok(logs.some((line) => line.includes("sync --account okx --confirm")));
  assert.ok(logs.some((line) => line === "钱包 欧易 · " + deviceId));
  assert.ok(logs.some((line) => line.includes("同步完成")));
  assert.ok(logs.some(line => /交易所请求 [1-9]\d* 次，历史查询 \d+ 页，用时 \d+ ms/.test(line)));
  failedExchange = true;
  assert.equal(await run("sync"), 1);
  assert.equal(writes.length, 3);

  failedExchange = false;
  unsupportedStaking = true;
  assert.equal(await run("sync"), 1);
  assert.equal(writes.length, 3);
  assert.equal(await run("test"), 0);
  assert.deepEqual(writes.at(-1), {
    ...writes.at(-1), dryRun: true, zeroMissing: false,
  });
  assert.equal(writes.at(-1)?.walletId, deviceId);
  assert.equal(writes.at(-1)?.connectorId, "okx:okx");
  paired.accounts[0].zeroMissing = false;
  await writeFile(file, JSON.stringify(paired), { mode: 0o600 });
  const count = writes.length;
  assert.equal(await run("sync"), 1);
  assert.equal(writes.length, count);
  await chmod(file, 0o644);
  assert.equal(await run("test"), 1);
  assert.match(errors.at(-1)!, /0600/);
  for (const secret of [exchange.apiKey, exchange.secretKey, passphrase, credential, pairCode])
    assert.ok(![...logs, ...errors].join("\n").includes(secret));
});

test("CLI applies global and account USD minimums to both exchanges and validates config before requests", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "config.json");
  const errors: string[] = [];
  const writes: { filteredSymbols?: string[]; holdings: { symbol: string; quantity: string }[]; zeroMissing: boolean }[] = [];
  const tickerPaths: string[] = [];
  let requests = 0;
  const transport: typeof httpJson = async (url, options) => {
    requests++;
    if (url.origin === "https://selfos.invalid") {
      const body = JSON.parse(options!.body!);
      assert.equal(body.minValueUsd, undefined);
      writes.push(body);
      return {
        dryRun: body.dryRun, createdAssets: [], applied: [], skipped: [],
        wallet: { name: body.walletName, id: deviceId, created: false },
      };
    }
    switch (url.pathname) {
      case "/api/v5/market/tickers":
        tickerPaths.push(url.pathname);
        return { code: "0", data: [{ instId: "COIN-USDT", last: "2" }] };
      case "/api/v3/ticker/price":
        tickerPaths.push(url.pathname);
        return [{ symbol: "COINUSDT", price: "2" }];
      case "/api/v5/asset/balances":
        return { code: "0", data: [{ ccy: "COIN", bal: "0.25" }, { ccy: "UNKNOWN", bal: "0.01" }] };
      case "/api/v3/account":
        return { balances: [{ asset: "COIN", free: "0.25", locked: "0" }, { asset: "UNKNOWN", free: "0.01", locked: "0" }] };
      case "/sapi/v1/asset/get-funding-asset":
        return [];
      default:
        return url.pathname.startsWith("/api/v5/") ? { code: "0", data: [] } : { rows: [], total: 0 };
    }
  };
  const run = (command: string) =>
    runTreasuryCli([command, "--home", dir], () => {}, (line) => errors.push(line), transport);

  assert.equal(await run("init-config"), 0);
  const config = JSON.parse(await readFile(file, "utf8"));
  assert.equal(config.minValueUsd, "1");
  config.selfos = { endpoint: "https://selfos.invalid", deviceId, deviceName: "CLI", credential };
  config.accounts = config.accounts.map((account: object) => ({ ...account, ...exchange, passphrase, enabled: true }));
  const save = () => writeFile(file, JSON.stringify(config), { mode: 0o600 });
  const dust = { symbol: "COIN", quantity: "0.25" };
  const unpriced = { symbol: "UNKNOWN", quantity: "0.01" };

  for (const account of config.accounts) {
    await save();
    assert.equal(await run("test"), 0);
    assert.deepEqual(writes.map(row => row.filteredSymbols), [["COIN"], ["COIN"]]);
    assert.deepEqual(writes.splice(0).map(({ holdings, zeroMissing }) => ({ holdings, zeroMissing })), [
      { holdings: [unpriced], zeroMissing: true }, { holdings: [unpriced], zeroMissing: true },
    ]);
    assert.deepEqual(tickerPaths.splice(0), ["/api/v5/market/tickers", "/api/v3/ticker/price"]);

    account.minValueUsd = "0";
    await save();
    assert.equal(await run("test"), 0);
    assert.deepEqual(writes.splice(0).map(({ holdings }) => holdings),
      account.provider === "okx" ? [[dust, unpriced], [unpriced]] : [[unpriced], [dust, unpriced]]);
    assert.deepEqual(tickerPaths.splice(0), [account.provider === "okx" ? "/api/v3/ticker/price" : "/api/v5/market/tickers"]);
    delete account.minValueUsd;
  }

  delete config.minValueUsd;
  await save();
  assert.equal(await run("test"), 0);
  assert.deepEqual(writes.splice(0).map(({ holdings }) => holdings), [[dust, unpriced], [dust, unpriced]]);
  assert.deepEqual(tickerPaths, []);

  const before = requests;
  for (const scope of [config, ...config.accounts]) {
    for (const invalid of [-1, "-1", "1e-3", "0.0000000000001"]) {
      scope.minValueUsd = invalid;
      await save();
      assert.equal(await run("test"), 1);
      assert.match(errors.at(-1)!, /minValueUsd/);
    }
    delete scope.minValueUsd;
  }
  assert.equal(requests, before);
});

test("CLI prefers account reasons and validates both config scopes before requests", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "config.json");
  const reasons: unknown[] = [];
  const errors: string[] = [];
  let requests = 0;
  const account = {
    ...exchange, passphrase, id: "okx", provider: "okx", enabled: true, walletName: "OKX",
    reason: undefined as unknown,
  };
  const config = {
    accounts: [account], reason: "全局备注" as unknown,
    selfos: { endpoint: "https://selfos.invalid", deviceId, deviceName: "CLI", credential },
  };
  const transport: typeof httpJson = async (url, options) => {
    requests++;
    if (url.origin === exchange.baseUrl) return { code: "0", data: [] };
    assert.equal(url.href, "https://selfos.invalid/v1/treasury/sync-balances");
    const body = JSON.parse(options!.body!);
    reasons.push(body.reason);
    return {
      dryRun: body.dryRun, createdAssets: [], applied: [], skipped: [],
      wallet: { name: body.walletName, id: deviceId, created: false },
    };
  };
  const run = async () => {
    await writeFile(file, JSON.stringify(config), { mode: 0o600 });
    return runTreasuryCli(["sync", "--home", dir], () => {}, (line) => errors.push(line), transport);
  };

  const limit = "🪙".repeat(200);
  for (const reason of [undefined, " 账户备注 ", "", limit]) {
    account.reason = reason;
    assert.equal(await run(), 0);
  }
  assert.deepEqual(reasons, ["全局备注", " 账户备注 ", "", limit]);

  const before = requests;
  for (const scope of [config, account]) {
    for (const invalid of [42, null, limit + "a"]) {
      scope.reason = invalid;
      assert.equal(await run(), 1);
      assert.match(errors.at(-1)!, /reason/);
    }
    scope.reason = undefined;
  }
  assert.equal(requests, before);
});

test("OKX uses per-symbol overlaps, flags sells, and reads costs before balances", async () => {
  const dayMs = 86_400_000;
  const time = Date.now() - 2 * dayMs;
  const plan = { algoId: "1000", recurringList: ["BTC", "SOL", "USDC"].map((ccy) => ({ ccy })), uTime: String(time) };
  const buy = {
    ordId: "202", side: "buy", state: "filled", instId: "BTC-USDT", uTime: String(time),
    accFillSz: "0.00002", avgPx: "50000", fee: "-0.00000001", feeCcy: "BTC",
  };
  const calls: string[] = [];
  const transport: typeof httpJson = async (url) => {
    const path = url.pathname.split("/").at(-1)!;
    calls.push(path + (url.searchParams.has("after") ? ":next" : ""));
    let data: unknown[] = [];
    if (path === "orders-algo-history" && !url.searchParams.has("after")) {
      data = Array.from({ length: 100 }, (_, i) => ({ ...plan, algoId: String(1100 - i), recurringList: [{ ccy: "ETH" }] }));
    } else if (path === "orders-algo-history") {
      assert.equal(url.searchParams.get("after"), "1001");
      data = [plan];
    } else if (path === "sub-orders") {
      assert.equal(url.searchParams.get("algoId"), "1000");
      data = [
        buy,
        { ...buy, ordId: "201", state: "canceled", fee: "0.1", feeCcy: "USDT", uTime: "", cTime: String(time + 3) },
        { ...buy, ordId: "200", state: "live" },
        { ...buy, ordId: "199", feeCcy: "OKB" },
        { ...buy, ordId: "198", instId: "SOL-USDT" },
        { ...buy, ordId: "197", instId: "SOL-USDT", side: "sell", uTime: String(time + 1) },
        { ...buy, ordId: "196", instId: "USDC-USDT" },
      ];
    } else if (path === "lending-history") {
      const symbol = url.searchParams.get("ccy");
      assert.ok(symbol === "BTC" || symbol === "SOL" || symbol === "USDC");
      data = symbol !== "BTC" ? [{ ccy: symbol, earnings: "1", ts: String(time) }] : [
        { ccy: "BTC", amt: "0.01", earnings: "0.000000000001", rate: "0.0499", ts: String(time + 7) },
        { ccy: "BTC", amt: "0.01", earnings: "0", rate: "0.0001", ts: String(time + 7) },
        { ccy: "BTC", amt: "0.01", earnings: "0", rate: "0.0001", ts: String(time) },
      ];
    } else if (path === "balances") data = [{ ccy: "BTC", bal: "0.000000000001" }, { ccy: "ETH", bal: "0.01" }];
    else if (path === "tickers") data = [{ instId: "BTC-USDT", last: "50000" }, { instId: "ETH-USDT", last: "50" }];
    return { code: "0", data };
  };
  const result = await fetchOkxSyncData({
    ...exchange, passphrase, accountId: "demo", costSymbols: ["BTC", "SOL"], earnSymbols: ["USDC"],
    costSinceBySymbol: { BTC: time + 60_000, SOL: time + dayMs + 1 }, minValueUsd: "1",
  }, transport);
  assert.deepEqual(calls, [
    "orders-algo-pending", "orders-algo-history", "orders-algo-history:next", "sub-orders",
    "lending-history", "lending-history", "lending-history",
    "balances", "balance", "balance", "orders-active", "tickers",
  ]);
  assert.deepEqual(result.costEvents, [
    { symbol: "BTC", at: new Date(time).toISOString(), quantity: "0.00001999", amount: "1", sourceId: "okx:recurring:demo:1000:202" },
    { symbol: "BTC", at: new Date(time + 3).toISOString(), quantity: "0.00002", amount: "0.9", sourceId: "okx:recurring:demo:1000:201" },
  ]);
  assert.deepEqual(result.earnYields, [{
    symbol: "BTC", at: new Date(time + 7).toISOString(), quantity: "0.000000000001",
    sourceId: "okx:earn:demo:BTC:" + (time + 7),
  }, {
    symbol: "USDC", at: new Date(time).toISOString(), quantity: "1", sourceId: "okx:earn:demo:USDC:" + time,
  }]);
  assert.deepEqual(result.inFlight, ["BTC", "SOL"]);
  assert.deepEqual(result.unpricedFees, ["BTC"]);
  assert.deepEqual(result.holdings, [
    { symbol: "BTC", quantity: "0.000000000001" }, { symbol: "SOL", quantity: "0" }, { symbol: "USDC", quantity: "0" },
  ]);
});

test("OKX rereads a split earnings timestamp and sums it before reducing precision", async () => {
  const hourMs = 3_600_000;
  const time = Date.now() - 100 * hourMs;
  const row = (ts: number, earnings: string, rate = "0.0499") =>
    ({ ccy: "BTC", amt: "0.01", ts: String(ts), earnings, rate });
  const history = [
    ...Array.from({ length: 99 }, (_, i) => row(time + (99 - i) * hourMs, "0")),
    row(time, "0.0000000000016"),
    row(time, "0.0000000000007", "0.0001"),
    row(time - hourMs, "0.000000000003"),
  ];
  const cursors: (string | null)[] = [];
  const { earnYields } = await fetchOkxSyncData({
    ...exchange, passphrase, accountId: "demo", costSymbols: ["BTC"], costSinceBySymbol: { BTC: time },
  }, async (url) => {
    if (!url.pathname.endsWith("/lending-history")) return { code: "0", data: [] };
    const after = url.searchParams.get("after");
    cursors.push(after);
    const limit = Number(url.searchParams.get("limit"));
    return { code: "0", data: history.filter(({ ts }) => after === null || Number(ts) < Number(after)).slice(0, limit) };
  });
  assert.deepEqual(cursors, [null, String(time + 1)]);
  assert.deepEqual(earnYields, [
    { symbol: "BTC", at: new Date(time).toISOString(), quantity: "0.000000000002", sourceId: "okx:earn:demo:BTC:" + time },
    { symbol: "BTC", at: new Date(time - hourMs).toISOString(), quantity: "0.000000000003", sourceId: "okx:earn:demo:BTC:" + (time - hourMs) },
  ]);
});

test("OKX recovers ETH earnings across jittered hours and falls back across transfers or gaps", async () => {
  const hour = 3_600_000;
  const time = Math.floor(Date.now() / hour) * hour - 101 * hour;
  const small = time - hour + 64_000;
  const split = time + 38_000;
  const later = time + hour + 155_000;
  const row = (ts: number, amt: string, earnings = "0.00000005") =>
    ({ ccy: "ETH", ts: String(ts), amt, earnings });
  const history = [
    ...Array.from({ length: 98 }, (_, i) => row(time + (99 - i) * hour + 33_000, "0.0090534353091582", "0")),
    row(later, "0.0090533753091582"), // Exactly one 8-place unit above the reported earnings.
    row(split, "0.0090533136352887", "0.00000004"),
    row(split, "0.0090533136352887", "0.00000001"),
    row(small, "0.0090533086352887", "0"),
    row(time - 3 * hour, "0.0090532566352887"), // The missing hour prevents using small's principal.
    row(time - 4 * hour, "0.0090532046352887", "0.00000004"),
    row(time - 4 * hour, "0.00001", "0.00000001"), // Two different principal values: ambiguous.
  ];
  const cursors: (string | null)[] = [];
  const { earnYields } = await fetchOkxSyncData({
    ...exchange, passphrase, accountId: "demo", costSymbols: ["ETH"], costSinceBySymbol: { ETH: time },
  }, async (url) => {
    if (!url.pathname.endsWith("/lending-history")) return { code: "0", data: [] };
    const after = url.searchParams.get("after");
    cursors.push(after);
    return { code: "0", data: history.filter(({ ts }) => after === null || Number(ts) < Number(after)).slice(0, 100) };
  });
  assert.deepEqual(cursors, [null, String(split + 1)]);
  const truncation = { reported: "0.00000005", tiers: 2 };
  assert.deepEqual(earnYields.map(({ at, quantity, truncation }) => [Date.parse(at), quantity, truncation]), [
    [later, "0.00000005", undefined], [split, "0.000000061673", truncation], [small, "0.000000005", undefined],
    [time - 3 * hour, "0.00000005", undefined], [time - 4 * hour, "0.00000005", truncation],
  ]);
});

test("OKX stops when a full earnings page cannot advance past its timestamp", async () => {
  const time = Date.now() - 3_600_000;
  const row = { ccy: "BTC", earnings: "0.000000000001", ts: String(time) };
  let pages = 0;
  await assert.rejects(fetchOkxSyncData({
    ...exchange, passphrase, accountId: "demo", costSymbols: ["BTC"], costSinceBySymbol: { BTC: time },
  }, async (url) => {
    if (!url.pathname.endsWith("/lending-history")) return { code: "0", data: [] };
    assert.ok(++pages <= 2);
    return { code: "0", data: Array(100).fill(row) };
  }), { message: "OKX 成本记录分页未推进" });
  assert.equal(pages, 2);
});

test("OKX still rejects repeated recurring plan and suborder IDs", async () => {
  const plan = { algoId: "1", recurringList: [{ ccy: "BTC" }] };
  const order = { ordId: "1", instId: "BTC-USDT", side: "sell" };
  for (const duplicate of ["algoId", "ordId"]) {
    await assert.rejects(fetchOkxSyncData({
      ...exchange, passphrase, accountId: "demo", costSymbols: ["BTC"], costSinceBySymbol: { BTC: Date.now() },
    }, async (url) => {
      if (url.pathname.endsWith("/orders-algo-pending")) return { code: "0", data: duplicate === "algoId" ? [plan, plan] : [plan] };
      if (url.pathname.endsWith("/sub-orders")) return { code: "0", data: [order, order] };
      return { code: "0", data: [] };
    }), { message: "OKX 成本记录分页未推进" });
  }
});

test("tracked CLI sync fails closed on a suborder or earnings API error", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-cost-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "config.json"), JSON.stringify({
    selfos: { endpoint: "https://selfos.invalid", deviceId, deviceName: "CLI", credential },
    accounts: [{ ...exchange, id: "okx", provider: "okx", passphrase, enabled: true, walletName: "OKX", trackCostSymbols: ["BTC"] }],
  }), { mode: 0o600 });
  for (const failing of ["sub-orders", "lending-history"]) {
    const calls: string[] = [];
    const transport: typeof httpJson = async (url, options) => {
      const path = url.pathname.split("/").at(-1)!;
      calls.push(path);
      if (url.origin === "https://selfos.invalid") {
        assert.equal(options?.headers?.authorization, "Bearer " + credential);
        const {identity,...lookup}=JSON.parse(options!.body!);
        assert.match(identity,/^[a-f0-9]{64}$/);
        assert.deepEqual(lookup, {
          connectorId: "okx:okx", walletName: "OKX", category: "crypto", holdings: [], dryRun: true, zeroMissing: false, costTrackedSymbols: ["BTC"],
        });
        return { costReconciliation: [{ symbol: "BTC", costBasisAt: new Date().toISOString() }] };
      }
      if (path === failing) return { code: "50000", data: [] };
      if (path === "orders-algo-pending") return { code: "0", data: [{ algoId: "1", recurringList: [{ ccy: "BTC" }] }] };
      return { code: "0", data: [] };
    };
    const errors: string[] = [];
    assert.equal(await runTreasuryCli(["sync", "--home", dir], assert.fail, (line) => errors.push(line), transport), 1);
    assert.match(errors[0], /50000/);
    assert.deepEqual(calls, ["sync-balances", "orders-algo-pending", "orders-algo-history", "sub-orders",
      ...(failing === "lending-history" ? ["lending-history"] : [])]);
  }
});

test("tracked CLI with no valid basis reads only balances and keeps tracked dust and zeroes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-no-basis-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "config.json"), JSON.stringify({
    selfos: { endpoint: "https://selfos.invalid", deviceId, deviceName: "CLI", credential },
    accounts: [{ ...exchange, id: "demo", provider: "okx", passphrase, enabled: true, walletName: "OKX",
      trackCostSymbols: ["BTC", "ETH"], minValueUsd: "1" }],
  }), { mode: 0o600 });
  let posts = 0;
  const transport: typeof httpJson = async (url, options) => {
    if (url.origin === "https://selfos.invalid") {
      const payload = JSON.parse(options!.body!);
      assert.equal(payload.connectorId, "okx:demo");
      assert.deepEqual(payload.costTrackedSymbols, ["BTC", "ETH"]);
      if (++posts === 1) {
        assert.equal(payload.dryRun, true);
        return { costReconciliation: [{ symbol: "BTC" }, { symbol: "ETH", costBasisAt: "invalid" }] };
      }
      assert.deepEqual(payload.holdings, [{ symbol: "BTC", quantity: "0.000000000001" }, { symbol: "ETH", quantity: "0" }]);
      assert.deepEqual([payload.costEvents, payload.earnYields], [[], []]);
      return { dryRun: false, wallet: { id: deviceId, name: "OKX", created: false }, applied: [], skipped: [], createdAssets: [] };
    }
    assert.match(url.pathname, /\/(balances|balance|orders-active)$/);
    return { code: "0", data: url.pathname.endsWith("/balances") ? [{ ccy: "BTC", bal: "0.000000000001" }] : [] };
  };
  assert.equal(await runTreasuryCli(["sync", "--home", dir], () => {}, assert.fail, transport), 0);
  assert.equal(posts, 2);
});

test("OKX earn-only CLI keeps tracked balances and reads 31 days of hourly earnings without recurring orders", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selfos-treasury-earn-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const account = { ...exchange, id: "okx", provider: "okx", passphrase, enabled: true, walletName: "OKX",
    trackEarnSymbols: [" usdt ", "USDC"], minValueUsd: "1" };
  const configure = (overrides: object = {}) => writeFile(join(dir, "config.json"), JSON.stringify({
    selfos: { endpoint: "https://selfos.invalid", deviceId, deviceName: "CLI", credential },
    accounts: [{ ...account, ...overrides }],
  }), { mode: 0o600 });
  const args = ["sync", "--home", dir];
  for (const [overrides, error] of [
    [{ trackEarnSymbols: ["BTC"] }, /trackEarnSymbols.*仅允许稳定币/],
    [{ trackCostSymbols: ["USDT"] }, /trackEarnSymbols.*trackCostSymbols.*不能重叠/],
    [{ provider: "binance" }, /trackEarnSymbols.*仅适用于 OKX/],
  ] as const) {
    await configure(overrides);
    const errors: string[] = [];
    assert.equal(await runTreasuryCli(args, assert.fail, (line) => errors.push(line),
      async () => assert.fail("invalid config made a request")), 1);
    assert.match(errors[0], error);
  }

  await configure();
  const hour = 3_600_000;
  const cutoff = Date.now() - 31 * 24 * hour;
  const rawEarn = (ts: number, earnings: string) => ({ ccy: "USDT", ts: String(ts), earnings });
  const queried: string[] = [];
  let posts = 0;
  const transport: typeof httpJson = async (url, options) => {
    if (url.origin === "https://selfos.invalid") {
      posts++;
      const payload = JSON.parse(options!.body!);
      assert.deepEqual([payload.dryRun, payload.zeroMissing, payload.minDeltaCny], [false, true, "1"]);
      assert.deepEqual(payload.holdings, [{ symbol: "USDT", quantity: "0.004" }, { symbol: "USDC", quantity: "0" }]);
      for (const field of ["costTrackedSymbols", "costEvents", "costUnverifiedSymbols"])
        assert.equal(Object.hasOwn(payload, field), false);
      const earn = (time: number, quantity: string) => ({
        symbol: "USDT", at: new Date(time).toISOString(), quantity, sourceId: "okx:earn:okx:USDT:" + time,
      });
      assert.deepEqual(payload.earnYields, [
        { ...earn(cutoff + 2 * hour, "0.004"), truncation: { reported: "0.004", tiers: 2 } },
        earn(cutoff + hour, "0.002"),
      ]);
      return { dryRun: false, wallet: { id: deviceId, name: "OKX", created: false }, applied: [], skipped: [], createdAssets: [] };
    }
    const path = url.pathname.split("/").at(-1);
    if (path === "lending-history") {
      const symbol = url.searchParams.get("ccy")!;
      queried.push(symbol);
      return { code: "0", data: symbol === "USDT" ? [
        rawEarn(cutoff + 2 * hour, "0.001"), rawEarn(cutoff + 2 * hour, "0.003"),
        rawEarn(cutoff + hour, "0.002"), rawEarn(cutoff - hour, "1"),
      ] : [] };
    }
    assert.match(url.pathname, /\/(balances|balance|orders-active|tickers)$/);
    const data = path === "balances" ? [{ ccy: "USDT", bal: "0.004" }, { ccy: "BTC", bal: "0.00001" }]
      : path === "tickers" ? [{ instId: "BTC-USDT", last: "10000" }] : [];
    return { code: "0", data };
  };
  assert.equal(await runTreasuryCli(args, () => {}, assert.fail, transport), 0);
  assert.deepEqual(queried, ["USDT", "USDC"]);
  assert.equal(posts, 1);
});

test("scoped OKX reconciliation includes zero tiers, pairs internal movements, and flags unsupported bills", async () => {
  const time=Date.now()-3600000;
  const from=new Date(time-60000).toISOString();
  const base={ccy:"BTC",ts:String(time)};
  const collect=(type:string)=>fetchOkxSyncData({
    ...exchange,passphrase,accountId:"demo",costSymbols:["BTC"],costSinceBySymbol:{BTC:Date.parse(from)},auditFrom:{BTC:from},
  },async url=>{
    const path=url.pathname;
    const data =
      path.endsWith("/lending-history") ? [{...base,earnings:"0.00000005",amt:"0.001"},{...base,earnings:"0",amt:"0.003"}] :
      path.endsWith("/savings/balance") ? [{ccy:"BTC",amt:"0.002",earnings:"0.00000006"}] :
      path.endsWith("/asset/bills") ? [{...base,type,billId:"1",balChg:"-0.001"},{...base,type:"130",billId:"2",balChg:"0.001"}] :
      path.endsWith("/bills-archive") ? [{...base,billId:"3",type:"1",from:"18",to:"6",balChg:"-0.001"}] : [];
    return {code:"0",data};
  });
  const collected=await collect("75");
  assert.deepEqual(collected.earnYields,[]);
  assert.deepEqual(collected.earnChecks,[{symbol:"BTC",from,firstAt:new Date(time).toISOString(),savings:"0.002",cumulative:"0.00000006",
    tiers:2,reported:"0.00000005",subscribed:"0.001",traded:"0"}]);
  const external=await collect("72");
  assert.equal(external.earnChecks[0].incomplete,true);
  assert.deepEqual(external.holdings,collected.holdings);
});

test("a managed CLI timer checks wallet grant first and never falls back to pairing after revocation",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"selfos-managed-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const walletId=randomUUID();
  const collectorCredential=["tc1",deviceId,walletId,"a".repeat(64)].join(".");
  await writeFile(join(dir,"config.json"),JSON.stringify({
    selfos:{endpoint:"https://selfos.invalid",deviceId,deviceName:"CLI",credential},
    accounts:[{apiKey:exchange.apiKey,secretKey:exchange.secretKey,passphrase,provider:"okx",walletName:"demo",id:"demo",
      walletId,collectorCredential,enabled:true}],
  }),{mode:0o600});
  const calls:string[]=[],out:string[]=[];
  assert.equal(await cli(["sync","--home",dir],s=>out.push(s),s=>out.push(s),async(url,options)=>{
    calls.push(url.pathname);
    assert.equal(options?.headers?.authorization,"Bearer "+collectorCredential);
    assert.deepEqual(JSON.parse(options!.body!),{action:"check",walletId});
    throw new HttpStatusError(401);
  }),1);
  assert.deepEqual(calls,["/v1/treasury/connections"]);
  assert.ok(!out.join("").includes(collectorCredential));
});
