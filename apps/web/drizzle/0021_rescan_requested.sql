ALTER TABLE "files" ADD COLUMN "rescan_requested_at" timestamp with time zone;
ALTER TABLE "files" ADD COLUMN "rescan_requested_by" text;
CREATE INDEX "files_rescan_requested_idx" ON "files" ("rescan_requested_at");
