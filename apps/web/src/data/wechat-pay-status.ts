import { weChatPayStatusPath, type WeChatPayStatus } from "../../../../packages/contracts/wechat-pay-status.ts";
import { isLocalMode } from "./local-mode.ts";

export type { WeChatPayStatus };

export async function fetchWeChatPayStatus(): Promise<WeChatPayStatus | null> {
  if (isLocalMode()) return null;
  try {
    const response = await fetch(weChatPayStatusPath, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}
