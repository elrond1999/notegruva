-- Pages gathered into a note set by a line of text, for "Angre" (lib/text-gather.ts).
CREATE TABLE IF NOT EXISTS "page_gathers" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL,
  "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
  "texts" jsonb NOT NULL,
  "pages" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "page_gathers_note_set_idx" ON "page_gathers" USING btree ("note_set_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "page_gathers_org_idx" ON "page_gathers" USING btree ("org_id");
