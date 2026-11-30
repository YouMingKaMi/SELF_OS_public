-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE practice_sessions ADD COLUMN "focus_id" uuid;
ALTER TABLE practice_progress ADD COLUMN "focus_id" uuid;
ALTER TABLE tasks ADD COLUMN "focus_id" uuid;
ALTER TABLE achievements ADD COLUMN "auto_source" text CHECK ("auto_source" IN ('manual', 'habit_streak', 'habit_days', 'habit_sum', 'focus_hours', 'focus_done'));
ALTER TABLE achievements ADD COLUMN "source_habit_id" uuid;
ALTER TABLE achievements ADD COLUMN "source_focus_id" uuid;
CREATE TABLE focus_items (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "title" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('short', 'long')),
  "status" text NOT NULL CHECK ("status" IN ('active', 'paused', 'completed', 'archived')),
  "order" double precision,
  "summary" text,
  "next_action" text,
  "target_date" date,
  "acceptance_criteria" text,
  "acceptance_items" jsonb,
  "acceptance_ids" jsonb,
  "checked_acceptance_ids" jsonb,
  "completed_at" date,
  "cadence_period" text CHECK ("cadence_period" IN ('week', 'month')),
  "cadence_target" double precision,
  "cadence_unit" text CHECK ("cadence_unit" IN ('times', 'minutes', 'value')),
  "domain_id" uuid,
  "activity_id" uuid,
  "habit_ids" jsonb,
  "achievement_ids" jsonb,
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE practice_sessions ADD CONSTRAINT practice_sessions_focus_id_fk FOREIGN KEY (owner_id, "focus_id") REFERENCES focus_items(owner_id, id);
CREATE INDEX practice_sessions_focus_id_idx ON practice_sessions (owner_id, "focus_id") WHERE NOT deleted;
ALTER TABLE practice_progress ADD CONSTRAINT practice_progress_focus_id_fk FOREIGN KEY (owner_id, "focus_id") REFERENCES focus_items(owner_id, id);
CREATE INDEX practice_progress_focus_id_idx ON practice_progress (owner_id, "focus_id") WHERE NOT deleted;
ALTER TABLE tasks ADD CONSTRAINT tasks_focus_id_fk FOREIGN KEY (owner_id, "focus_id") REFERENCES focus_items(owner_id, id);
CREATE INDEX tasks_focus_id_idx ON tasks (owner_id, "focus_id") WHERE NOT deleted;
ALTER TABLE achievements ADD CONSTRAINT achievements_source_habit_id_fk FOREIGN KEY (owner_id, "source_habit_id") REFERENCES habit_definitions(owner_id, id);
ALTER TABLE achievements ADD CONSTRAINT achievements_source_focus_id_fk FOREIGN KEY (owner_id, "source_focus_id") REFERENCES focus_items(owner_id, id);
CREATE INDEX achievements_source_habit_id_idx ON achievements (owner_id, "source_habit_id") WHERE NOT deleted;
CREATE INDEX achievements_source_focus_id_idx ON achievements (owner_id, "source_focus_id") WHERE NOT deleted;
ALTER TABLE focus_items ADD CONSTRAINT focus_items_domain_id_fk FOREIGN KEY (owner_id, "domain_id") REFERENCES practice_domains(owner_id, id);
ALTER TABLE focus_items ADD CONSTRAINT focus_items_activity_id_fk FOREIGN KEY (owner_id, "activity_id") REFERENCES practice_activities(owner_id, id);
CREATE INDEX focus_items_target_date_idx ON focus_items (owner_id, "target_date") WHERE NOT deleted;
CREATE INDEX focus_items_completed_at_idx ON focus_items (owner_id, "completed_at") WHERE NOT deleted;
CREATE INDEX focus_items_domain_id_idx ON focus_items (owner_id, "domain_id") WHERE NOT deleted;
CREATE INDEX focus_items_activity_id_idx ON focus_items (owner_id, "activity_id") WHERE NOT deleted;
