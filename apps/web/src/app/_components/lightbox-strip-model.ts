/**
 * The pure half of the lightbox's thumbnail strip: which thumbnails it shows,
 * and where the left and right arrows go. Kept apart from lightbox.tsx, which
 * imports server actions, so vitest can prove it.
 */
import type { PageEntry } from "./types";
import { sortPagesInPart } from "@/lib/page-order";
import { sharedVoiceHeading } from "@/lib/voice-heading";
import { voiceNameId } from "@/lib/voice-names";
import { duplicateRoot, type PageVerdict } from "@/lib/page-verdict";

/** One thumbnail in the strip: a page, or a page with its duplicates. */
export interface RenderedItem {
  page: PageEntry;
  groupId: string;
  pageIdxInPages: number;
  /** Ordered variant list with the primary first. Empty when the group has
   *  no duplicates. */
  variants: PageEntry[];
}

export function buildRenderedItems(pages: PageEntry[]): RenderedItem[] {
  const items: RenderedItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const groupId = p.duplicateOfId ?? p.id;
    if (seen.has(groupId)) continue;
    seen.add(groupId);

    const dups = p.duplicates ?? [];
    let variants: PageEntry[] = [];
    let primary: PageEntry = p;
    if (dups.length > 0) {
      const members = [p, ...dups];
      const found = members.find((m) => !m.duplicateOfId);
      if (found) primary = found;
      variants = [primary, ...members.filter((m) => m.id !== primary.id)];
    }
    const primaryIdxInPages = pages.findIndex((pp) => pp.id === primary.id);
    items.push({
      page: primary,
      groupId,
      pageIdxInPages: primaryIdxInPages >= 0 ? primaryIdxInPages : i,
      variants,
    });
  }
  return items;
}

/**
 * Where a left (-1) or right (+1) arrow goes: the place in the page list of
 * the thumbnail shown on that side, or null at the end of the strip.
 *
 * The strip has one thumbnail per duplicate group, but a host's list can hold
 * every scan on its own (the all-files gallery), with a duplicate anywhere in
 * it. So the arrows walk the strip, never the list: the list's next entry can
 * be another scan of this same page, or a thumbnail far away.
 */
export function stripNeighborPageIndex(
  items: readonly RenderedItem[],
  activeItemIdx: number,
  step: -1 | 1,
): number | null {
  if (activeItemIdx < 0) return null;
  return items[activeItemIdx + step]?.pageIdxInPages ?? null;
}

/** Every duplicate pointing straight at its page's root, the shape the strip
 *  and the voice table read: one thumbnail per page, with all its versions. */
export function flattenDuplicateChains<
  T extends { id: string; duplicateOfId?: string | null },
>(pages: readonly T[]): T[] {
  const parents = new Map(pages.map((p) => [p.id, p.duplicateOfId]));
  return pages.map((p) => {
    if (!p.duplicateOfId) return p;
    const root = duplicateRoot(p.id, (id) => parents.get(id));
    return root === p.duplicateOfId ? p : { ...p, duplicateOfId: root };
  });
}

/** Which run of the strip a page belongs to; null when it has no voice. */
export function pageVoiceKey(p: PageEntry): { key: string; label: string } | null {
  if (p.pageCategory === "overview") {
    return { key: "__overview", label: "Oversikt" };
  }
  if (p.pageCategory === "score") {
    return { key: "__score", label: "Partitur" };
  }
  if (p.pageCategory === "cover") {
    return { key: "__cover", label: "Forside" };
  }
  if (p.assignedInstrument) {
    const ai = p.assignedInstrument;
    return {
      key: `inst|${voiceNameId(ai)}`,
      label: sharedVoiceHeading(ai),
    };
  }
  return null;
}

/** All the versions of a thumbnail, the primary first. */
export function itemVersions(item: RenderedItem): PageEntry[] {
  return item.variants.length > 0 ? item.variants : [item.page];
}

/**
 * Which page the voice list ("Flytt til annen stemme…") moves. The voice
 * belongs to the page, so normally it is the version in use, whichever
 * version is on screen. A hidden version (a scan the pipeline linked to the
 * page as a copy) that is shown and not picked for use is moved on its own:
 * the link was wrong, as when page 1 of Trombone 2 was hidden behind page 1
 * of Trombone 1, and the version becomes a page of the voice picked
 * (`updateAssignedInstrument` clears its link).
 */
export function voicePickTarget(
  item: RenderedItem,
  shown: PageEntry,
  shownIsInUse: boolean,
): PageEntry {
  return shown.duplicateOfId != null && !shownIsInUse ? shown : item.page;
}

