"use client";

import type { ReactNode } from "react";
import { Button, Flex, Text } from "@radix-ui/themes";
import { PageThumbnail } from "@/app/_components/page-thumbnail";
import type { PageEntry } from "@/app/_components/types";

/**
 * "Ukategorisert" on a set's page: the pages with no voice
 * (docs/spec.md, *Pages with no voice*). A click on a page opens it full
 * size, and "Velg stemme" under it opens it full size with the list of
 * voices beside it. Nothing here can be dragged: a touch on a small thumbnail
 * must never move a page. Presentational, so it has a story;
 * category-view.tsx opens the page view.
 */
export function UncategorisedSection({
  pages,
  onPageClick,
  onPickVoice,
  extraAction,
}: {
  pages: PageEntry[];
  extraAction?: ReactNode;
  onPageClick: (idx: number) => void;
  /** "Velg stemme" for one page. Absent while pages are still processing. */
  onPickVoice?: (pageId: string) => void;
}) {
  return (
    <Flex id="uten-stemme" tabIndex={-1} direction="column" gap="3" style={{ scrollMarginTop: "6rem" }}>
      <Flex direction="column" gap="1">
        <span className="editorial-eyebrow">Ikke plassert</span>
        <h2
          className="editorial-title"
          style={{ fontSize: "var(--font-size-6)", margin: 0 }}
        >
          Ukategorisert{" "}
          <Text
            size="3"
            color="gray"
            weight="regular"
            style={{ fontStyle: "italic", marginLeft: 8 }}
          >
            ({pages.length})
          </Text>
        </h2>
      </Flex>
      {extraAction && <Flex>{extraAction}</Flex>}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
          gap: "var(--space-3)",
          padding: "var(--space-2)",
        }}
      >
        {pages.map((p, i) => (
          <Flex key={p.id} direction="column" gap="2">
            <PageThumbnail page={p} onClick={() => onPageClick(i)} />
            {onPickVoice && (
              <Button variant="soft" onClick={() => onPickVoice(p.id)}>
                Velg stemme
              </Button>
            )}
          </Flex>
        ))}
      </div>
    </Flex>
  );
}
