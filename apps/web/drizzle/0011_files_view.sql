ALTER TABLE "files" ADD COLUMN "batch_document_id" text;--> statement-breakpoint
CREATE INDEX "files_batch_document_idx" ON "files" USING btree ("batch_document_id");--> statement-breakpoint
ALTER TABLE "note_sets" ADD COLUMN "last_opened_at" timestamp with time zone;
