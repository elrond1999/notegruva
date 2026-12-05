ALTER TABLE "note_sets" ADD COLUMN "voice_names" jsonb;
CREATE TABLE "voice_name_corrections" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"note_set_id" text NOT NULL,
	"voice_id" text NOT NULL,
	"instrument" jsonb NOT NULL,
	"detected_name" text NOT NULL,
	"overview_raw" text,
	"previous_name" text NOT NULL,
	"new_name" text,
	"changed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX "voice_name_corrections_created_at_idx" ON "voice_name_corrections" USING btree ("created_at");
