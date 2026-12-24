import { describe, expect, it } from "vitest";
import {
  focusedIndex,
  buildRenderedItems,
  flattenDuplicateChains,
  orderSetPages,
  stripNeighborPageIndex,
  usedVersion,
  versionOnScreen,
  voicePickTarget,
} from "./lightbox-strip-model";
import type { PageEntry } from "./types";

function page(id: string, duplicateOfId: string | null = null): PageEntry {
  return { id, name: id, duplicateOfId } as PageEntry;
}

/** The all-files gallery's list: every scan is its own entry, and each knows
 *  the rest of its group (`withGroup` in note-set-detail.tsx). */
function galleryList(entries: [string, string | null][]): PageEntry[] {
  const all = entries.map(([id, of]) => page(id, of));
  return all.map((p) => {
    const groupId = p.duplicateOfId ?? p.id;
    const others = all.filter(
      (o) => o.id !== p.id && (o.duplicateOfId ?? o.id) === groupId,
    );
    return { ...p, duplicates: others.length > 0 ? others : undefined };
  });
}

/** Press an arrow from `from` and read which page it lands on. */
function arrow(pages: PageEntry[], from: string, step: -1 | 1): string | null {
  const items = buildRenderedItems(pages);
  const focused = pages.find((p) => p.id === from);
  const groupId = focused?.duplicateOfId ?? focused?.id;
  const active = items.findIndex((it) => it.groupId === groupId);
  const to = stripNeighborPageIndex(items, active, step);
  return to === null ? null : pages[to].id;
}

describe("stripNeighborPageIndex", () => {
  // Strip: trombone | alto sax (2 scans) | trumpet. The second alto scan sits
  // at the end of the list, as a later upload does.
  const pages = galleryList([
    ["trombone", null],
    ["alto", null],
    ["trumpet", null],
    ["alto-2", "alto"],
  ]);

  it("goes to the thumbnails shown on each side", () => {
    expect(arrow(pages, "alto", 1)).toBe("trumpet");
    expect(arrow(pages, "alto", -1)).toBe("trombone");
  });

  it("goes to the same thumbnails from an older scan of the page", () => {
    expect(arrow(pages, "alto-2", 1)).toBe("trumpet");
    expect(arrow(pages, "alto-2", -1)).toBe("trombone");
  });

  it("does not step onto another scan of the same page", () => {
    const adjacent = galleryList([
      ["alto", null],
      ["alto-2", "alto"],
      ["trumpet", null],
    ]);
    expect(arrow(adjacent, "alto", 1)).toBe("trumpet");
    expect(arrow(adjacent, "trumpet", -1)).toBe("alto");
  });

  it("stops at the ends of the strip, also when the list goes on", () => {
    expect(arrow(pages, "trombone", -1)).toBeNull();
    // "alto-2" comes after "trumpet" in the list, but not in the strip.
    expect(arrow(pages, "trumpet", 1)).toBeNull();
  });

  it("lands on the first scan shown when the primary is not in the list", () => {
    // Ignored pages hidden in the gallery: the primary is gone from the list,
    // but its other scans still know it.
    const primary = page("alto");
    const second = page("alto-2", "alto");
    const third = page("alto-3", "alto");
    const hidden: PageEntry[] = [
      page("trombone"),
      { ...second, duplicates: [primary, third] },
      { ...third, duplicates: [primary, second] },
    ];
    expect(arrow(hidden, "trombone", 1)).toBe("alto-2");
    expect(arrow(hidden, "alto-3", -1)).toBe("trombone");
  });

  it("walks a list without duplicates one page at a time", () => {
    const plain = [page("a"), page("b"), page("c")];
    expect(arrow(plain, "b", 1)).toBe("c");
    expect(arrow(plain, "b", -1)).toBe("a");
  });

  it("has nowhere to go without an active thumbnail", () => {
    expect(stripNeighborPageIndex(buildRenderedItems(pages), -1, 1)).toBeNull();
  });
});

