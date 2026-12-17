-- Pencil strokes on a page as scanned (lib/process-and-store.ts): a clean copy
-- of a page wins over one written on (docs/spec, *Dedupe*).
ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "pencil_marks" integer;
