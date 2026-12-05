"use client";

import { Button, Flex, Text } from "@radix-ui/themes";
import { pendingImageEditsText } from "@/lib/note-set-status";

interface PendingEditsBannerProps {
  /** Pages edited since the last analysis. */
  count: number;
  /** The re-analysis is being started. */
  busy: boolean;
  error: string | null;
  /** "Analyser på nytt": re-run dedupe and analysis over the edited images. */
  onReanalyze: () => void;
}

/**
 * Pages were rotated or cropped and the set has not been analysed again
 * (lib/image-edits.ts). An edit does not start the re-run by itself, so the
 * member can fix several pages first and then start it here. Presentational;
 * note-set-detail.tsx wires the server action, so this stays storyable.
 */
export function PendingEditsBanner({ count, busy, error, onReanalyze }: PendingEditsBannerProps) {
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
          {pendingImageEditsText(count)}
        </Text>
        <Text size="2" color="gray">
          Stemmer og duplikater er fra før endringen. Analyser på nytt når du er
          ferdig med å rette sidene.
        </Text>
        {error && (
          <Text size="2" color="red">
            {error}
          </Text>
        )}
      </Flex>
      <Button size="1" disabled={busy} loading={busy} onClick={onReanalyze} style={{ flexShrink: 0 }}>
        Analyser på nytt
      </Button>
    </Flex>
  );
}
