-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE tasks ADD COLUMN "schedule_duration" integer;
CREATE TABLE calendar_events (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "title" text NOT NULL,
  "all_day" boolean,
  "start_day" date NOT NULL,
  "end_day" date,
  "start_time" text,
  "end_time" text,
  "location" text,
  "note" text,
  "tone" text CHECK ("tone" IN ('default', 'slate', 'sage', 'amber', 'rose')),
  "focus_id" uuid,
  "repeat" text CHECK ("repeat" IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  "repeat_interval" integer,
  "repeat_weekdays" jsonb,
  "repeat_until" date,
  "excluded_days" jsonb,
  "series_id" uuid,
  "occurrence_day" date,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_focus_id_fk FOREIGN KEY (owner_id, "focus_id") REFERENCES focus_items(owner_id, id);
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_series_id_fk FOREIGN KEY (owner_id, "series_id") REFERENCES calendar_events(owner_id, id);
CREATE INDEX calendar_events_start_day_idx ON calendar_events (owner_id, "start_day") WHERE NOT deleted;
CREATE INDEX calendar_events_end_day_idx ON calendar_events (owner_id, "end_day") WHERE NOT deleted;
CREATE INDEX calendar_events_focus_id_idx ON calendar_events (owner_id, "focus_id") WHERE NOT deleted;
CREATE INDEX calendar_events_repeat_until_idx ON calendar_events (owner_id, "repeat_until") WHERE NOT deleted;
CREATE INDEX calendar_events_series_id_idx ON calendar_events (owner_id, "series_id") WHERE NOT deleted;
CREATE INDEX calendar_events_occurrence_day_idx ON calendar_events (owner_id, "occurrence_day") WHERE NOT deleted;
