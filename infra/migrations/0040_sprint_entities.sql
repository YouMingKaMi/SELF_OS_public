-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
CREATE TABLE sprints (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "name" text NOT NULL,
  "goal" text NOT NULL,
  "why" text,
  "start_day" date NOT NULL,
  "end_day" date NOT NULL,
  "status" text NOT NULL CHECK ("status" IN ('active', 'completed', 'archived')),
  "domains" jsonb,
  "result" text,
  "order" double precision,
  PRIMARY KEY (owner_id, id)
);
CREATE TABLE sprint_lines (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "sprint_id" uuid NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('main', 'quantity')),
  "title" text NOT NULL,
  "short" text,
  "domain_id" uuid,
  "unit" text,
  "total" double precision,
  "daily" double precision,
  "weight" double precision,
  "order" integer,
  "milestone_values" jsonb,
  "milestone_labels" jsonb,
  PRIMARY KEY (owner_id, id)
);
CREATE TABLE sprint_stages (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "line_id" uuid NOT NULL,
  "title" text NOT NULL,
  "note" text,
  "order" integer,
  PRIMARY KEY (owner_id, id)
);
CREATE TABLE sprint_nodes (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "stage_id" uuid NOT NULL,
  "title" text NOT NULL,
  "meta" text,
  "plan_day" integer,
  "completed_day" integer,
  "order" integer,
  PRIMARY KEY (owner_id, id)
);
CREATE TABLE sprint_entries (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  "line_id" uuid NOT NULL,
  "day" date NOT NULL,
  "amount" double precision,
  "note" text,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX sprints_start_day_idx ON sprints (owner_id, "start_day") WHERE NOT deleted;
CREATE INDEX sprints_end_day_idx ON sprints (owner_id, "end_day") WHERE NOT deleted;
ALTER TABLE sprint_lines ADD CONSTRAINT sprint_lines_sprint_id_fk FOREIGN KEY (owner_id, "sprint_id") REFERENCES sprints(owner_id, id);
ALTER TABLE sprint_lines ADD CONSTRAINT sprint_lines_domain_id_fk FOREIGN KEY (owner_id, "domain_id") REFERENCES practice_domains(owner_id, id);
CREATE INDEX sprint_lines_sprint_id_idx ON sprint_lines (owner_id, "sprint_id") WHERE NOT deleted;
CREATE INDEX sprint_lines_domain_id_idx ON sprint_lines (owner_id, "domain_id") WHERE NOT deleted;
ALTER TABLE sprint_stages ADD CONSTRAINT sprint_stages_line_id_fk FOREIGN KEY (owner_id, "line_id") REFERENCES sprint_lines(owner_id, id);
CREATE INDEX sprint_stages_line_id_idx ON sprint_stages (owner_id, "line_id") WHERE NOT deleted;
ALTER TABLE sprint_nodes ADD CONSTRAINT sprint_nodes_stage_id_fk FOREIGN KEY (owner_id, "stage_id") REFERENCES sprint_stages(owner_id, id);
CREATE INDEX sprint_nodes_stage_id_idx ON sprint_nodes (owner_id, "stage_id") WHERE NOT deleted;
ALTER TABLE sprint_entries ADD CONSTRAINT sprint_entries_line_id_fk FOREIGN KEY (owner_id, "line_id") REFERENCES sprint_lines(owner_id, id);
CREATE INDEX sprint_entries_line_id_idx ON sprint_entries (owner_id, "line_id") WHERE NOT deleted;
CREATE INDEX sprint_entries_day_idx ON sprint_entries (owner_id, "day") WHERE NOT deleted;
