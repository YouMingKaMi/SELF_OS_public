-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE sprints ADD COLUMN "closed_day" date;
CREATE INDEX sprints_closed_day_idx ON sprints (owner_id, "closed_day") WHERE NOT deleted;
