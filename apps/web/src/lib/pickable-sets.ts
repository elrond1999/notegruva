import { db } from "@/db/index";
import { noteSets } from "@/db/schema";
import { and, asc, eq, notInArray, type SQL } from "drizzle-orm";
import type { PickableSet } from "@/app/notesett/_components/note-set-picker";
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets";
import { SYNC_LOCKED_STATUSES } from "@/lib/sync-lock";

/**
 * The org's note sets pages may be moved into: every set except the staging
 * sets that are not note sets yet (lib/staging-sets.ts) and the sets the
 * Styreportalen sync holds (lib/sync-lock.ts). Shared by "Hører til…" and
 * the staging area's suggestions (lib/staging-suggestions.ts).
 */
export function setsThatTakePages(orgId: string): SQL | undefined {
  return and(
    eq(noteSets.orgId, orgId),
    notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId)),
    notInArray(noteSets.externalIngestStatus, [...SYNC_LOCKED_STATUSES]),
  );
}

/** The sets "Hører til…" offers (`setsThatTakePages`). */
export async function listPickableSets(orgId: string): Promise<PickableSet[]> {
  return db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      arranger: noteSets.arranger,
    })
    .from(noteSets)
    .where(setsThatTakePages(orgId))
    .orderBy(asc(noteSets.title));
}
