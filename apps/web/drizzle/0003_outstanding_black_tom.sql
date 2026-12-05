ALTER TYPE "public"."note_set_pipeline_status" ADD VALUE 'parsing' BEFORE 'merging';--> statement-breakpoint
ALTER TYPE "public"."note_set_pipeline_status" ADD VALUE 'validating' BEFORE 'storing';