-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
CREATE TABLE reading_excerpts (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "text" text NOT NULL,
  "source" text,
  "author" text,
  "location" text,
  "thought" text,
  "tags" jsonb,
  "starred" boolean,
  "day" date,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX reading_excerpts_day_idx ON reading_excerpts (owner_id, "day") WHERE NOT deleted;
