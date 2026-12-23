-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE treasury_wallets ADD COLUMN "sync_identity" text;
ALTER TABLE treasury_wallets ADD COLUMN "sync_scope" jsonb;
