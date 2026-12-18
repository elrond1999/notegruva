import { db } from "@/db/index";
import { noteSets } from "@/db/schema";
import { and, asc, eq, notInArray, type SQL } from "drizzle-orm";
import { labelColumns, resolveSetLabels } from "./set-labels";
import { type PickableSet } from "@/app/notesett/_components/note-set-picker-model";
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
    .select(labelColumns)
    .from(noteSets)
    .where(setsThatTakePages(orgId))
    .orderBy(asc(noteSets.createdAt), asc(noteSets.id));

  const labels = await resolveSetLabels(orgId, rows);
  const groups = new Map<string, string[]>();
  const key = (title: string | null) => title?.trim().toLowerCase() || "";
  for (const [id, label] of labels) {
    const group = groups.get(key(label.title)) ?? [];
    group.push(id);
    groups.set(key(label.title), group);
  }
  return rows.map(({ id }) => {
    const { title, arranger, detail } = labels.get(id)!;
    const siblings = groups.get(key(title))!;
    return {
      id,
      title,
      arranger,
      ...(siblings.length > 1 ? { versionLabel: `Versjon ${siblings.indexOf(id) + 1} · ${detail}` } : {}),
    };
  }).sort((a, b) => (a.title ?? "").localeCompare(b.title ?? "", "nb"));
}
