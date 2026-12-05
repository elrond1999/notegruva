ALTER TABLE "note_sets" ADD COLUMN "split_suggestion" jsonb;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "split_suggestion_dismissed_at" timestamp with time zone;
