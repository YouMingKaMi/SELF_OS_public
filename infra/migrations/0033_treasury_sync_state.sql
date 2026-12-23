-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE treasury_wallets ADD COLUMN "sync_observed_at" timestamptz;
ALTER TABLE treasury_wallets ADD COLUMN "sync_name" text;
ALTER TABLE treasury_wallets ADD COLUMN "sync_account" text;
ALTER TABLE treasury_wallets ADD COLUMN "sync_unverified" jsonb;
