CREATE TABLE IF NOT EXISTS studio_versions (
 id text PRIMARY KEY,
 set_id text NOT NULL REFERENCES note_sets(id) ON DELETE CASCADE,
 voice text NOT NULL,
 name text NOT NULL,
 source text NOT NULL,
 pages jsonb NOT NULL DEFAULT '[]',
 status text NOT NULL DEFAULT 'ready',
 reason text,
 bars integer,
 progress integer NOT NULL DEFAULT 0,
 cost double precision,
 details jsonb NOT NULL DEFAULT '[]',
 xml text,
 approved boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 touched_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS studio_set ON studio_versions(set_id, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS studio_pending ON studio_versions(set_id,voice) WHERE status IN ('queued','reading');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS studio_selected ON studio_versions(set_id,voice) WHERE approved;
