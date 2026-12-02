import { setTimeout } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Caller, SyncService } from "../../modules/kernel/server.ts";
import { planTreasurySync, treasurySyncQuoteIds, treasurySyncRows } from "../../modules/treasury/index.ts";
import { maxBatchCommands, type BatchMember, type CommandBatch } from "../../packages/contracts/command-batch.ts";
import type { TreasurySyncRequest } from "../../packages/contracts/treasury-sync.ts";
import type { QuoteService } from "./quotes.ts";

const types = ["wallet", "asset", "walletEntry", "assetPrice"] as const;

/** Cap quote latency independently of the number of symbols. Explicit and recorded prices still work on timeout. */
async function getPrices(service: QuoteService | undefined, ids: string[]) {
  const prices = new Map<string, string>();
  if (!service || !ids.length) return prices;
  const timeout = new AbortController();
  try {
    const result = await Promise.race([
      service.quotes(ids),
      setTimeout(2_000, undefined, { signal: timeout.signal }),
    ]);
    for (const [id, quote] of Object.entries(result?.quotes ?? {})) prices.set(id, quote.priceCNY);
  } catch {
    // Quote availability does not prevent quantity reconciliation.
  } finally {
    timeout.abort();
  }
  return prices;
}

export async function syncTreasuryBalances(
  sync: SyncService, caller: Caller, request: TreasurySyncRequest, quotes?: QuoteService,
) {
  const now = new Date().toISOString();
  const { owner, device } = caller;
  const snapshot = await sync.readLive(owner, types);
  const rows = treasurySyncRows(snapshot.rows);
  const prices = await getPrices(quotes, treasurySyncQuoteIds(request, rows));
  const ids = Array.from({ length: 2 + 2 * (request.holdings?.length ?? 0) + rows.assets.length }, () => randomUUID());
  const { response, writes } = planTreasurySync({ request, rows, now, ids, quotes: prices });
  if (response.dryRun || !writes.length) return response;

  const batches: CommandBatch[] = [];
  const commands = writes.map(({ id, type, data }): BatchMember => ({
    entityId: id, entityType: type, action: "put", baseVersion: 0, data, occurredAt: now,
  }));
  for (let start = 0; start < commands.length; start += maxBatchCommands) {
    batches.push({ operationId: randomUUID(), commands: commands.slice(start, start + maxBatchCommands) });
  }
  const revision = await sync.executePlannedBatches(owner, device, batches, snapshot.state);
  return { ...response, revision };
}
