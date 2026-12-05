"use client"

import { useMemo } from "react"
import { Flex, Progress, Text } from "@radix-ui/themes"

export interface UploadProgressBarProps {
  /** Total bytes sent so far across the whole batch. */
  uploadedBytes: number
  /** Total bytes to send across the whole batch. */
  totalBytes: number
  /** Files fully uploaded so far. */
  filesUploaded?: number
  /** Total files in the batch. */
  totalFiles?: number
  /** When true, render the settled "done" state regardless of byte counts. */
  done?: boolean
}

export function UploadProgressBar({
  uploadedBytes,
  totalBytes,
  filesUploaded,
  totalFiles,
  done,
}: UploadProgressBarProps) {
  const percent = useMemo(() => {
    if (done) return 100
    if (totalBytes <= 0) return 0
    return Math.max(0, Math.min(100, (uploadedBytes / totalBytes) * 100))
  }, [done, uploadedBytes, totalBytes])

  const fileLabel =
    typeof filesUploaded === "number" && typeof totalFiles === "number"
      ? `${filesUploaded} av ${totalFiles} ${totalFiles === 1 ? "fil" : "filer"}`
      : null

  return (
    <Flex direction="column" gap="2" align="center" style={{ width: "100%", maxWidth: 460 }}>
      <Text size="3" weight="medium">
        Laster opp filer
      </Text>
      <Progress
        value={percent}
        color="orange"
        size="3"
        radius="full"
        style={{ width: "100%", height: 10 }}
      />
      <Text size="2" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
        {fileLabel ? `${fileLabel} · ` : ""}
        {Math.round(percent)}%
      </Text>
    </Flex>
  )
}
