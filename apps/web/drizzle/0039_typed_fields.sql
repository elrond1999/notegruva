-- Which of the title and credits a member typed, so a re-analysis leaves them
-- alone (lib/typed-metadata.ts). The boot-time sync (src/instrumentation.ts)
-- also marks fields typed before the column existed.
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "typed_fields" jsonb;
