-- Bridge health is protocol state, outside the synchronised entity schema.
ALTER TABLE sync_clock ADD COLUMN restore_generation uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE wechat_pay_status (
  owner_id text PRIMARY KEY,
  device_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'paused', 'error', 'disabled')),
  reason_code text,
  reason text,
  incident_id text,
  occurred_at timestamptz,
  last_ok_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
