export const weChatPayStatusPath = "/v1/wechat-pay/status";
export const weChatPayReportedStatuses = ["active", "paused", "error", "disabled"] as const;
export const weChatPayStatuses = ["unconfigured", ...weChatPayReportedStatuses] as const;
export const weChatPayReasonCodes = [
  "restore_paused", "cursor_mismatch", "connection_expired", "source_error", "payment_conflict", "sync_error",
] as const;

type HealthFields = {
  reasonCode?: typeof weChatPayReasonCodes[number];
  reason?: string;
  incidentId?: string;
  occurredAt?: string;
  lastOkAt?: string;
};
export type WeChatPayStatusReport = HealthFields & { status: typeof weChatPayReportedStatuses[number] };
export type WeChatPayStatus = HealthFields & { status: typeof weChatPayStatuses[number]; updatedAt?: string };

const timestamp = { type: "string", format: "date-time" } as const;
const properties = {
  reasonCode: { type: "string", enum: weChatPayReasonCodes },
  reason: { type: "string", minLength: 1, maxLength: 200 },
  incidentId: { type: "string", minLength: 1, maxLength: 128 },
  occurredAt: timestamp,
  lastOkAt: timestamp,
} as const;
const base = { type: "object", additionalProperties: false, required: ["status"] } as const;

export const weChatPayStatusReportSchema = {
  ...base,
  properties: { ...properties, status: { type: "string", enum: weChatPayReportedStatuses } },
  if: { properties: { status: { enum: ["paused", "error"] } } },
  then: { required: ["reasonCode", "reason", "incidentId", "occurredAt"] },
} as const;
export const weChatPayStatusSchema = {
  ...base,
  properties: { ...properties, status: { type: "string", enum: weChatPayStatuses }, updatedAt: timestamp },
} as const;

// Fastify can coerce primitives and singleton arrays before JSON Schema validation.
export function hasWeChatPayStatusJsonTypes(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every((field) => typeof field === "string");
}
