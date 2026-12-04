import type pg from "pg";
import type { Caller } from "../../modules/kernel/server.ts";
import type { WeChatPayStatus, WeChatPayStatusReport } from "../../packages/contracts/wechat-pay-status.ts";

export type WeChatPayStatusStore = {
  read(owner: string): Promise<WeChatPayStatus>;
  write(caller: Caller, report: WeChatPayStatusReport): Promise<WeChatPayStatus>;
};

type StatusRow = {
  device_id: string;
  status: WeChatPayStatusReport["status"];
  reason_code: NonNullable<WeChatPayStatus["reasonCode"]> | null;
  reason: string | null;
  incident_id: string | null;
  occurred_at: Date | null;
  last_ok_at: Date | null;
  updated_at: Date;
  revoked_at?: Date | null;
};

function view(row: StatusRow): WeChatPayStatus {
  const common = {
    lastOkAt: row.last_ok_at?.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
  if (row.status !== "disabled" && row.revoked_at) {
    const revokedAt = row.revoked_at.toISOString();
    return {
      ...common, status: "error", reasonCode: "connection_expired",
      reason: "Mac 微信记账连接已失效，请重新配对。",
      incidentId: `revoked:${row.device_id}:${revokedAt}`, occurredAt: revokedAt,
    };
  }
  return {
    ...common, status: row.status, reasonCode: row.reason_code ?? undefined,
    reason: row.reason ?? undefined, incidentId: row.incident_id ?? undefined,
    occurredAt: row.occurred_at?.toISOString(),
  };
}

export class PostgresWeChatPayStatusStore implements WeChatPayStatusStore {
  private readonly pool: pg.Pool;
  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async read(owner: string): Promise<WeChatPayStatus> {
    const { rows: [row] } = await this.pool.query<StatusRow>(`
      SELECT s.*, d.revoked_at
        FROM wechat_pay_status s
        LEFT JOIN identity_devices d ON d.id::text = s.device_id AND d.owner_id = s.owner_id
        WHERE s.owner_id = $1`, [owner]);
    return row ? view(row) : { status: "unconfigured" };
  }

  async write({ owner, device }: Caller, report: WeChatPayStatusReport): Promise<WeChatPayStatus> {
    const { rows: [row] } = await this.pool.query<StatusRow>(`
      INSERT INTO wechat_pay_status (owner_id, device_id, status, reason_code, reason, incident_id, occurred_at, last_ok_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (owner_id) DO UPDATE SET
          device_id = EXCLUDED.device_id, status = EXCLUDED.status, reason_code = EXCLUDED.reason_code,
          reason = EXCLUDED.reason, incident_id = EXCLUDED.incident_id, occurred_at = EXCLUDED.occurred_at,
          last_ok_at = EXCLUDED.last_ok_at, updated_at = now()
        RETURNING *`, [owner, device, report.status, report.reasonCode, report.reason, report.incidentId,
      report.occurredAt, report.lastOkAt]);
    return view(row);
  }
}
