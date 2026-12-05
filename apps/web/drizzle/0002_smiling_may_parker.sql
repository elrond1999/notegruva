ALTER TYPE "public"."note_set_pipeline_status" ADD VALUE 'deduping' BEFORE 'merging';--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "preview_blob_url" text;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "duplicate_of_id" text;