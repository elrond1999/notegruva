/**
 * Reads the band's library for "Velg stemme"'s other voices (usual-voices.ts):
 * every voice a page of the org is on, with how many sets have it. One query
 * over the org's instrument pages; hidden versions and ignored pages do not
 * count.
 */
import { sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import { usualVoicesFrom, type LibraryVoiceRow, type UsualVoice } from "@/lib/usual-voices"

export async function loadUsualVoices(orgId: string): Promise<UsualVoice[]> {
  const rows = rowsOf<LibraryVoiceRow & { library_sets: number }>(
    await db.execute(sql`
      WITH pages AS (
        SELECT f.note_set_id,
               f.assigned_instrument->>'name' AS name,
               coalesce(f.assigned_instrument->>'key', '') AS key,
               CASE WHEN jsonb_typeof(f.assigned_instrument->'voice') = 'number'
                    THEN (f.assigned_instrument->>'voice')::int ELSE 1 END AS voice,
               f.assigned_instrument->>'clef' AS clef
        FROM files f
        JOIN note_sets n ON n.id = f.note_set_id
        WHERE n.org_id = ${orgId}
          AND f.page_category = 'instrument'
          AND f.duplicate_of_id IS NULL
          AND f.ignored_at IS NULL
          AND f.assigned_instrument->>'name' IS NOT NULL
      )
      SELECT name, key, voice, clef,
             count(DISTINCT note_set_id)::int AS sets,
             (SELECT count(DISTINCT note_set_id) FROM pages)::int AS library_sets
      FROM pages
      GROUP BY name, key, voice, clef
    `),
  )
  return usualVoicesFrom(rows, rows[0]?.library_sets ?? 0)
}