/**
 * The version of a page that counts in review: the one picked in this sitting,
 * else the set's own, and when that one is ignored the first that is not. An
 * ignored version no longer stands for the page, so the others can still be
 * looked at.
 */
export function usedVersion(
  item: RenderedItem,
  pendingId: string | undefined,
  verdictOf: (page: PageEntry) => PageVerdict | null,
): PageEntry {
  const versions = itemVersions(item);
  const logical = versions.find((v) => v.id === pendingId) ?? item.page;
  if (verdictOf(logical) !== "ignored") return logical;
  return versions.find((v) => verdictOf(v) !== "ignored") ?? logical;
}

/**
 * The version to show when the lightbox lands on `focused`, or when the data
 * under it changed. Landing on a page shows the version in use, landing on
 * one of its other versions shows that one. When the page was on screen
 * already (`shown`), the version on screen stays: a version picked for use
 * becomes the page in the next render, and that must not turn the page.
 */
export function versionOnScreen(
  item: RenderedItem,
  focused: PageEntry,
  shown: { pageId: string; versionId: string } | null,
  usedId: string,
): string {
  if (shown?.pageId === focused.id && itemVersions(item).some((v) => v.id === shown.versionId)) {
    return shown.versionId;
  }
  return focused.id === item.groupId ? usedId : focused.id;
}

/**
 * Every page of a set, in the order the lightbox walks it: cover, overview,
 * the score, the voices as the voice table lists them, then pages in no voice. An ignored page
 * stays at its place in its voice, so ignoring it does not move the strip. Each
 * page is followed by its other versions, so any scan can be opened by its id.
 *
 * `scans` holds every scan, each knowing the rest of its group (`withGroup` in
 * note-set-detail.tsx). `voicePages` is the voice table's order.
 */
export function orderSetPages(
  scans: readonly PageEntry[],
  voicePages: readonly PageEntry[],
): PageEntry[] {
  const byId = new Map(scans.map((p) => [p.id, p]));
  const isPrimary = (p: PageEntry) =>
    !p.duplicateOfId || !byId.has(p.duplicateOfId);
  const primaries = scans.filter(isPrimary);
  const live = primaries.filter((p) => !p.ignoredAt);
  const inCategory = (category: PageEntry["pageCategory"]) =>
    live.filter((p) => p.pageCategory === category);

  const ordered: PageEntry[] = [];
  const seen = new Set<string>();
  const add = (p: PageEntry) => {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    ordered.push(p);
  };
  inCategory("cover").forEach(add);
  inCategory("overview").forEach(add);
  inCategory("score")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .forEach(add);
  for (const v of voicePages) {
    const p = byId.get(v.id);
    if (p && isPrimary(p) && !p.ignoredAt) add(p);
  }
  [...live]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .forEach(add);

  // An ignored page goes where its voice's order puts it: the voice is sorted
  // again with its ignored pages, and each goes in right after the page before
  // it. A voice with no page left in use goes last.
  const ignoredByVoice = new Map<string | null, PageEntry[]>();
  for (const p of primaries.filter((p) => p.ignoredAt)) {
    const key = pageVoiceKey(p)?.key ?? null;
    ignoredByVoice.set(key, [...(ignoredByVoice.get(key) ?? []), p]);
  }
  for (const [key, ignored] of ignoredByVoice) {
    const run = ordered.filter((o) => key != null && pageVoiceKey(o)?.key === key);
    if (run.length === 0) {
      ordered.push(...sortPagesInPart(ignored));
      continue;
    }
    const voice = sortPagesInPart([...run, ...ignored]);
    voice.forEach((p, i) => {
      if (!p.ignoredAt) return;
      const before = voice[i - 1];
      const at = before ? ordered.indexOf(before) + 1 : ordered.indexOf(run[0]);
      ordered.splice(at, 0, p);
    });
  }

  const versionsOf = new Map<string, PageEntry[]>();
  for (const s of scans) {
    if (!s.duplicateOfId) continue;
    versionsOf.set(s.duplicateOfId, [...(versionsOf.get(s.duplicateOfId) ?? []), s]);
  }
  return ordered.flatMap((p) => [p, ...(versionsOf.get(p.id) ?? [])]);
}

/**
 * The place in the list a lightbox shows. That of the page it is on; when the
 * page has left the list (moved to another set), whatever sits at its old
 * place now, which is the next page, or the last one when it was last.
 */
export function focusedIndex(
  pages: readonly { id: string }[],
  pageId: string | null,
  lastIndex: number,
): number {
  const found = pageId === null ? -1 : pages.findIndex((p) => p.id === pageId);
  return found >= 0 ? found : Math.max(0, Math.min(lastIndex, pages.length - 1));
}
