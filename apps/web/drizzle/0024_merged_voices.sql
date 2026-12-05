ALTER TABLE "note_sets" ADD COLUMN "merged_voices" jsonb;
ALTER TABLE "voice_name_corrections" ADD COLUMN "merged_into" text;
