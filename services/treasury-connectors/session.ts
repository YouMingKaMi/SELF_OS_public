import {
  treasurySyncPath,
  type TreasurySyncRequest,
  type TreasurySyncResponse,
} from "../../packages/contracts/treasury-sync.ts";
import {
  connectionsPath,
  type ConnectionAction,
  type ConnectionReport,
} from "../../packages/contracts/treasury-connections.ts";
import { prepareConnection, type Settings } from "./managed.ts";
import { httpJson, endpointOrigin, HttpStatusError } from "./http.ts";

type Job = {
  endpoint: string;
  automatic: boolean;
  cookie?: string;
  localState?: "local_paused" | "resuming";
  settings: Settings & { collectorCredential?: string };
  approved?: Awaited<ReturnType<typeof prepareConnection>>;
};

// The paired session is used only during interactive setup. Never fall back to it on a timer.
export async function runSession(
  { endpoint, automatic, settings, cookie, approved, localState }: Job,
  request = httpJson,
) {
  if (localState !== undefined && (!automatic || !["local_paused", "resuming"].includes(localState)))
    throw Error("本机状态无效");
  const origin = endpointOrigin(endpoint);
  const { walletId, collectorCredential } = settings;
  if (!origin.startsWith("https://")) throw Error("请在 HTTPS 站点完成设备配对");
  if (automatic && (!walletId || !collectorCredential || approved || cookie))
    throw Error("请先在本机重新确认采集授权");
  if (!automatic && (!cookie || !settings.interval)) throw Error("请先完成设备配对并选择检查间隔");
  const headers: Record<string, string> = { "content-type": "application/json", "x-council-request": "1" };
  if (automatic) headers.authorization = "Bearer " + collectorCredential;
  else headers.cookie = "council_device=" + cookie;
  const send = (path: string, body: TreasurySyncRequest | ConnectionAction) =>
    request(new URL(path, origin), { method: "POST", timeoutMs: 30000, headers, body: JSON.stringify(body) });
  let version: number | undefined;
  if (automatic && walletId) {
    const check = (await send(connectionsPath, { action: "check", walletId })) as { version: number };
    if (!Number.isSafeInteger(check.version)) throw Error("请更新国库同步服务");
    version = check.version;
    if (localState) {
      await send(connectionsPath, { action: "report", walletId, version, code: localState });
      return { reported: localState };
    }
  }
  let fault: ConnectionReport = "unavailable";
  const post = async (body: TreasurySyncRequest) =>
    (await send(treasurySyncPath, body)) as TreasurySyncResponse;
  try {
    const preview =
      approved ??
      (await prepareConnection(
        { ...settings, interval: automatic ? undefined : settings.interval },
        post,
        request,
      ));
    if (!automatic && !approved) return preview;
    if (approved && !(Math.abs(Date.now() - Date.parse(preview.payload.at!)) < 600000))
      throw Error("预览已超过十分钟，请重新获取余额");
    if (automatic && preview.needsReview) {
      fault = "review";
      throw Error("余额大幅变化、绑定或成本需复核，请手动预览");
    }
    const result = await post(preview.payload);
    if (result.dryRun || !result.wallet?.id || (!automatic && !result.collectorCredential))
      throw Error("同步未确认，请重新预览");
    return {
      walletId: result.wallet.id,
      collectorCredential: result.collectorCredential,
      spotThrough: preview.spotThrough,
      summary: "已核对 · 更新 " + result.applied.length + " 项 · 未变 " + result.skipped.length + " 项",
    };
  } catch (error) {
    if (automatic && walletId && version) {
      if (
        (error instanceof HttpStatusError && error.status === 401) ||
        (error instanceof Error && error.message.includes("仅允许读取"))
      )
        fault = "exchange_auth";
      // Never report raw text. A newer success or a handover invalidates this attempt.
      await send(connectionsPath, { action: "report", walletId, version, code: fault }).catch(() => {});
    }
    throw error;
  }
}
