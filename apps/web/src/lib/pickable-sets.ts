import { db } from "@/db/index";
import { noteSets } from "@/db/schema";
import { and, asc, eq, notInArray, type SQL } from "drizzle-orm";
import { pickableSetLabel, type PickableSet } from "@/app/notesett/_components/note-set-picker-model";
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
  const rows = await db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      arranger: noteSets.arranger,
      createdAt: noteSets.createdAt,
    })
    .from(noteSets)
    .where(setsThatTakePages(orgId))
    .orderBy(asc(noteSets.title), asc(noteSets.createdAt), asc(noteSets.id));

  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const key = pickableSetLabel(row);
    const ids = groups.get(key) ?? [];
    ids.push(row.id);
    groups.set(key, ids);
  }
  const date = new Intl.DateTimeFormat("nb-NO", { dateStyle: "short", timeZone: "Europe/Oslo" });
  return rows.map(({ id, title, arranger, createdAt }) => {
    const siblings = groups.get(pickableSetLabel({ id, title, arranger })) ?? [];
    const index = siblings.indexOf(id);
    return {
      id,
      title,
      arranger,
      ...(siblings.length > 1 ? { versionLabel: `versjon ${index + 1}, lagt til ${date.format(createdAt)}` } : {}),
    };
  });
}
