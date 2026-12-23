-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE treasury_wallets ADD COLUMN "sync_grant" text;
ALTER TABLE treasury_wallets ADD COLUMN "sync_suffix" text;
ALTER TABLE treasury_wallets ADD COLUMN "sync_minutes" integer;
ALTER TABLE treasury_wallets ADD COLUMN "sync_attempt_at" timestamptz;
ALTER TABLE treasury_wallets ADD COLUMN "sync_success_at" timestamptz;
ALTER TABLE treasury_wallets ADD COLUMN "sync_health" text;