describe("orderSetPages", () => {
  const voice = (name: string, pageIndex = 1) => ({
    pageCategory: "instrument" as const,
    assignedInstrument: { name, key: "Bb", voice: 1, pageIndex },
  });
  const scan = (id: string, fields: Partial<PageEntry> = {}) =>
    ({ ...page(id, fields.duplicateOfId ?? null), ...fields }) as PageEntry;
  const ids = (pages: PageEntry[]) => pages.map((p) => p.id);

  it("walks cover, overview, the voices, then pages in no voice", () => {
    const scans = [
      scan("loose"),
      scan("t1", voice("Trumpet")),
      scan("over", { pageCategory: "overview" }),
      scan("cover", { pageCategory: "cover" }),
      scan("h1", voice("Horn")),
    ];
    expect(ids(orderSetPages(scans, [scans[4], scans[1]]))).toEqual([
      "cover",
      "over",
      "h1",
      "t1",
      "loose",
    ]);
  });

  it("follows each page with its other versions", () => {
    const scans = [
      scan("old", { duplicateOfId: "t1" }),
      scan("h1", voice("Horn")),
      scan("t1", voice("Trumpet")),
    ];
    expect(ids(orderSetPages(scans, [scans[2], scans[1]]))).toEqual([
      "t1",
      "old",
      "h1",
    ]);
  });

  it("keeps an ignored page at its place in its voice", () => {
    const ignoredAt = "2026-11-06T10:00:00Z";
    const scans = [
      scan("t1", voice("Trumpet", 1)),
      scan("t2", { ...voice("Trumpet", 2), ignoredAt }),
      scan("t3", voice("Trumpet", 3)),
      scan("h1", voice("Horn")),
    ];
    const voicePages = [scans[0], scans[2], scans[3]];
    expect(ids(orderSetPages(scans, voicePages))).toEqual([
      "t1",
      "t2",
      "t3",
      "h1",
    ]);
  });

  it("places an ignored page of a song book by its song number", () => {
    const ignoredAt = "2026-11-06T10:00:00Z";
    const song = (id: string, sortOrder: number, songs: number[], fields: Partial<PageEntry> = {}) =>
      scan(id, {
        ...voice("Flute"),
        sortOrder,
        analysis: { orientation: 0, skewDeg: 0, isBlank: false, crop: { left: 0, top: 0, width: 1, height: 1 }, pageOrder: { songs, first: true } },
        ...fields,
      });
    const scans = [song("s1", 1, [1, 2]), song("s7", 2, [7, 8]), song("s4", 3, [4, 5], { ignoredAt }), song("s9", 4, [9])];
    const voicePages = [scans[0], scans[1], scans[3]];
    expect(ids(orderSetPages(scans, voicePages))).toEqual(["s1", "s4", "s7", "s9"]);
  });

  it("puts an ignored page with no voice left last", () => {
    const scans = [
      scan("gone", { ...voice("Tuba"), ignoredAt: "2026-11-06T10:00:00Z" }),
      scan("h1", voice("Horn")),
    ];
    expect(ids(orderSetPages(scans, [scans[1]]))).toEqual(["h1", "gone"]);
  });
});

describe("usedVersion", () => {
  const a = page("a");
  const b = page("b", "a");
  const c = page("c", "a");
  const item = buildRenderedItems([{ ...a, duplicates: [b, c] }])[0];
  const ignoring =
    (...ignored: string[]) =>
    (p: PageEntry) =>
      ignored.includes(p.id) ? ("ignored" as const) : null;

  it("is the set's own version, or the one picked in this sitting", () => {
    expect(usedVersion(item, undefined, ignoring()).id).toBe("a");
    expect(usedVersion(item, "c", ignoring()).id).toBe("c");
  });

  it("falls to the next version when that one is ignored", () => {
    expect(usedVersion(item, undefined, ignoring("a")).id).toBe("b");
    expect(usedVersion(item, "c", ignoring("c")).id).toBe("a");
  });

  it("stays on the set's own when every version is ignored", () => {
    expect(usedVersion(item, undefined, ignoring("a", "b", "c")).id).toBe("a");
  });
});

