-- When a set last got a finished analysis, and which version of a page a member
-- picked with "Bruk denne" (lib/set-draft.ts; docs/spec/processing-pipeline.md,
-- *Re-run entry points*). The boot-time sync (src/instrumentation.ts) does the
-- same.
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "analyzed_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "note_sets" SET "analyzed_at" = "updated_at" WHERE "analyzed_at" IS NULL AND "pipeline_status" = 'done';
--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "version_picked_at" timestamp with time zone;
