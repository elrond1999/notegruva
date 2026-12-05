/**
 * How many pages a synced note set got after its last upload to the archive,
 * for the "N nye sider etter forrige synkronisering" note on the set's page.
 *
 * Only pages a person has to look at count: ignored pages and duplicates
 * (scan twins of a page the set already had) are left out. A re-scan of a
 * synced song adds mostly duplicates, and counting them made the note say
 * 115 new pages where 2 were new (set 6Spjdm79JVYYfehz3Iy9q, 2026-12-04).
 */

export interface PageForSyncCount {
  createdAt: Date;
  ignoredAt: Date | null;
  duplicateOfId: string | null;
}

export function countNewPagesAfterSync(
  syncedAt: Date | null,
  pagesAddedAt: Date | null,
  pages: readonly PageForSyncCount[],
): number {
  if (syncedAt == null || pagesAddedAt == null || pagesAddedAt <= syncedAt) return 0;
  return pages.filter(
    (p) => p.createdAt > syncedAt && p.ignoredAt == null && p.duplicateOfId == null,
  ).length;
}
