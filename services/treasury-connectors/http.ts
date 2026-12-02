import http from "node:http";
import https from "node:https";
import { isIP, type Socket } from "node:net";
import tls from "node:tls";

export const environmentProxy = () =>
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;

export class HttpStatusError extends Error {
  readonly status: number;
  readonly fromProxy: boolean;
  constructor(status: number, fromProxy = false) {
    super("HTTP " + status);
    this.status = status;
    this.fromProxy = fromProxy;
  }
}

function hostnameOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "");
}

/** Credentials use HTTPS, with plain HTTP available for a local loopback instance. */
export function endpointOrigin(value: string) {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error("API 地址无效"); }
  const host = hostnameOf(url);
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error("API 地址须为 HTTPS 源地址，本机回环地址可使用 HTTP");
  return url.origin;
}

function connect(proxy: string, target: URL, signal: AbortSignal): Promise<Socket> {
  let url: URL;
  let authorization: string | undefined;
  try {
    url = new URL(proxy);
    if (url.protocol !== "http:" || url.pathname !== "/" || url.search || url.hash) throw new Error();
    if (url.username || url.password) {
      const credentials = decodeURIComponent(url.username) + ":" + decodeURIComponent(url.password);
      authorization = "Basic " + Buffer.from(credentials).toString("base64");
    }
  } catch {
    throw new Error("代理地址须为 HTTP CONNECT 代理，例如 http://127.0.0.1:7890");
  }
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  const authority = target.hostname + ":" + port;
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: hostnameOf(url), port: url.port || 80, method: "CONNECT", path: authority,
      agent: false, signal,
      headers: { host: authority, ...(authorization ? { "proxy-authorization": authorization } : {}) },
    });
    req.once("connect", (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new HttpStatusError(response.statusCode ?? 502, true));
        return;
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.once("error", reject);
    req.end();
  });
}

type RequestOptions = {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  proxy?: string;
  timeoutMs?: number;
};

/** One deadline includes proxy connection, TLS and body. Upstream responses and URLs never enter errors. */
export async function httpJson(url: URL, options: RequestOptions = {}): Promise<unknown> {
  let socket: Socket | undefined;
  let agent: http.Agent | undefined;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  const secure = url.protocol === "https:";
  try {
    if (options.proxy) {
      socket = await connect(options.proxy, url, signal);
      const tunnel = socket;
      const hostname = hostnameOf(url);
      agent = secure ? new https.Agent() : new http.Agent();
      agent.createConnection = () => secure
        ? tls.connect({
          socket: tunnel, servername: isIP(hostname) ? undefined : hostname,
          rejectUnauthorized: true,
          checkServerIdentity: (_host, cert) => tls.checkServerIdentity(hostname, cert),
        })
        : tunnel;
    }

    return await new Promise((resolve, reject) => {
      const req = (secure ? https : http).request(url, {
        method: options.method ?? "GET", headers: {
          ...options.headers,
          ...(options.body === undefined ? {} : { "content-length": String(Buffer.byteLength(options.body)) }),
        },
        agent: agent ?? false, signal,
      }, (res) => {
        const status = res.statusCode ?? 502;
        if (status < 200 || status >= 300) {
          res.destroy();
          reject(new HttpStatusError(status));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 4 * 1024 * 1024) {
            res.destroy();
            reject(new Error("Response too large"));
          } else {
            chunks.push(chunk);
          }
        });
        res.once("error", reject);
        res.once("end", () => {
          try {
            const body = Buffer.concat(chunks).toString("utf8");
            resolve(body.trim() ? JSON.parse(body) : null);
          } catch { reject(new Error("Invalid JSON response")); }
        });
      });
      req.once("error", reject);
      req.end(options.body);
    });
  } catch (error) {
    if (error instanceof HttpStatusError) throw error;
    if (signal.aborted) throw new Error("网络请求超时");
    throw new Error("网络请求失败，请检查 API 地址、TLS 证书及代理");
  } finally {
    agent?.destroy();
    socket?.destroy();
  }
}
