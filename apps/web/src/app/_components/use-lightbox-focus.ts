"use client";

import { useCallback, useRef, useState } from "react";
import type { PageEntry } from "./types";

/**
 * Which page a lightbox is on, held by id. The list reorders under an open
 * lightbox (a verdict can change which version a page uses, a merge moves pages
 * to another voice), so a place in the list would land on another page. A page
 * that leaves the list hands over to whatever now sits at its place.
 */
export function useLightboxFocus(pages: readonly PageEntry[]) {
  const [pageId, setPageId] = useState<string | null>(null);
  const lastIndex = useRef(0);
  const found = pageId === null ? -1 : pages.findIndex((p) => p.id === pageId);
  if (found >= 0) lastIndex.current = found;
  const index = found >= 0 ? found : Math.max(0, Math.min(lastIndex.current, pages.length - 1));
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
