"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { focusedIndex } from "./lightbox-strip-model";
import type { PageEntry } from "./types";

/**
 * Which page a lightbox is on, held by id. The list reorders under an open
 * lightbox (a verdict can change which version a page uses, a merge moves pages
 * to another voice), so a place in the list would land on another page. A page
 * that leaves the list hands over to whatever now sits at its place, and that
 * page is held from then on: the set's new analysis can reorder the list too.
 */
export function useLightboxFocus(pages: readonly PageEntry[]) {
  const [pageId, setPageId] = useState<string | null>(null);
  const lastIndex = useRef(0);
  const index = focusedIndex(pages, pageId, lastIndex.current);
  lastIndex.current = index;
  const shownId = pages[index]?.id ?? null;
  useLayoutEffect(() => {
    if (pageId !== null && shownId !== null && shownId !== pageId) setPageId(shownId);
  }, [pageId, shownId]);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  return {
    isOpen: pageId !== null && pages.length > 0,
    index,
    open: setPageId,
    close: useCallback(() => setPageId(null), []),
    navigate: useCallback((i: number) => {
      const page = pagesRef.current[i];
      if (page) setPageId(page.id);
    }, []),
  };
}
