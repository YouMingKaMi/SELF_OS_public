import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Caller, IdentityService, SyncService } from "../../modules/kernel/server.ts";
import type { Entity } from "../../packages/contracts/entities.ts";
import type { SyncDatasetState } from "../../packages/contracts/snapshot.ts";
import {
  reportCodes,
  type ConnectionAction,
  type TreasuryConnection,
  type TreasuryConnectionsResponse,
} from "../../packages/contracts/treasury-connections.ts";

const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const collectorId = ({ owner, device }: Caller) => digest(owner, device);
export type Grant = { walletId: string; hash: string };
// Purging unrelated trash rotates the cursor generation. Only an actual database restore ends grants.
const marker = (state: SyncDatasetState) =>
  digest(state.datasetId, state.restoreGeneration ?? state.generation);
const grantHash = (token: string, scope: SyncDatasetState) =>
  marker(scope) + "." + digest(token, marker(scope));

export function issueGrant(caller: Caller, walletId: string, scope: SyncDatasetState) {
  const token = ["tc1", caller.device, walletId, randomBytes(32).toString("hex")].join(".");
  return { token, hash: grantHash(token, scope) };
}

// A grant has no usable parent credential. Restrict routes before resolving a parent.
export async function authenticateGrant(token: string, sync: SyncService, identity: IdentityService) {
  const match = /^tc1\.([a-f0-9-]{36})\.([a-f0-9-]{36})\.[a-f0-9]{64}$/.exec(token);
  if (!match) return;
  const [, device, walletId] = match;
  const caller = await identity.activeDevice(device);
  if (!caller) return;
  const { state, rows } = await sync.readLive(caller.owner, ["wallet"]);
  const row = rows.find((r) => r.id === walletId);
  if (!state || row?.type !== "wallet" || row.data.syncCollector !== collectorId(caller)) return;
  const hash = grantHash(token, await sync.state(caller.owner));
  if (row.data.syncGrant === hash) return { caller, grant: { walletId, hash } };
}

export async function connectionStatus(
  sync: SyncService,
  caller: Caller,
  identity?: IdentityService,
): Promise<TreasuryConnectionsResponse> {
  const { owner } = caller;
  const devices = (await identity?.devices(owner)) ?? [];
  const names = new Map(devices.map((d) => [collectorId({ owner, device: d.id }), d]));
  const { rows } = await sync.readLive(owner, ["wallet"]);
  const self = collectorId(caller);
  const activeMarker = rows.some((r) => r.type === "wallet" && r.data.syncGrant)
    ? marker(await sync.state(owner))
    : "";
  const connections = rows
    .filter((r): r is Entity<"wallet"> => r.type === "wallet" && !!r.data.syncAccount)
    .map(({ id, version, data: w }): TreasuryConnection => {
      const parent = names.get(w.syncCollector ?? "");
      const attempt = w.syncAttemptAt ?? w.syncObservedAt;
      const interval = w.syncMinutes;
      const expected = attempt && interval ? Date.parse(attempt) + interval * 60000 : undefined;
      const success = w.syncSuccessAt ?? w.syncObservedAt;
      const stale = interval && (!success || Date.now() - Date.parse(success) > Math.max(2*interval,45)*60000);
      const issue = reportCodes.find((code) => code === w.syncHealth);
      const state =
        w.syncGrant && !w.syncGrant.startsWith(activeMarker + ".")
          ? "disconnected"
          : w.syncPaused
            ? "paused"
            : identity && w.syncCollector && (!parent || parent.revokedAt)
              ? "device_revoked"
              : !w.syncGrant
                ? "legacy"
                : issue && !(issue === "resuming" && stale)
                  ? issue
                  : stale
                    ? "stale"
                    : "ok";
      return {
        walletId: id,
        version,
        name: w.name,
        provider: w.syncAccount!.split(":")[0],
        suffix: w.syncSuffix,
        state,
        paused: !!w.syncPaused,
        thisDevice: w.syncCollector === self,
        deviceName: parent?.name,
        scope: w.syncScope ?? [],
        pending: w.syncUnverified ?? [],
        intervalMinutes: interval,
        lastAttemptAt: attempt,
        observedAt: w.syncObservedAt,
        lastSuccessAt: w.syncSuccessAt,
        lastResult: w.syncHealth,
        gapAt: w.syncGapAt,
        nextCheckAt:
          expected &&
          expected > Date.now() &&
          !["paused", "local_paused", "disconnected", "device_revoked"].includes(state)
            ? new Date(expected).toISOString()
            : undefined,
      };
    });
  return {
    workspaceId: digest("workspace", owner).slice(0, 12),
    deviceName: names.get(self)?.name ?? caller.kind ?? "device",
    connections,
  };
}

// Use the same transaction boundary and change feed as balance commits.
export async function changeConnection(
  sync: SyncService,
  caller: Caller,
  action: ConnectionAction,
  grant?: Grant,
) {
  const { owner, device } = caller;
  if (grant && (grant.walletId !== action.walletId || action.action === "disconnect"))
    throw Error("COLLECTOR_SCOPE");
  const { state, rows } = await sync.readLive(owner, ["wallet"]);
  const row = rows.find((r) => r.id === action.walletId);
  if (row?.type !== "wallet" || !row.data.syncAccount) throw Error("WALLET_NOT_FOUND");
  const now = new Date().toISOString();
  if (action.action === "disconnect") {
    if (grant) throw Error("COLLECTOR_SCOPE");
    if (row.version !== action.version) throw Error("STALE_SYNC_PLAN");
    if (!row.data.syncIdentity) throw Error("LEGACY_COLLECTOR");
  } else {
    if (
      !grant ||
      grant.walletId !== row.id ||
      row.data.syncGrant !== grant.hash ||
      row.data.syncCollector !== collectorId(caller)
    )
      throw Error("COLLECTOR_SCOPE");
    if (row.data.syncPaused) throw Error("COLLECTOR_PAUSED");
    if (action.action === "check") return { version: row.version };
    if (row.version !== action.version) throw Error("STALE_SYNC_PLAN");
  }
  const data =
    action.action === "disconnect"
      ? { syncGrant: "revoked" }
      : action.code === "local_paused" || action.code === "resuming"
        ? { syncHealth: action.code }
        : { syncAttemptAt: now, syncHealth: action.code };
  const revision = await sync.executePlannedBatches(
    owner,
    device,
    [
      {
        operationId: randomUUID(),
        commands: [
          {
            entityType: "wallet",
            entityId: row.id,
            baseVersion: row.version,
            action: "patch",
            occurredAt: now,
            data,
          },
        ],
      },
    ],
    state,
  );
  return { revision };
}
