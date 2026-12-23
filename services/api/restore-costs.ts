/** Offline operator tool. Never register this operation as a client route. */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs, isDeepStrictEqual } from "node:util";
import { createPool, normalize, PostgresStore, SyncService } from "../../modules/kernel/server.ts";
import { parseDecimal } from "../../modules/treasury/index.ts";
import { maxBatchCommands, type BatchMember, type CommandBatch } from "../../packages/contracts/command-batch.ts";
import { spec } from "../../packages/contracts/schema.ts";
import { treasuryCostSourcePattern, treasuryEarnSourcePattern } from "../../packages/contracts/treasury-sync.ts";
import { composeRules } from "./compose.ts";
import { costEntryId } from "./treasury-sync.ts";

export async function restoreCosts(sync: SyncService, owner: string, backup: unknown, commit = false) {
  if (!backup || typeof backup !== "object" || !("format" in backup) || backup.format !== "personal-council-next" ||
      !("version" in backup) || backup.version !== 1 || !("entities" in backup) || !Array.isArray(backup.entities))
    throw new Error("INVALID_BACKUP");
  const snapshot = await sync.readLive(owner, ["wallet", "asset", "walletEntry"]);
  const live = new Map(snapshot.rows.map(row => [row.id, row]));
  const accounted = new Set<string>();
  const commands: BatchMember[] = [];
  const now = new Date().toISOString();
  let unchanged = 0;
  for (const row of backup.entities) {
    if (row?.type !== "walletEntry" || row.deleted === true || row.data?.costSourceId === undefined) continue;
    const data = normalize(spec("walletEntry"), row.data);
    const source = String(data.costSourceId);
    const id = costEntryId(owner, source);
    const asset = live.get(String(data.assetId));
    const wallet = live.get(String(data.walletId));
    const time = Date.parse(String(data.at));
    const validSource = data.costKind === "buy" ? new RegExp(treasuryCostSourcePattern).test(source)
      : data.costKind === "yield" && new RegExp(treasuryEarnSourcePattern).test(source) &&
        source.endsWith(":" + String(asset?.data.symbol).trim().toUpperCase() + ":" + time);
    if (row.deleted !== false || !validSource || id !== row.id || accounted.has(id) ||
        wallet?.type !== "wallet" || wallet.data.category !== "crypto" ||
        asset?.type !== "asset" || asset.data.kind !== "crypto" ||
        data.mode !== "delta" || data.quantity !== "0" || time > Date.parse(now) ||
        (parseDecimal(String(data.costQuantity)) ?? 0n) <= 0n ||
        (parseDecimal(String(data.costAmount)) ?? -1n) < 0n ||
        (data.costKind === "yield" && parseDecimal(String(data.costAmount)) !== 0n))
      throw new Error("INVALID_COST_BACKUP");
    accounted.add(id);
    const current = live.get(id);
    if (current) {
      if (current.type !== "walletEntry" || !isDeepStrictEqual(current.data, data)) throw new Error("COST_RESTORE_CONFLICT");
      unchanged++;
      continue;
    }
    commands.push({ entityType: "walletEntry", entityId: id, action: "put", data, baseVersion: 0, occurredAt: now });
  }
  if (commit && commands.length) {
    const batches: CommandBatch[] = [];
    for (let i = 0; i < commands.length; i += maxBatchCommands)
      batches.push({ operationId: randomUUID(), commands: commands.slice(i, i + maxBatchCommands) });
    await sync.executePlannedBatches(owner, "restore-costs", batches, snapshot.state);
  }
  return { commit, additions: commands.length, unchanged };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { owner: { type: "string" }, file: { type: "string" }, commit: { type: "boolean" } } });
  if (!values.owner || !values.file || !process.env.DATABASE_URL) throw new Error("Require --owner, --file and DATABASE_URL");
  const backup = JSON.parse(await readFile(values.file, "utf8"));
  const pool = createPool(process.env.DATABASE_URL);
  try {
    console.log(await restoreCosts(new SyncService(new PostgresStore(pool), composeRules()), values.owner, backup, values.commit));
  } finally { await pool.end(); }
}
