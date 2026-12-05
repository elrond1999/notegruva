"use client"

import { useMemo } from "react"
import { Flex, Text } from "@radix-ui/themes"
import "./paper-stack-animation.css"

export interface ProcessingFile {
  id: string
  fileName: string
  progress?: number
  currentPage?: number
  totalPages?: number
}

export interface PaperStackAnimationProps {
  queueCount: number
  processing: ProcessingFile[]
  donePages: number
  labels?: {
    queue?: string
    processing?: string
    done?: string
  }
}

const MAX_QUEUE_VISIBLE = 6

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 43758
  return x - Math.floor(x)
}

function tilt(seed: number, amp: number): number {
  return (pseudoRandom(seed) - 0.5) * 2 * amp
}

function PdfSheet({ index }: { index: number }) {
  const x = tilt(index * 1.3 + 0.11, 4)
  const y = -index * 3
  const rot = tilt(index * 1.7 + 0.44, 2.5)
  const style = {
    transform: `translate(${x}px, ${y}px) rotate(${rot}deg)`,
    zIndex: MAX_QUEUE_VISIBLE - index,
    animationDelay: `${index * 40}ms`,
    "--rot": `${rot}deg`,
  } as React.CSSProperties
  return (
    <div className="paper-pdf" style={style}>
      <span className="paper-pdf-label">PDF</span>
    </div>
  )
}

const PAGE_STEP = 2.4
const PAGE_BASE_HEIGHT = 180

function Page({ index }: { index: number }) {
  // Wobble grows with height — bottom sheets sit flat, higher sheets lean more.
  const xAmp = 2 + index * 0.06
  const rotAmp = 1.2 + index * 0.04
  const x = tilt(index * 2.1 + 0.07, xAmp)
  const rot = tilt(index * 0.9 + 0.31, rotAmp)
  // Resting position uses `transform`. Fly-in animates the separate
  // `translate` CSS property so it composes cleanly with the inline wobble.
  const style = {
    transform: `translateX(calc(-50% + ${x}px)) rotate(${rot}deg)`,
    bottom: `${index * PAGE_STEP}px`,
    zIndex: index,
    animationDelay: `${Math.min(index * 8, 120)}ms`,
  } as React.CSSProperties
  return <div className="paper-page" style={style} />
}

export function PaperStackAnimation({
  queueCount,
  processing,
  donePages,
  labels,
}: PaperStackAnimationProps) {
  const visibleQueue = Math.min(queueCount, MAX_QUEUE_VISIBLE)
  const primary = processing[0] ?? null

  const progressPercent = useMemo(() => {
    if (!primary) return 0
    if (typeof primary.progress === "number") {
      return Math.round(Math.max(0, Math.min(1, primary.progress)) * 100)
    }
    if (primary.currentPage && primary.totalPages) {
      return Math.round((primary.currentPage / primary.totalPages) * 100)
    }
    return 0
  }, [primary])

  const queueLabel = labels?.queue ?? "I kø"
  const processingLabel = labels?.processing ?? "Behandler"
  const doneLabel = labels?.done ?? "Ferdig"

  return (
    <Flex gap="6" align="end" justify="center" wrap="wrap" className="paper-stack-root">
      {/* QUEUE */}
      <Flex direction="column" align="center" gap="2">
        <div className="paper-zone">
          {visibleQueue === 0 ? (
            <div className="paper-zone-empty">–</div>
          ) : (
            Array.from({ length: visibleQueue }).map((_, i) => (
              <PdfSheet key={i} index={visibleQueue - 1 - i} />
            ))
          )}
        </div>
        <Text size="1" className="editorial-eyebrow">
          {queueLabel}
        </Text>
        <Text size="3" weight="medium">
          {queueCount}
        </Text>
      </Flex>

      {/* PROCESSING */}
      <Flex direction="column" align="center" gap="2" style={{ minWidth: 180 }}>
        <div className="paper-zone paper-zone-processing">
          {primary ? (
            <div className="paper-processing-sheet">
              <span className="paper-pdf-label">PDF</span>
              <div className="scan-bar" />
              <div className="paper-progress">
                <div
                  className="paper-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="paper-zone-empty">–</div>
          )}
          {processing.length > 1 && (
            <div className="paper-processing-more">+{processing.length - 1}</div>
          )}
        </div>
        <Text size="1" className="editorial-eyebrow">
          {processingLabel}
        </Text>
        <Text
          size="2"
          weight="medium"
          truncate
          style={{ maxWidth: 200, textAlign: "center" }}
        >
          {primary ? primary.fileName : "—"}
        </Text>
      </Flex>

      {/* DONE */}
      <Flex direction="column" align="center" gap="2">
        <div
          className="paper-zone paper-zone-done"
          style={{
            height: Math.max(PAGE_BASE_HEIGHT, donePages * PAGE_STEP + 24),
          }}
        >
          {donePages === 0 ? (
            <div className="paper-zone-empty">–</div>
          ) : (
            Array.from({ length: donePages }).map((_, i) => (
              <Page key={i} index={i} />
            ))
          )}
        </div>
        <Text size="1" className="editorial-eyebrow">
          {doneLabel}
        </Text>
        <Text size="3" weight="medium">
          {donePages} {donePages === 1 ? "side" : "sider"}
        </Text>
      </Flex>
    </Flex>
  )
}
