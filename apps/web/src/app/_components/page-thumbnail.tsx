"use client"

import { SCAN_CUT_PAGE_HINT } from "@/lib/scan-cut-rules"
import { useEffect, useRef, useState } from "react"
import { Badge, Box, Checkbox, Text } from "@radix-ui/themes"
import { fallBackToImageRoute, pageImageSrc } from "@/lib/file-image"
import { pageVerdict } from "@/lib/page-verdict"
import type { FileStageName, PageEntry, PageCategory } from "./types"
import type { MultiSelectCheckboxProps, MultiSelectItemProps } from "./use-multi-select"

const stageLabels: Record<FileStageName, string> = {
  clean: "Rensing\u2026",
  orient: "Orientering\u2026",
  extract: "Uttrekk\u2026",
}

const pageCategoryConfig: Record<PageCategory, { icon: string; color: string; label: string }> = {
  overview: { icon: "📋", color: "var(--accent-9)", label: "Oversikt" },
  score: { icon: "🎼", color: "var(--accent-9)", label: "Partitur" },
  instrument: { icon: "🎵", color: "var(--green-9)", label: "Stemme" },
  cover: { icon: "📄", color: "var(--blue-9)", label: "Forside" },
}

const unknownCategory = { icon: "?", color: "var(--gray-9)", label: "Ukjent" }

interface PageThumbnailProps {
  page: PageEntry
  onClick: () => void
  /** The page is one item of a `useMultiSelect` grid: its tick box shows on
   *  hover and focus (always while anything is ticked, and on touch
   *  screens), and the hook decides whether a click opens or ticks. */
  selection?: { item: MultiSelectItemProps; checkbox: MultiSelectCheckboxProps; selecting: boolean }
  /** False for pages no analysis has looked at (the staging area): no
   *  "Ukjent" category dot. */
  showCategory?: boolean
  /** A small tile for a row of the voice table: no name under it, no
   *  category dot, and the verdict shown by the border colour only. */
  compact?: boolean
}

