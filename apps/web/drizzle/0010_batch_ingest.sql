CREATE TABLE "sftp_accounts" (
	"org_id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "sftp_accounts_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TYPE "public"."ingest_batch_status" AS ENUM('open', 'closed', 'grouped');--> statement-breakpoint
CREATE TABLE "ingest_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"channel" text DEFAULT 'sftp' NOT NULL,
	"title_hint" text,
	"outcome" jsonb,
	"status" "ingest_batch_status" DEFAULT 'open' NOT NULL,
	"quiet_at" timestamp with time zone NOT NULL,
	"staging_note_set_id" text NOT NULL,
	"closed_at" timestamp with time zone,
	"grouped_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ingest_batches_org_idx" ON "ingest_batches" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ingest_batches_one_open_sftp_per_org" ON "ingest_batches" ("org_id") WHERE "status" = 'open' AND "channel" = 'sftp';--> statement-breakpoint
CREATE TABLE "ingest_batch_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"name" text NOT NULL,
	"size" integer DEFAULT 0 NOT NULL,
	"sort_start" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ingest_batch_documents_batch_idx" ON "ingest_batch_documents" USING btree ("batch_id");--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "ingest_batch_id" text;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "ingest_title" text;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "review_candidates" jsonb;--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "pages_added_at" timestamp with time zone;
