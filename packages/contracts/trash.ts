import { entityTypes, type EntityType } from "./entities.ts";
import { syncScopeProperties, type SyncState } from "./snapshot.ts";

export type PurgeTrashTarget = { entityType: EntityType; entityId: string };
export type PurgeTrashRequest = { all?: boolean; items?: PurgeTrashTarget[] };
export type PurgeTrashSkipped = PurgeTrashTarget & { reason: string };
export type PurgeTrashResponse = {
  purged: number;
  skipped: PurgeTrashSkipped[];
  purgedItems: PurgeTrashTarget[];
  state?: SyncState;
};

export const maxPurgeTrashItems = 500;
const targetProperties = {
  entityType: { type: "string", enum: entityTypes },
  entityId: { type: "string", format: "uuid" },
} as const;
const purgeTrashTargetSchema = {
  type: "object",
  required: ["entityType", "entityId"],
  additionalProperties: false,
  properties: targetProperties,
} as const;

export const purgeTrashRequestSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    all: { type: "boolean" },
    items: {
      type: "array", minItems: 1, maxItems: maxPurgeTrashItems, items: purgeTrashTargetSchema,
    },
  },
  oneOf: [
    { required: ["all"], properties: { all: { const: true } }, not: { required: ["items"] } },
    { required: ["items"], properties: { all: { const: false } } },
  ],
} as const;

export const purgeTrashResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["purged", "skipped", "purgedItems"],
  properties: {
    purged: { type: "integer", minimum: 0 },
    skipped: {
      type: "array",
      items: {
        ...purgeTrashTargetSchema,
        required: [...purgeTrashTargetSchema.required, "reason"],
        properties: { ...targetProperties, reason: { type: "string" } },
      },
    },
    purgedItems: { type: "array", items: purgeTrashTargetSchema },
    state: {
      type: "object", additionalProperties: false,
      required: ["datasetId", "generation", "watermark", "scopeRequired"],
      properties: {
        ...syncScopeProperties,
        watermark: { type: "string", pattern: "^[0-9]{1,18}$" },
        scopeRequired: { type: "boolean" },
      },
    },
  },
} as const;
