"use client";

import type { ReactNode } from "react";
import { Box, Flex, Progress, Text } from "@radix-ui/themes";
import { NoteSpinner } from "@/app/_components/note-spinner";

// The note-set (Phase 2) stages run sequentially after every file finishes
// Phase 1. We render them as a 3-step stepper so the user sees forward motion
// instead of a label that silently swaps every few seconds.
export const PHASE2_STEPS = [
  { status: "deduping", label: "Finner duplikater" },
  { status: "analyzing", label: "Kategoriserer" },
  { status: "storing", label: "Lagrer" },
] as const;

function PanelKeyframes() {
  return (
    <style>{`
      @keyframes panel-step-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.45; }
      }
    `}</style>
  );
}

// While files are uploading or the pipeline is running, the metadata section is
// hidden and the progress indication takes over the space on its own: a narrow,
// centred column so the eye lands on it instead of scanning a page-wide bar.
function BusyPanel({ children }: { children: ReactNode }) {
  return (
    <Flex
      direction="column"
      align="center"
      justify="center"
      gap="4"
      py="7"
      mx="auto"
      style={{ width: 300, maxWidth: "100%", textAlign: "center" }}
    >
      <PanelKeyframes />
      {children}
    </Flex>
  );
}

function PanelHeading({ children }: { children: ReactNode }) {
  return (
    <Flex align="center" gap="2" style={{ color: "var(--orange-11)" }}>
      <NoteSpinner size={20} />
      <Text size="4" weight="medium">
        {children}
      </Text>
    </Flex>
  );
}

/** Phase 1 — per-file processing, with an aggregate "N of M done" bar. */
export function FileProcessingPanel({
  donePages,
  totalPages,
}: {
  donePages: number;
  totalPages: number;
}) {
  return (
    <BusyPanel>
      <PanelHeading>Behandler filer</PanelHeading>
      {totalPages > 0 && (
        <Flex direction="column" gap="2" style={{ width: "100%" }}>
          <Progress
            value={(donePages / totalPages) * 100}
            color="orange"
            size="3"
          />
          <Text size="2" color="gray">
            {`${donePages} av ${totalPages} ferdig`}
          </Text>
        </Flex>
      )}
    </BusyPanel>
  );
}

/** Phase 2 — the sequential note-set stages, as a stepper. */
export function StageProcessingPanel({ stepIndex }: { stepIndex: number }) {
  return (
    <BusyPanel>
      <PanelHeading>{`${PHASE2_STEPS[stepIndex].label}...`}</PanelHeading>
      <Flex direction="column" gap="2" style={{ width: "100%" }}>
        <Flex gap="1" aria-hidden>
          {PHASE2_STEPS.map((step, i) => (
            <Box
              key={step.status}
              style={{
                flex: 1,
                height: 6,
                borderRadius: "var(--radius-1)",
                background:
                  i <= stepIndex ? "var(--accent-9)" : "var(--gray-a4)",
                animation:
                  i === stepIndex
                    ? "panel-step-pulse 1.4s ease-in-out infinite"
                    : undefined,
              }}
            />
          ))}
        </Flex>
        <Text size="2" color="gray">
          {`Steg ${stepIndex + 1} av ${PHASE2_STEPS.length}`}
        </Text>
      </Flex>
    </BusyPanel>
  );
}
