CREATE TYPE "public"."assignment_source" AS ENUM('auto', 'manual');--> statement-breakpoint
CREATE TYPE "public"."page_category" AS ENUM('overview', 'instrument', 'cover');--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "page_category" "page_category";--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "page_category_source" "assignment_source";--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "assigned_instrument" jsonb;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "assigned_instrument_source" "assignment_source";--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "expected_instruments" jsonb;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "cover_file_id" text;
