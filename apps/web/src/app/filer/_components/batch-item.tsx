"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button, Flex, Text } from "@radix-ui/themes"
import { closeBatchNow } from "@/app/actions"
import { retryDocument } from "../actions"
import { BatchCard } from "./batch-card"
import { UnsortedActions } from "./unsorted-actions"
import { errorMessage } from "@/lib/error-message"
import type { BatchSummary } from "@/lib/batch-summary"
import { ReviewActions, type PickableSet } from "@/app/notesett/_components/review-actions"

const TERMINAL = new Set(["done", "failed"])

function SortNowButton({ batchId }: { batchId: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button
      size="1"
      variant="soft"
      loading={pending}
      title="Ikke vent på at skanningen går stille: sorter det som har kommet, nå"
      onClick={() => startTransition(() => closeBatchNow(batchId))}
    >
      Sorter nå
    </Button>
  )
}

function RetryButton({ documentId }: { documentId: string }) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <Button
        size="1"
        variant="soft"
        color="gray"
        loading={pending}
        onClick={() =>
          startTransition(async () => {
            try {
              await retryDocument(documentId)
              setError(null)
            } catch (err) {
              setError(errorMessage(err, "Noe gikk galt"))
            }
          })
        }
      >
        Prøv igjen
      </Button>
      {error && (
        <Text size="1" color="red" as="div">
          {error}
        </Text>
      )}
    </>
  )
}

/**
 * A batch in the files view with its real controls: "Sorter nå" while it is
 * receiving, "Prøv igjen" on a file with failed pages, "Nytt notesett" /
 * "Hører til…" on unsorted pages (per file, and for all of them when more
 * than one file has some), and the review decisions on a set in "Trenger
 * tilsyn". Kept apart from BatchCard so the card stays storyable (server
 * actions can't load in Storybook).
 */
export function BatchItem({ batch, pickable }: { batch: BatchSummary; pickable: PickableSet[] }) {
  const router = useRouter()
  const filesWithUnsorted = batch.documents.filter((d) => d.unsorted > 0).length
  return (
    <BatchCard
      batch={batch}
      LinkComponent={Link}
      sortNow={batch.state === "receiving" ? <SortNowButton batchId={batch.id} /> : undefined}
      unsortedActions={
        filesWithUnsorted > 1 ? (
          <UnsortedActions
            batchId={batch.id}
            pages={batch.unsortedPages}
            sets={pickable}
            onPlaced={() => router.refresh()}
          />
        ) : undefined
      }
      documentActions={(document) => (
        <Flex direction="column" gap="2" align="end">
          {document.pages.failed > 0 && <RetryButton documentId={document.id} />}
          {document.unsorted > 0 && (
            <UnsortedActions
              batchId={batch.id}
              documentId={document.id}
              pages={document.unsorted}
              sets={pickable}
              onPlaced={() => router.refresh()}
            />
          )}
        </Flex>
      )}
      setActions={(set) =>
        set.reviewReason ? (
          <ReviewActions
            id={set.id}
            candidateIds={set.reviewCandidates}
            sets={pickable}
            disabled={!TERMINAL.has(set.pipelineStatus)}
            onKept={() => router.refresh()}
            onMoved={() => router.refresh()}
          />
        ) : null
      }
    />
  )
}
