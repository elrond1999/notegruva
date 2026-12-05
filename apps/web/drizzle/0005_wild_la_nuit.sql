ALTER TABLE "note_sets" ALTER COLUMN "pipeline_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "note_sets" ALTER COLUMN "pipeline_status" SET DEFAULT 'file_processing'::text;--> statement-breakpoint
DROP TYPE "public"."note_set_pipeline_status";--> statement-breakpoint
CREATE TYPE "public"."note_set_pipeline_status" AS ENUM('file_processing', 'deduping', 'analyzing', 'storing', 'done', 'failed');--> statement-breakpoint
ALTER TABLE "note_sets" ALTER COLUMN "pipeline_status" SET DEFAULT 'file_processing'::"public"."note_set_pipeline_status";--> statement-breakpoint
ALTER TABLE "note_sets" ALTER COLUMN "pipeline_status" SET DATA TYPE "public"."note_set_pipeline_status" USING "pipeline_status"::"public"."note_set_pipeline_status";--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "ignored_at" timestamp with time zone;