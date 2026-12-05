ALTER TABLE "note_sets" ADD COLUMN "voice_summary" jsonb;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "approved_by" text;
