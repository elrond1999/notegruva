import { useEffect, useRef, useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Box, Button, Flex, Text } from "@radix-ui/themes"
import { UploadProgressBar } from "./upload-progress-bar"

export default {
  title: "Upload Progress Bar",
} satisfies Meta

const MB = 1024 * 1024

export const Empty: StoryFn = () => (
  <UploadProgressBar uploadedBytes={0} totalBytes={48 * MB} filesUploaded={0} totalFiles={12} />
)

export const Mid: StoryFn<{ percent: number; files: number; totalFiles: number }> = ({
  percent,
  files,
  totalFiles,
}) => (
  <UploadProgressBar
    uploadedBytes={(percent / 100) * 48 * MB}
    totalBytes={48 * MB}
    filesUploaded={files}
    totalFiles={totalFiles}
  />
)
Mid.args = { percent: 42, files: 5, totalFiles: 12 }
Mid.argTypes = {
  percent: { control: { type: "range", min: 0, max: 100, step: 1 } },
  files: { control: { type: "range", min: 0, max: 12, step: 1 } },
  totalFiles: { control: { type: "range", min: 1, max: 40, step: 1 } },
}

export const Complete: StoryFn = () => (
  <UploadProgressBar uploadedBytes={48 * MB} totalBytes={48 * MB} filesUploaded={12} totalFiles={12} done />
)

/* ──────────────────────────────────────────────────────────────────────────
   Playback — simulates a real multi-file upload, ticking bytes up at a
   jittery rate so we can watch the bar move from 0% to 100%.
   ────────────────────────────────────────────────────────────────────────── */

interface UploadFile {
  name: string
  bytes: number
}

const BATCH: UploadFile[] = [
  { name: "noteark-012.pdf", bytes: 6.2 * MB },
  { name: "noteark-013.pdf", bytes: 3.1 * MB },
  { name: "trompet-1.png", bytes: 1.4 * MB },
  { name: "noteark-014.pdf", bytes: 9.7 * MB },
  { name: "kornet-2.png", bytes: 1.1 * MB },
  { name: "noteark-015.pdf", bytes: 4.8 * MB },
]

export const Playback: StoryFn<{ speed: number }> = ({ speed }) => {
  const totalBytes = BATCH.reduce((sum, f) => sum + f.bytes, 0)
  const [uploadedBytes, setUploadedBytes] = useState(0)
  const [fileIndex, setFileIndex] = useState(0)
  const [running, setRunning] = useState(false)
  const raf = useRef<number | null>(null)

  const stop = () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current)
    raf.current = null
  }
  useEffect(() => stop, [])

  const reset = () => {
    stop()
    setUploadedBytes(0)
    setFileIndex(0)
    setRunning(false)
  }

  const start = () => {
    stop()
    setUploadedBytes(0)
    setFileIndex(0)
    setRunning(true)

    let sent = 0
    const tick = () => {
      // Jittery throughput so the bar doesn't crawl at a constant rate the way
      // a real network never does.
      const chunk = (0.18 + Math.sin(sent / MB) * 0.12) * MB * speed
      sent = Math.min(totalBytes, sent + chunk)
      setUploadedBytes(sent)

      let cumulative = 0
      let idx = 0
      for (let i = 0; i < BATCH.length; i++) {
        cumulative += BATCH[i].bytes
        if (sent < cumulative) {
          idx = i
          break
        }
        idx = i
      }
      setFileIndex(idx)

      if (sent < totalBytes) {
        raf.current = requestAnimationFrame(tick)
      } else {
        setRunning(false)
        raf.current = null
      }
    }
    raf.current = requestAnimationFrame(tick)
  }

  const done = uploadedBytes >= totalBytes
  const filesUploaded = done
    ? BATCH.length
    : BATCH.slice(0, fileIndex).length

  return (
    <Flex direction="column" gap="4" align="start" style={{ maxWidth: 460 }}>
      <Box style={{ width: "100%" }}>
        <UploadProgressBar
          uploadedBytes={uploadedBytes}
          totalBytes={totalBytes}
          filesUploaded={filesUploaded}
          totalFiles={BATCH.length}
        />
      </Box>
      <Flex gap="3">
        <Button onClick={start} disabled={running}>
          {running ? "Laster opp…" : "Spill av"}
        </Button>
        <Button variant="soft" color="gray" onClick={reset}>
          Nullstill
        </Button>
      </Flex>
      <Text size="1" color="gray">
        {BATCH.length} filer, {(totalBytes / MB).toFixed(1)} MB totalt
      </Text>
    </Flex>
  )
}
Playback.args = { speed: 1 }
Playback.argTypes = {
  speed: { control: { type: "range", min: 0.25, max: 4, step: 0.25 } },
}
