-- The check before a Styreportalen upload, kept on the set so it survives the
-- page that started it (app/_components/sync-check-model.ts).
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_sync_check" jsonb;
