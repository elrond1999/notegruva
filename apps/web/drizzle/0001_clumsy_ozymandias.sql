CREATE TYPE "public"."note_set_pipeline_status" AS ENUM('file_processing', 'merging', 'storing', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."stage_status" AS ENUM('blocked', 'pending', 'processing', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "stage_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"stage" text NOT NULL,
	"file_id" text,
	"note_set_id" text NOT NULL,
	"status" "stage_status" DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "pipeline_status" "note_set_pipeline_status" DEFAULT 'file_processing' NOT NULL;--> statement-breakpoint
ALTER TABLE "stage_runs" ADD CONSTRAINT "stage_runs_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_runs" ADD CONSTRAINT "stage_runs_note_set_id_note_sets_id_fk" FOREIGN KEY ("note_set_id") REFERENCES "public"."note_sets"("id") ON DELETE no action ON UPDATE no action;