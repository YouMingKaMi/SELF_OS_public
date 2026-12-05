-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE treasury_assets ADD COLUMN "cost_basis_at" timestamptz;
ALTER TABLE treasury_assets ADD COLUMN "cost_basis_quantity" numeric;
ALTER TABLE treasury_assets ADD COLUMN "cost_basis_amount" numeric;
ALTER TABLE treasury_entries ADD COLUMN "cost_kind" text CHECK ("cost_kind" IN ('buy', 'sell', 'yield'));
ALTER TABLE treasury_entries ADD COLUMN "cost_quantity" numeric;
ALTER TABLE treasury_entries ADD COLUMN "cost_amount" numeric;
ALTER TABLE treasury_entries ADD COLUMN "cost_source_id" text;
