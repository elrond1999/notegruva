-- The voice rename log stores no member identity (docs/spec.md, *Data model*).
-- Clear the emails older versions wrote. syncSchema runs the same at every boot.
-- The column is dropped later, once no running machine can still write it.
UPDATE "voice_name_corrections" SET "changed_by" = NULL WHERE "changed_by" IS NOT NULL;
