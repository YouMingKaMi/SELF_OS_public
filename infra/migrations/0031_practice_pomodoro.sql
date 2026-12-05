-- Generated from packages/contracts/schema.ts. Applied migrations are immutable.
ALTER TABLE practice_sessions ADD COLUMN "timer_mode" text CHECK ("timer_mode" IN ('pomodoro'));
