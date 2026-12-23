"use client";

import Link from "next/link";
import { Button, Flex, Text } from "@radix-ui/themes";
import type { LinkedEdition } from "@/lib/editions";
import { editionText, mergeBackDisabled } from "./editions-text";

interface EditionsLineProps {
  /** The editions this set was split from, or that were split from it. */
  editions: LinkedEdition[];
  /** This set is being analyzed. */
  thisSetBusy: boolean;
  /** The edition being merged back, or null. */
  merging: string | null;
  error: string | null;
  /** "Slå sammen igjen". */
  onMergeBack: (edition: LinkedEdition) => void;
}

/**
 * Two editions of one song have a note set each (docs/use-cases.md, UC-6b): says
 * so on both, links to the other one, and offers to merge them again.
 * Presentational; note-set-detail.tsx wires the server action.
 */
export function EditionsLine({ editions, thisSetBusy, merging, error, onMergeBack }: EditionsLineProps) {
  return (
    <Flex direction="column" gap="2">
      {editions.map((edition) => {
        const disabledReason = mergeBackDisabled(edition, thisSetBusy);
        return (
          <Flex key={edition.id} gap="3" align="center" wrap="wrap">
            <Text size="2" color="gray">
              {editionText(edition.relation)}{" "}
              <Link href={`/notesett/${edition.id}`} style={{ color: "var(--accent-11)" }}>
                {edition.title ?? "Uten tittel"}
              </Link>
            </Text>
            <Button
              size="1"
              variant="soft"
              color="gray"
              disabled={disabledReason !== null || merging !== null}
              title={disabledReason ?? undefined}
              loading={merging === edition.id}
              onClick={() => onMergeBack(edition)}
            >
              Slå sammen igjen
            </Button>
          </Flex>
        );
      })}
      {error && (
        <Text size="2" color="red">
          {error}
        </Text>
      )}
    </Flex>
  );
}
