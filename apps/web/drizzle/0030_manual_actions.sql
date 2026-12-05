-- Every manual action on a note set or its pages (lib/manual-actions.ts):
-- what was changed, what it was before, and what the pipeline had read.
CREATE TABLE IF NOT EXISTS "manual_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"note_set_id" text NOT NULL,
	"action" text NOT NULL,
	"file_ids" jsonb,
	"before" jsonb,
	"after" jsonb,
	"machine" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manual_actions_created_at_idx" ON "manual_actions" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manual_actions_note_set_idx" ON "manual_actions" USING btree ("note_set_id");
