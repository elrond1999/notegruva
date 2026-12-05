-- How many bytes each org had in remote storage on a day, counted once a day
-- (lib/metrics/storage-usage.ts). `org_id` is empty for blobs of no known page.
CREATE TABLE IF NOT EXISTS "storage_usage" (
	"day" text NOT NULL,
	"org_id" text NOT NULL,
	"bytes" bigint NOT NULL,
	PRIMARY KEY ("day", "org_id")
);
