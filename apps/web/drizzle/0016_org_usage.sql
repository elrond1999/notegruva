CREATE TABLE IF NOT EXISTS "org_usage" (
	"org_id" text PRIMARY KEY,
	"note_sets_created" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
