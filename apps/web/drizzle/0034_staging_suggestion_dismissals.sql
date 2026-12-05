-- "Ikke her" on a suggestion that an unsorted page may belong to a note set
-- (lib/staging-suggestions.ts): that page is not suggested for that set again.
CREATE TABLE IF NOT EXISTS "staging_suggestion_dismissals" (
	"file_id" text NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
	"note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
	"org_id" text NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("file_id", "note_set_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staging_suggestion_dismissals_org_idx" ON "staging_suggestion_dismissals" USING btree ("org_id");
