-- "Ny stemme": a voice a person made by hand is logged to
-- voice_name_corrections with what the typed name became ("custom", "known",
-- "existing") and the page's first OCR lines (lib/voice-create.ts).
ALTER TABLE "voice_name_corrections" ADD COLUMN IF NOT EXISTS "created_as" text;
ALTER TABLE "voice_name_corrections" ADD COLUMN IF NOT EXISTS "page_text" text;
