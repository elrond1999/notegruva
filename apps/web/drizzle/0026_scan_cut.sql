ALTER TABLE "files" ADD COLUMN "scan_cut" jsonb;
ALTER TABLE "ingest_batches" ADD COLUMN "scan_cut_warned_at" timestamp with time zone;
