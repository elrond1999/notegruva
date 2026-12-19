-- Two voices of a set that stray pages are compared with by music, and what
-- the sweep has left to do for them (lib/music-reference.ts; docs/spec,
-- *Matching by music*).
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "music_reference" jsonb;
--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "music_reference_step" text;
