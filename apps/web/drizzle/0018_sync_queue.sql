ALTER TYPE "external_ingest_status" ADD VALUE IF NOT EXISTS 'queued';--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "external_sync_request" jsonb;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "external_ingest_queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "external_ingest_run_id" text;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "external_ingest_heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "external_ingest_progress" jsonb;
