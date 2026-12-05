import { useEffect, useRef, useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, Text } from "@radix-ui/themes"
import {
  PaperStackAnimation,
  type ProcessingFile,
} from "./paper-stack-animation"

export default {
  title: "Paper Stack Animation",
} satisfies Meta

export const Idle: StoryFn = () => (
  <PaperStackAnimation queueCount={0} processing={[]} donePages={0} />
)

export const QueueOnly: StoryFn = () => (
  <PaperStackAnimation queueCount={3} processing={[]} donePages={0} />
)

export const ProcessingOne: StoryFn<{
  queue: number
  fileName: string
  currentPage: number
  totalPages: number
  done: number
}> = ({ queue, fileName, currentPage, totalPages, done }) => (
  <PaperStackAnimation
    queueCount={queue}
    processing={[{ id: "a", fileName, currentPage, totalPages }]}
    donePages={done}
  />
)
ProcessingOne.args = {
  queue: 2,
  fileName: "noteark-scan-042.pdf",
  currentPage: 3,
  totalPages: 8,
  done: 5,
}
ProcessingOne.argTypes = {
  queue: { control: { type: "range", min: 0, max: 15, step: 1 } },
  currentPage: { control: { type: "range", min: 0, max: 40, step: 1 } },
  totalPages: { control: { type: "range", min: 1, max: 40, step: 1 } },
  done: { control: { type: "range", min: 0, max: 60, step: 1 } },
}

export const ProcessingMany: StoryFn = () => (
  <PaperStackAnimation
    queueCount={4}
    processing={[
      { id: "a", fileName: "noteark-scan-012.pdf", currentPage: 2, totalPages: 6 },
      { id: "b", fileName: "noteark-scan-013.pdf" },
      { id: "c", fileName: "noteark-scan-014.pdf" },
    ]}
    donePages={14}
  />
)

export const TallDoneStack: StoryFn = () => (
  <PaperStackAnimation queueCount={0} processing={[]} donePages={38} />
)

export const VeryTallDoneStack: StoryFn = () => (
  <PaperStackAnimation queueCount={0} processing={[]} donePages={124} />
)

/* ──────────────────────────────────────────────────────────────────────────
   Playback — simulates a realistic upload/split flow so we can watch the
   animation transition across states without wiring anything up.
   ────────────────────────────────────────────────────────────────────────── */

interface PlaybackFile {
  id: string
  fileName: string
  pages: number
}

export const Playback: StoryFn<{ speed: number }> = ({ speed }) => {
  const [queue, setQueue] = useState<PlaybackFile[]>([])
  const [current, setCurrent] = useState<ProcessingFile | null>(null)
  const [done, setDone] = useState(0)
  const [running, setRunning] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const cleanup = () => {
    for (const t of timers.current) clearTimeout(t)
    timers.current = []
  }
  useEffect(() => cleanup, [])

  const reset = () => {
    cleanup()
    setQueue([])
    setCurrent(null)
    setDone(0)
    setRunning(false)
  }

  const start = () => {
    reset()
    const files: PlaybackFile[] = [
      { id: "f1", fileName: "noteark-012.pdf", pages: 6 },
      { id: "f2", fileName: "noteark-013.pdf", pages: 4 },
      { id: "f3", fileName: "noteark-014.pdf", pages: 9 },
    ]
    setQueue(files)
    setRunning(true)

    const schedule = (delay: number, fn: () => void) => {
      timers.current.push(setTimeout(fn, delay))
    }

    const pageInterval = 420 / speed
    let t = 400
    for (const file of files) {
      const startAt = t
      schedule(startAt, () => {
        setQueue((q) => q.filter((f) => f.id !== file.id))
        setCurrent({
          id: file.id,
          fileName: file.fileName,
          currentPage: 0,
          totalPages: file.pages,
        })
      })
      for (let page = 1; page <= file.pages; page++) {
        schedule(startAt + page * pageInterval, () => {
          setCurrent((c) =>
            c && c.id === file.id ? { ...c, currentPage: page } : c,
          )
          setDone((d) => d + 1)
        })
      }
      schedule(startAt + (file.pages + 1) * pageInterval, () => {
        setCurrent(null)
      })
      t = startAt + (file.pages + 2) * pageInterval
    }

    schedule(t, () => setRunning(false))
  }

  return (
    <Flex direction="column" gap="4" align="center">
      <PaperStackAnimation
        queueCount={queue.length}
        processing={current ? [current] : []}
        donePages={done}
      />
      <Flex gap="3">
        <Button onClick={start} disabled={running}>
          {running ? "Kjører..." : "Spill av"}
        </Button>
        <Button variant="soft" color="gray" onClick={reset}>
          Nullstill
        </Button>
      </Flex>
      <Text size="1" color="gray">
        3 filer, 19 sider totalt
      </Text>
    </Flex>
  )
}
Playback.args = {
  speed: 1,
}
Playback.argTypes = {
  speed: {
    control: { type: "range", min: 0.5, max: 3, step: 0.25 },
  },
}
