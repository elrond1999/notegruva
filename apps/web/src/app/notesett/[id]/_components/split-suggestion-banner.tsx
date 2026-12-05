"use client";

import { Button, Flex, Text } from "@radix-ui/themes";

export interface SuggestedPieceView {
  /** The title the piece's pages print, or "" when none was read. */
  title: string;
  pageCount: number;
}

interface SplitSuggestionBannerProps {
  /** The pieces analysis found, in page order. */
  pieces: SuggestedPieceView[];
  /** A split is being applied. */
  busy: boolean;
  /** Why the split cannot be applied right now, or null. */
  disabledReason: string | null;
  error: string | null;
  /** "Del opp": keep the largest piece here, move the others to new sets. */
  onSplit: () => void;
  /** "Se sidene": tick the pages that would move, so they can be adjusted. */
  onReview: () => void;
  /** "Avvis": never offer this again for the set. */
  onDismiss: () => void;
}

export function pieceLabel(piece: SuggestedPieceView): string {
  const pages = piece.pageCount === 1 ? "1 side" : `${piece.pageCount} sider`;
  return piece.title ? `«${piece.title}» (${pages})` : `uten lesbar tittel (${pages})`;
}

/**
 * Analysis thinks the set holds more than one piece (docs/use-cases.md,
 * UC-6b). Names the pieces with their page counts and offers to split the
 * set, to look at the pages first, or to drop the suggestion. Presentational;
 * note-set-detail.tsx wires the server actions, so this stays storyable.
 */
export function SplitSuggestionBanner({
  pieces,
  busy,
  disabledReason,
  error,
  onSplit,
  onReview,
  onDismiss,
}: SplitSuggestionBannerProps) {
  const count = pieces.length;
  return (
    <Flex
      gap="4"
      p="3"
      align="center"
      wrap="wrap"
      style={{
        background: "var(--gray-1)",
        border: "1px solid var(--amber-a6)",
        borderRadius: "var(--radius-4)",
      }}
    >
      <Flex direction="column" gap="1" style={{ flex: 1, minWidth: 260 }}>
        <Text size="3" weight="medium">
          Dette settet ser ut til å inneholde {count} stykker
        </Text>
        <Text size="2" color="gray">
          {pieces.map(pieceLabel).join(", ")}. Det største stykket beholder dette
          notesettet, de andre blir nye notesett, og alle analyseres på nytt.
        </Text>
        {error && (
          <Text size="2" color="red">
            {error}
          </Text>
        )}
      </Flex>
      <Flex gap="2" align="center" wrap="wrap" style={{ flexShrink: 0 }}>
        <Button
          size="1"
          variant="ghost"
          color="gray"
          disabled={busy}
          onClick={onDismiss}
        >
          Avvis
        </Button>
        <Button
          size="1"
          variant="soft"
          disabled={busy || disabledReason !== null}
          title={disabledReason ?? undefined}
          onClick={onReview}
        >
          Se sidene
        </Button>
        <Button
          size="1"
          variant="solid"
          color="bronze"
          disabled={busy || disabledReason !== null}
          title={disabledReason ?? undefined}
          loading={busy}
          onClick={onSplit}
        >
          Del opp
        </Button>
      </Flex>
    </Flex>
  );
}
