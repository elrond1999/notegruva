CREATE TABLE IF NOT EXISTS "note_exports" (
  "id" text PRIMARY KEY,
  "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
  "org_id" text NOT NULL,
  "format" text NOT NULL,
  "part" text,
  "revision" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "blob_id" text,
  "expires_at" timestamptz NOT NULL
);
