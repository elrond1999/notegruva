"use client"

import { Callout, Flex, Text } from "@radix-ui/themes"
import {
  PaperStackAnimation,
  type ProcessingFile,
} from "./paper-stack-animation"
import { UploadProgressBar } from "./upload-progress-bar"
import type { SplitJob, UploadStats } from "./types"

interface AnimationInput {
  queueCount: number
  processing: ProcessingFile[]
}

function deriveAnimationInput(jobs: SplitJob[]): AnimationInput {
  let queueCount = 0
  const processing: ProcessingFile[] = []

  for (const job of jobs) {
    switch (job.status) {
      case "queued":
        queueCount += 1
        break
      case "uploading":
        if (job.totalPages === 0) {
          processing.push({
            id: job.jobId,
            fileName: job.fileName,
            progress: (job.uploadProgress ?? 0) / 100,
          })
        } else {
          const delivered = Math.max(job.pagesUploaded, job.currentPage)
          processing.push({
            id: job.jobId,
            fileName: job.fileName,
            currentPage: delivered,
            totalPages: job.totalPages,
          })
        }
        break
      case "splitting": {
        const delivered = Math.max(job.pagesUploaded, job.currentPage)
        processing.push({
          id: job.jobId,
          fileName: job.fileName,
          currentPage: delivered,
          totalPages: job.totalPages,
        })
        break
      }
      case "complete":
      case "error":
        break
    }
  }

  return { queueCount, processing }
}

interface SplitJobsDashboardProps {
  jobs: SplitJob[]
  /** Cumulative count of pages delivered across the whole upload session.
   *  Tracked outside of `jobs` so it survives the post-completion grace
   *  during which a finished job lingers in the array, and so it spans
   *  multiple sequential PDFs instead of resetting between files. */
  splitPagesAccumulated: number
  /** Aggregate byte-upload progress for the drop. Derived outside `jobs` so the
   *  file count/total stay stable as finished jobs prune from the array. */
  uploadStats: UploadStats
}

export function SplitJobsDashboard({
  jobs,
  splitPagesAccumulated,
  uploadStats,
}: SplitJobsDashboardProps) {
  if (jobs.length === 0) return null

  const { queueCount, processing } = deriveAnimationInput(jobs)
  const donePages = splitPagesAccumulated
  const errored = jobs.filter((j) => j.status === "error")

  return (
    <Flex direction="column" gap="4" align="center">
      {/* Byte-level upload bar — hides itself once every file's bytes have
          landed, leaving the paper-stack to carry splitting/processing. */}
      {!uploadStats.complete && (
        <UploadProgressBar
          uploadedBytes={uploadStats.uploadedBytes}
          totalBytes={uploadStats.totalBytes}
          filesUploaded={uploadStats.filesUploaded}
          totalFiles={uploadStats.totalFiles}
        />
      )}

      <PaperStackAnimation
        queueCount={queueCount}
        processing={processing}
        donePages={donePages}
      />

      {errored.length > 0 && (
        <Callout.Root color="red" size="1">
          <Callout.Text>
            <Flex direction="column" gap="1">
              {errored.map((job) => (
                <Text key={job.jobId} size="1">
                  <strong>{job.fileName}</strong>: {job.errorMessage ?? "Ukjent feil"}
                </Text>
              ))}
            </Flex>
          </Callout.Text>
        </Callout.Root>
      )}
    </Flex>
  )
}