export function PageThumbnail({ page, onClick, selection, showCategory = true, compact = false }: PageThumbnailProps) {
  const isQueued = page.cleanStatus === "queued"
  const isPending = page.cleanStatus === "pending"
  const isCleaned = page.cleanStatus === "done"
  const isCleaning = page.cleanStatus === "cleaning"
  const isFailed = page.cleanStatus === "failed"
  const isIgnored = page.ignoredAt != null
  const isWaiting = isQueued || isPending
  // Page review (lib/page-verdict.ts): green is "Godkjent" and orange is
  // "Trenger ny skann", so a voice card shows at a glance what is good and
  // what goes back to the scanner. A page nobody has looked at stays neutral.
  const verdict = isCleaned ? pageVerdict(page) : null
  const verdictColor =
    verdict === "approved" ? "var(--green-9)" : verdict === "rescan" ? "var(--orange-9)" : null

  const prevCleaningRef = useRef(isCleaning)
  const [justFinished, setJustFinished] = useState(false)

  useEffect(() => {
    if (prevCleaningRef.current && !isCleaning && isCleaned) {
      setJustFinished(true)
      const timer = setTimeout(() => setJustFinished(false), 500)
      return () => clearTimeout(timer)
    }
    prevCleaningRef.current = isCleaning
  }, [isCleaning, isCleaned])

  const v = page.updatedAt
  // Only show an image once one actually exists. A PDF page row is created before
  // any image is rendered (source-PDF fan-out — the worker renders it on claim),
  // so it has no blob yet; requesting one would 404 for every queued page. Direct
  // image uploads carry a client-side `localPreviewUrl` we can show immediately.
  const hasImage = isCleaned || page.localPreviewUrl != null
  const rawSrc = page.localPreviewUrl ?? pageImageSrc(page, "raw")

  const selected = selection?.checkbox.checked ?? false

  return (
    <Box
      {...(selection ? selection.item : { onClick })}
      aria-label={selection || compact ? page.name : undefined}
      title={compact ? page.name : undefined}
      className={selection ? "select-tile" : undefined}
      data-selecting={selection?.selecting ? "" : undefined}
      style={{
        borderRadius: "var(--radius-2)",
        background: "var(--gray-a2)",
        overflow: "hidden",
        cursor: "pointer",
        // A ring, not an outline: the outline is the keyboard focus.
        boxShadow: selected ? "0 0 0 2px var(--color-background), 0 0 0 4px var(--accent-9)" : undefined,
        border: verdictColor
          ? `2px solid ${verdictColor}`
          : isCleaned
          ? "1px solid var(--gray-a5)"
          : isFailed
            ? "1px solid var(--red-9)"
            : isCleaning
              ? "1px solid var(--accent-9)"
              : isWaiting
                ? "1px dashed var(--gray-a7)"
                : "1px solid var(--gray-a5)",
        borderLeft: isIgnored
          ? "3px solid var(--gray-7)"
          : verdictColor
            ? `4px solid ${verdictColor}`
          : isCleaned
            ? "1px solid var(--gray-a5)"
            : isFailed
              ? "3px solid var(--red-9)"
              : isCleaning
                ? "3px solid var(--accent-9)"
                : isWaiting
                  ? "1px dashed var(--gray-a7)"
                  : "1px solid var(--gray-a5)",
        opacity: isIgnored ? 0.45 : undefined,
        animation: isCleaning ? "pulse-border 2s ease-in-out infinite" : undefined,
        position: "relative",
      }}
    >
      <div
        style={{
          aspectRatio: "3 / 4",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: compact ? 2 : "var(--space-2)",
          position: "relative",
        }}
      >
        {hasImage ? (
          <img
          draggable={false}
            src={isCleaned ? pageImageSrc(page, "preview") : rawSrc}
            srcSet={
              isCleaned
                ? `${pageImageSrc(page, "preview")} 600w, ${pageImageSrc(page, "cleaned")} 2000w`
                : undefined
            }
            onError={
              page.localPreviewUrl && !isCleaned
                ? undefined
                : fallBackToImageRoute(page.id, isCleaned ? "preview" : "raw", v)
            }
            sizes={isCleaned ? "(max-width: 600px) 150px, 300px" : undefined}
            alt={page.name}
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              opacity: isCleaned ? 1 : 0.5,
              filter: isCleaned ? "none" : "saturate(0.3)",
              transition: "opacity 300ms, filter 300ms",
            }}
          />
        ) : (
          // No image yet (a queued/processing PDF page not rendered yet). Show a
          // faint blank sheet of music instead of a broken <img>; the "I kø" /
          // scan overlay below conveys state.
          <SheetPlaceholder />
        )}

        {isWaiting && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Badge
              size="1"
              color="gray"
              variant="surface"
              radius="full"
              style={{ background: "var(--color-panel-solid)", boxShadow: "var(--shadow-2)" }}
            >
              <ClockIcon />
              I kø
            </Badge>
          </div>
        )}

        {(isCleaning || justFinished) && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(0, 0, 0, 0.15)",
              overflow: "hidden",
              animation: justFinished ? "scan-fade-out 400ms forwards" : undefined,
            }}
          >
            <div className="scan-bar" />
            {(["clean", "orient", "extract"] as const).map((stage) => (
              <span
                key={stage}
                className="stage-label"
                style={{ opacity: page.activeStage === stage ? 1 : 0 }}
              >
                {stageLabels[stage]}
              </span>
            ))}
            {page.activeStage == null && !justFinished && (
              <span className="stage-label" style={{ opacity: 1 }}>
                Behandler&hellip;
              </span>
            )}
          </div>
        )}

        {isCleaned && showCategory && !compact && (() => {
          const category = page.pageCategory ?? null
          const config = category ? pageCategoryConfig[category] : unknownCategory
          return (
            <div
              title={config.label}
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                width: 22,
                height: 22,
                borderRadius: "50%",
                background: config.color,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "white",
                fontSize: category == null ? 13 : 12,
                fontWeight: category == null ? 700 : undefined,
                lineHeight: 1,
              }}
            >
              {config.icon}
            </div>
          )
        })()}

        {/* "Godkjent" / "Trenger ny skann" (lib/page-verdict.ts). Bottom
            left, clear of the category dot and the tick box. */}
        {verdict === "approved" && !compact && (
          <Badge
            size="1"
            color="green"
            variant="solid"
            title="Godkjent"
            style={{ position: "absolute", bottom: 6, left: 6, boxShadow: "var(--shadow-2)" }}
          >
            ✓ Godkjent
          </Badge>
        )}
        {verdict === "rescan" && !compact && (
          <Badge
            size="1"
            color="orange"
            variant="solid"
            title="Trenger ny skann"
            style={{ position: "absolute", bottom: 6, left: 6, boxShadow: "var(--shadow-2)" }}
          >
            Ny skann
          </Badge>
        )}
        {page.scanCut != null && !compact && (
          <Badge
            size="1"
            color="amber"
            variant="solid"
            title={SCAN_CUT_PAGE_HINT}
            style={{ position: "absolute", bottom: 6, right: 6, boxShadow: "var(--shadow-2)" }}
          >
            Avskåret?
          </Badge>
        )}

        {isFailed && (
          <div
            style={{
              position: "absolute",
              top: 6,
              right: 6,
              width: 20,
              height: 20,
              borderRadius: "50%",
              background: "var(--red-9)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "white",
              fontSize: 12,
              lineHeight: 1,
            }}
          >
            &#10005;
          </div>
        )}

        {selection && (
          <div
            className="select-box"
            style={{
              position: "absolute",
              top: 6,
              left: 6,
              width: 24,
              height: 24,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "var(--color-panel-solid)",
              borderRadius: "var(--radius-2)",
              boxShadow: "0 0 0 1px var(--gray-a5)",
              zIndex: 1,
            }}
          >
            {/* The keyboard ticks with Space on the page itself, so the box
                is for the pointer only. */}
            <Checkbox size="2" tabIndex={-1} aria-hidden {...selection.checkbox} />
          </div>
        )}

        {!selected && !compact && isCleaned && page.extract?.symbolSource === "vision" && (
          <div
            title="AI-analyse (Vision)"
            style={{
              position: "absolute",
              top: 6,
              left: 6,
              height: 18,
              borderRadius: "var(--radius-1)",
              background: "var(--purple-9)",
              color: "white",
              padding: "0 5px",
              fontSize: 10,
              fontWeight: 600,
              lineHeight: "18px",
              letterSpacing: "0.02em",
              opacity: 0.9,
            }}
          >
            AI
          </div>
        )}

        {page.isNew && !isIgnored && (
          <div
            title="Ny side: kom inn etter at noen sist så på notesettet"
            style={{
              position: "absolute",
              bottom: 6,
              left: 6,
              height: 18,
              borderRadius: "var(--radius-1)",
              background: "var(--amber-9)",
              color: "white",
              padding: "0 5px",
              fontSize: 10,
              fontWeight: 600,
              lineHeight: "18px",
              letterSpacing: "0.02em",
            }}
          >
            Ny
          </div>
        )}

        {isIgnored && (
          <div
            style={{
              position: "absolute",
              bottom: 6,
              left: 6,
              height: 18,
              borderRadius: "var(--radius-1)",
              background: "var(--gray-9)",
              color: "white",
              padding: "0 5px",
              fontSize: 10,
              fontWeight: 600,
              lineHeight: "18px",
              letterSpacing: "0.02em",
            }}
          >
            Ignorert
          </div>
        )}

        {page.duplicates && page.duplicates.length > 0 && (
          <div
            style={{
              position: "absolute",
              bottom: compact ? 4 : 30,
              right: compact ? 4 : 6,
              background: "var(--accent-9)",
              color: "white",
              borderRadius: "var(--radius-2)",
              padding: compact ? "0 4px" : "2px 6px",
              fontSize: compact ? 10 : 11,
              lineHeight: 1.3,
              fontWeight: 500,
            }}
            title={compact ? `${page.duplicates.length} duplikat${page.duplicates.length > 1 ? "er" : ""}` : undefined}
          >
            {compact ? `+${page.duplicates.length}` : `${page.duplicates.length} duplikat${page.duplicates.length > 1 ? "er" : ""}`}
          </div>
        )}
      </div>

      {!compact && (
        <Box px="2" pb="2">
          <Text
            size="1"
            color="gray"
            style={{
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {page.name}
          </Text>
        </Box>
      )}
    </Box>
  )
}

/** A blank sheet with faint staves: stands in for a page whose image is not
 *  rendered yet, so a queued tile still reads as "a page of music". */
function SheetPlaceholder() {
  const staves = [22, 33, 44, 55, 66]
  return (
    <svg viewBox="0 0 60 80" width="100%" height="100%" aria-hidden style={{ opacity: 0.7 }}>
      <rect
        x="4"
        y="2"
        width="52"
        height="76"
        rx="1.5"
        fill="var(--color-panel-solid)"
        stroke="var(--gray-a5)"
        strokeWidth="0.5"
      />
      <rect x="20" y="9" width="20" height="2.5" rx="1" fill="var(--gray-a4)" />
      {staves.map((top) =>
        [0, 1, 2, 3, 4].map((line) => (
          <line
            key={`${top}-${line}`}
            x1="9"
            x2="51"
            y1={top + line * 1.4}
            y2={top + line * 1.4}
            stroke="var(--gray-a4)"
            strokeWidth="0.35"
          />
        )),
      )}
    </svg>
  )
}

function ClockIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="11"
      height="11"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 4.8V8l2.2 1.4" />
    </svg>
  )
}
