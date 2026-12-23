export const connectionsPath = "/v1/treasury/connections";
export const reportCodes = ["review", "exchange_auth", "unavailable", "local_paused", "resuming"] as const;
export type ConnectionReport = (typeof reportCodes)[number];
export type TreasuryConnection = {
  walletId: string;
  version: number;
  provider: string;
  name: string;
  deviceName?: string;
  suffix?: string;
  state: "legacy" | "disconnected" | "device_revoked" | "paused" | "stale" | "ok" | ConnectionReport;
  thisDevice: boolean;
  paused: boolean;
  scope: string[];
  pending: string[];
  intervalMinutes?: number;
  observedAt?: string;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  lastResult?: string;
  nextCheckAt?: string;
  gapAt?: string;
};
export type TreasuryConnectionsResponse = {
  workspaceId: string;
  deviceName: string;
  connections: TreasuryConnection[];
};
export type ConnectionAction =
  | { action: "disconnect"; walletId: string; version: number }
  | { action: "check"; walletId: string }
  | { action: "report"; walletId: string; version: number; code: ConnectionReport };

const text = { type: "string" };
const time = { ...text, format: "date-time" };
const walletId = { ...text, format: "uuid" };
const version = { type: "integer", minimum: 1 };
const strings = { type: "array", items: text };
export const connectionActionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    action: { type: "string", enum: ["disconnect", "report", "check"] },
    walletId,
    version,
    code: { type: "string", enum: reportCodes },
  },
  required: ["action", "walletId"],
  oneOf: [
    { properties: { action: { const: "check" } }, maxProperties: 2 },
    { properties: { action: { const: "disconnect" } }, required: ["version"], maxProperties: 3 },
    { properties: { action: { const: "report" } }, required: ["version", "code"] },
  ],
};
export function validConnectionAction(input: unknown): input is ConnectionAction {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const a = input as Record<string, unknown>;
  if (typeof a.walletId !== "string") return false;
  const count = Object.keys(a).length;
  if (a.action === "check") return count === 2;
  if (!Number.isSafeInteger(a.version) || Number(a.version) < 1) return false;
  return a.action === "disconnect"
    ? count === 3
    : a.action === "report" && count === 4 && reportCodes.some((code) => code === a.code);
}
export const connectionsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["workspaceId", "deviceName", "connections"],
  properties: {
    workspaceId: text,
    deviceName: text,
    connections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "walletId",
          "name",
          "version",
          "provider",
          "state",
          "thisDevice",
          "scope",
          "pending",
          "paused",
        ],
        properties: {
          walletId,
          name: text,
          version,
          provider: text,
          suffix: text,
          deviceName: text,
          state: {
            type: "string",
            enum: ["legacy", "disconnected", "device_revoked", "paused", "stale", "ok", ...reportCodes],
          },
          thisDevice: { type: "boolean" },
          paused: { type: "boolean" },
          scope: strings,
          pending: strings,
          lastAttemptAt: time,
          lastSuccessAt: time,
          observedAt: time,
          nextCheckAt: time,
          intervalMinutes: { type: "integer" },
          gapAt: time,
          lastResult: text,
        },
      },
    },
  },
};
