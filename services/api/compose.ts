import { guardedParents, referenceFields } from "../../packages/contracts/trash-order.ts";
import type { Reader, Rules } from "../../modules/kernel/index.ts";
import {
  IdentityService,
  PostgresIdentityStore,
  nodeSecrets,
  PostgresStore,
  SyncService,
  createPool,
  migrate,
} from "../../modules/kernel/server.ts";
import { schema, type AnyEntity, type EntityType } from "../../packages/contracts/entities.ts";
import { calendarRules } from "../../modules/calendar/index.ts";
import { LunarMonth } from "lunar-typescript";
import { rules as documents } from "../../modules/documents/index.ts";
import { rules as finance } from "../../modules/finance/index.ts";
import { rules as focus } from "../../modules/focus/index.ts";
import { rules as habits } from "../../modules/habits/index.ts";
import { rules as metrics } from "../../modules/metrics/index.ts";
import { rules as practice } from "../../modules/practice/index.ts";
import { rules as storage } from "../../modules/storage/index.ts";
import { rules as sprint } from "../../modules/sprint/index.ts";
import { rules as tasks } from "../../modules/tasks/index.ts";
import { treasuryRules } from "../../modules/treasury/index.ts";
import { rules as workspace } from "../../modules/workspace/index.ts";
import { PostgresWeChatPayStatusStore } from "./wechat-pay-status.ts";

/** module name → the rules it contributes. Modules without server rules are absent. */
const modules: Record<string, Rules> = {
  calendar: calendarRules((year, month, day) => {
    try {
      const lunarMonth = LunarMonth.fromYm(year, month);
      return !!lunarMonth && day <= lunarMonth.getDayCount();
    } catch {
      return false;
    }
  }),
  documents,
  finance,
  focus,
  habits,
  metrics,
  practice,
  storage,
  sprint,
  tasks,
  treasury: treasuryRules,
  workspace,
};

/** Composition root: the only place that knows every module. */
export function composeRules(): Rules {
  const all: Rules = {};
  for (const [module, rules] of Object.entries(modules))
    for (const type of Object.keys(rules) as EntityType[]) {
      if (schema[type].module !== module)
        throw new Error(`${module} may not attach rules to ${type}`);
      Object.assign(all, { [type]: rules[type] });
    }
  for (const target of guardedParents) {
    const incoming = referenceFields.filter((ref) => ref.target === target);
    const existing = all[target]?.checkDelete;
    const guard: Rules[typeof target] = {
      async checkDelete(row: AnyEntity, reader: Reader) {
        await existing?.(row as never, reader);
        if (target === "domain" && await reader.count("sprint", { contains: { domains: row.id } }))
          throw new Error("REFERENCED_BY_LIVE_RECORD:sprint");
        for (const { source, field } of incoming)
          if (await reader.count(source, { eq: { [field]: row.id } }))
            throw new Error("REFERENCED_BY_LIVE_RECORD:" + source);
      },
    };
    Object.assign(all, { [target]: { ...all[target], ...guard } });
  }
  return all;
}

export async function compose(databaseUrl?: string) {
  const pool = createPool(databaseUrl);
  await migrate(pool);
  return {
    pool,
    weChatPayStatus: new PostgresWeChatPayStatusStore(pool),
    sync: new SyncService(new PostgresStore(pool), composeRules()),
    identity: new IdentityService(
      new PostgresIdentityStore(pool),
      nodeSecrets,
      () => new Date(),
    ),
  };
}
