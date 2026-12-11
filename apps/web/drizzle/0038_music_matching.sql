-- Matching by music (lib/omr-jobs.ts, lib/music-pass.ts): the pages the OMR
-- service is to read, and the note set a page's music matched.
CREATE TABLE IF NOT EXISTS "omr_jobs" (
	"file_id" text PRIMARY KEY NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
	"batch_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"claimed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"scored_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "omr_jobs_batch_idx" ON "omr_jobs" USING btree ("batch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "omr_jobs_status_idx" ON "omr_jobs" USING btree ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "music_matches" (
	"file_id" text PRIMARY KEY NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
	"note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
	"org_id" text NOT NULL,
	"score" double precision NOT NULL,
	"next_note_set_id" text REFERENCES "note_sets"("id") ON DELETE SET NULL,
	"next_score" double precision,
	"placed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_matches_org_idx" ON "music_matches" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_matches_note_set_idx" ON "music_matches" USING btree ("note_set_id");
