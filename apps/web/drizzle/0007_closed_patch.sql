CREATE TYPE "public"."email_delivery_status" AS ENUM('accepted', 'rejected_unknown_address', 'rejected_sender', 'rejected_no_attachments', 'failed');--> statement-breakpoint
CREATE TABLE "org_inboxes" (
	"org_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "org_inboxes_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "email_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text,
	"to_address" text NOT NULL,
	"from_address" text NOT NULL,
	"subject" text,
	"message_id" text,
	"status" "email_delivery_status" NOT NULL,
	"reason" text,
	"note_set_id" text,
	"attachment_count" integer DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "email_deliveries_org_idx" ON "email_deliveries" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "email_deliveries_received_at_idx" ON "email_deliveries" USING btree ("received_at");
