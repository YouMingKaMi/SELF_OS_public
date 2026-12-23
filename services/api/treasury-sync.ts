import { setTimeout } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import type { Caller, SyncService } from "../../modules/kernel/server.ts";
import {
  parseDecimal,
  planTreasurySync,
  treasurySyncQuoteIds,
  treasurySyncRows,
} from "../../modules/treasury/index.ts";
import {
  maxBatchCommands,
  type BatchMember,
  type CommandBatch,
} from "../../packages/contracts/command-batch.ts";
import type { TreasurySyncRequest } from "../../packages/contracts/treasury-sync.ts";
import { collectorId, issueGrant, type Grant } from "./treasury-connections.ts";
import type { QuoteService } from "./quotes.ts";

// UUID v5, scoped to the owner so two accounts with the same provider IDs stay independent.
const costNamespace = Buffer.from("780f36aa3944446db678e8d359d723bd", "hex");
export function costEntryId(owner: string, sourceId: string) {
  const hash = createHash("sha1")
    .update(costNamespace)
    .update(JSON.stringify([owner, sourceId]))
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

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
  sync: SyncService,
  caller: Caller,
  request: TreasurySyncRequest,
  quotes?: QuoteService,
  grant?: Grant,
) {
  const now = new Date().toISOString();
  const { owner, device } = caller;
  const snapshot = await sync.readLive(owner, types);
  const rows = treasurySyncRows(snapshot.rows);
  const collector = collectorId(caller);
  const lookup = request.dryRun && request.zeroMissing === false && request.holdings?.length === 0;
  if (
    request.connection &&
    (!request.identity ||
      !request.connectorId ||
      !request.at ||
      Date.now() - Date.parse(request.at) > 600000 ||
      request.zeroMissing === false ||
      request.filteredSymbols?.length)
  )
    throw Error("INVALID_FIELD:connection");
  if (grant) {
    const w = rows.wallets.find((w) => w.id === grant.walletId)?.data;
    const allowed = new Set(w?.syncScope ?? []);
    if (
      !w ||
      w.syncGrant !== grant.hash ||
      w.syncCollector !== collector ||
      request.walletId !== grant.walletId ||
      request.connection ||
      !request.identity ||
      request.identity !== w.syncIdentity ||
      request.connectorId !== w.syncAccount ||
      request.filteredSymbols?.length ||
      request.filteredBalances?.length ||
      request.holdings?.some((h) => h.priceCny !== undefined || h.quoteId !== undefined) ||
      request.costTrackedSymbols?.some((s) => !allowed.has("cost:" + s) && !allowed.has("spot:" + s)) ||
      request.costEvents?.some(
        (e) => !allowed.has((e.sourceId.includes(":spot:") ? "spot:" : "cost:") + e.symbol),
      ) ||
      request.earnChecks?.some((e) => !allowed.has("cost:" + e.symbol) || !allowed.has("spot:" + e.symbol)) ||
      request.earnYields?.some((e) => !allowed.has("earn:" + e.symbol)) ||
      (!lookup &&
        (!request.at ||
          Date.now() - Date.parse(request.at) > 600000 ||
          request.zeroMissing === false ||
          JSON.stringify(request.tracking ?? []) !== JSON.stringify(w.syncScope ?? [])))
    )
      throw Error("COLLECTOR_SCOPE");
  }
  const prices = await getPrices(quotes, treasurySyncQuoteIds(request, rows));
  const ids = Array.from(
    {
      length:
        2 +
        2 * (request.holdings?.length ?? 0) +
        rows.assets.length +
        (request.filteredBalances?.length ?? 0),
    },
    () => randomUUID(),
  );
  const { response, writes } = planTreasurySync({
    collector,
    request,
    rows,
    now,
    ids,
    quotes: prices,
    costId: (source) => costEntryId(owner, source),
  });
  const wallet = rows.wallets.find((w) => w.id === response.wallet.id);
  if (wallet?.data.syncGrant && !grant && !request.connection && !lookup)
    throw Error(wallet.data.syncGrant === "revoked" ? "COLLECTOR_DISCONNECTED" : "COLLECTOR_SCOPE");
  if (request.connection && response.wallet.category !== "crypto") throw Error("WALLET_CATEGORY_MISMATCH");
  if (request.identity) {
    // Bind confirmation to the reviewed payload and ledger revisions, not transient generated IDs.
    const { dryRun, previewHash, ...payload } = request;
    const versions = snapshot.rows.map((r) => r.type + ":" + r.id + ":" + r.version).sort();
    const canonical = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(canonical)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
            )
          : v;
    const hash = createHash("sha256")
      .update(
        JSON.stringify([
          owner,
          collector,
          canonical(payload),
          versions,
          response.applied.map((r) => [r.symbol, r.previous, r.after]),
          response.skipped.map((r) => [r.symbol, r.reason]),
        ]),
      )
      .digest("hex");
    const risky =
      !!request.connection ||
      (!!request.costUnverifiedSymbols?.length && !!grant) ||
      !wallet?.data.syncIdentity ||
      wallet.data.syncCollector !== collector ||
      response.applied.some((r) => {
        const prior = parseDecimal(r.previous ?? "0") ?? 0n;
        const next = parseDecimal(r.after) ?? 0n;
        return r.zeroed || (prior > 0n && (next * 2n <= prior || next >= prior * 2n));
      });
    if (dryRun) {
      response.previewHash = hash;
      response.needsReview = risky;
    } else if (grant && (risky || !previewHash)) throw Error("COLLECTOR_SCOPE");
    else if ((previewHash || risky) && previewHash !== hash) throw new Error("STALE_SYNC_PLAN");
  }
  // Automated jobs only need the matching symbols' import boundaries, never cross-wallet totals.
  if (grant && response.costReconciliation) {
    if (lookup)
      response.collectorBasis = response.costReconciliation.map(
        ({ symbol, assetId, costBasisAt, earnFrom, currency }) => ({ symbol, assetId, costBasisAt, earnFrom, currency }),
      );
    delete response.costReconciliation;
  }
  if (response.dryRun) return response;
  if (request.connection || grant) {
    const issued = request.connection && issueGrant(caller, response.wallet.id, await sync.state(owner));
    if (issued) response.collectorCredential = issued.token;
    const fields = {
      syncHealth: "ok",
      syncAttemptAt: now,
      syncSuccessAt: now,
      ...(issued && request.connection
        ? {
            syncGrant: issued.hash,
            syncSuffix: request.connection.suffix,
            syncMinutes: request.connection.minutes,
          }
        : {}),
    };
    const update = writes.find((w) => w.type === "wallet" && w.id === response.wallet.id);
    if (update) Object.assign(update.data, fields);
    else if (wallet)
      writes.unshift({ type: "wallet", id: wallet.id, baseVersion: wallet.version, data: fields });
  }
  if (!writes.length) return response;

  const batches: CommandBatch[] = [];
  const commands = writes.map((write): BatchMember => ({
    entityId: write.id,
    entityType: write.type,
    data: write.data,
    occurredAt: now,
    action: "baseVersion" in write ? "patch" : "put",
    baseVersion: "baseVersion" in write ? write.baseVersion : 0,
  }));
  for (let start = 0; start < commands.length; start += maxBatchCommands) {
    batches.push({ operationId: randomUUID(), commands: commands.slice(start, start + maxBatchCommands) });
  }
  const revision = await sync.executePlannedBatches(owner, device, batches, snapshot.state);
  return { ...response, revision };
}
