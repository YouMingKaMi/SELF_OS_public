-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE sprints ADD COLUMN "close_basis" text;
ALTER TABLE sprint_nodes ADD COLUMN "completed_on" date;
ALTER TABLE sprint_entries ADD COLUMN "recorded_unit" text;
CREATE INDEX sprint_nodes_completed_on_idx ON sprint_nodes (owner_id, "completed_on") WHERE NOT deleted;