describe("flattenDuplicateChains", () => {
  it("points every scan of a page at its root, so the strip has one thumbnail", () => {
    const flat = flattenDuplicateChains([
      page("oldest", "middle"),
      page("middle", "root"),
      page("root"),
    ]);
    expect(flat.map((p) => p.duplicateOfId)).toEqual(["root", "root", null]);

    const withGroup = flat.map((p) => ({
      ...p,
      duplicates: flat.filter(
        (o) => o.id !== p.id && (o.duplicateOfId ?? o.id) === "root",
      ),
    }));
    const ordered = orderSetPages(withGroup, []);
    expect(ordered.map((p) => p.id)).toEqual(["root", "oldest", "middle"]);
    expect(buildRenderedItems(ordered)).toHaveLength(1);
  });

  it("does not hang on a loop", () => {
    const flat = flattenDuplicateChains([page("a", "b"), page("b", "a")]);
    expect(flat).toHaveLength(2);
  });
});

describe("voicePickTarget", () => {
  // Page 1 of Trombone 1 in use, page 1 of Trombone 2 hidden as its copy.
  const trb1 = page("trb-1");
  const trb2 = page("trb-2", "trb-1");
  const item = { page: trb1, groupId: "trb-1", pageIdxInPages: 0, variants: [trb1, trb2] };

  it("moves the hidden version on screen on its own", () => {
    expect(voicePickTarget(item, trb2, false).id).toBe("trb-2");
  });

  it("moves the page when the version in use is on screen", () => {
    expect(voicePickTarget(item, trb1, true).id).toBe("trb-1");
  });

  it("moves the page when the hidden version on screen was picked for use", () => {
    // "Bruk denne", not yet stored: the version is the page now.
    expect(voicePickTarget(item, trb2, true).id).toBe("trb-1");
  });
});

describe("focusedIndex", () => {
  const pages = ["a", "b", "c"].map((id) => ({ id }));
  const without = (id: string) => pages.filter((p) => p.id !== id);

  it("follows the page when the list is ordered anew", () => {
    expect(focusedIndex([...pages].reverse(), "a", 0)).toBe(2);
  });

  it("goes to the next page when the page leaves the list, or to the last one left", () => {
    expect(without("b")[focusedIndex(without("b"), "b", 1)].id).toBe("c");
    expect(without("c")[focusedIndex(without("c"), "c", 2)].id).toBe("b");
    expect(focusedIndex([], "a", 0)).toBe(0);
  });
});

describe("versionOnScreen", () => {
  const itemOf = (pages: PageEntry[]) => buildRenderedItems(pages)[0];
  const before = galleryList([["new", null], ["old", "new"]]);
  /** After a render that has "old" as the version in use. */
  const after = galleryList([["old", null], ["new", "old"]]);
  const at = (pages: PageEntry[], id: string) => pages.find((p) => p.id === id)!;

  it("shows the version in use when landing on the page", () => {
    expect(versionOnScreen(itemOf(before), at(before, "new"), null, "old")).toBe("old");
  });

  it("shows the version landed on", () => {
    expect(versionOnScreen(itemOf(before), at(before, "old"), null, "new")).toBe("old");
  });

  it("does not turn the page when a render makes the picked version the one in use", () => {
    const shown = { pageId: "new", versionId: "old" };
    expect(versionOnScreen(itemOf(after), at(after, "new"), shown, "old")).toBe("old");
  });

  it("forgets what was on screen for another page, or a version that is gone", () => {
    expect(versionOnScreen(itemOf(before), at(before, "new"), { pageId: "x", versionId: "old" }, "new")).toBe("new");
    expect(versionOnScreen(itemOf(before), at(before, "new"), { pageId: "new", versionId: "x" }, "new")).toBe("new");
  });
});
