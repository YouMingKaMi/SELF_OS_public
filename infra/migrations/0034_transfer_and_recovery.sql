-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE preparation_checklists ADD COLUMN "archived" boolean;
ALTER TABLE treasury_wallets ADD COLUMN "sync_earn_from" timestamptz;
ALTER TABLE treasury_wallets ADD COLUMN "sync_gap_at" timestamptz;
ALTER TABLE treasury_entries ADD COLUMN "transfer_peer_id" text;
