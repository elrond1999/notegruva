-- The set another edition of the same song was split from (lib/edition-split.ts;
-- docs/spec/batch-ingestion.md, *Two editions of one song*). The boot-time sync
-- (src/instrumentation.ts) does the same.
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "edition_of_note_set_id" text REFERENCES "note_sets"("id") ON DELETE SET NULL;
