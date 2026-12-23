-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE practice_sessions ADD COLUMN "pomodoro_pause_limit" text CHECK ("pomodoro_pause_limit" IN ('enabled', 'expired'));
