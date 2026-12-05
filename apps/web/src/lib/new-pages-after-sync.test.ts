import { describe, expect, it } from "vitest";
import { countNewPagesAfterSync, type PageForSyncCount } from "@/lib/new-pages-after-sync";

const synced = new Date("2026-11-12T10:00:00Z");
const added = new Date("2026-11-22T09:00:00Z");
const before = new Date("2026-11-11T17:00:00Z");
const after = new Date("2026-11-22T09:05:00Z");

function page(createdAt: Date, extra: Partial<PageForSyncCount> = {}): PageForSyncCount {
  return { createdAt, ignoredAt: null, duplicateOfId: null, ...extra };
}

describe("countNewPagesAfterSync", () => {
  it("counts only new, live, non-duplicate pages", () => {
    const pages = [
      page(before),
      page(after),
      page(after, { duplicateOfId: "x" }),
      page(after, { duplicateOfId: "y" }),
      page(after, { ignoredAt: after }),
    ];
    expect(countNewPagesAfterSync(synced, added, pages)).toBe(1);
  });

  it("is 0 when the set was never synced or got no pages after the sync", () => {
    const pages = [page(after)];
    expect(countNewPagesAfterSync(null, added, pages)).toBe(0);
    expect(countNewPagesAfterSync(synced, null, pages)).toBe(0);
    expect(countNewPagesAfterSync(synced, before, pages)).toBe(0);
  });

  it("is 0 when every added page is a duplicate", () => {
    const pages = [page(after, { duplicateOfId: "x" }), page(after, { duplicateOfId: "y" })];
    expect(countNewPagesAfterSync(synced, added, pages)).toBe(0);
  });
});
