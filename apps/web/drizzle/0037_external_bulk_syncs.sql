-- A bulk upload to Styreportalen while it is checked or waits for the
-- director's answer, kept on the server so it survives the page that started
-- it (app/_components/bulk-sync-model.ts). One row per org.
CREATE TABLE IF NOT EXISTS "external_bulk_syncs" (
	"org_id" text PRIMARY KEY NOT NULL,
	"run" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
