ALTER TYPE "public"."email_delivery_status" ADD VALUE IF NOT EXISTS 'rejected_share_link';--> statement-breakpoint
ALTER TABLE "email_deliveries" ADD COLUMN "share_links" jsonb;
