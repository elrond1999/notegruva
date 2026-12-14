"use client"

import type { ComponentType, CSSProperties, ReactNode } from "react"
import { Badge, Flex, Text } from "@radix-ui/themes"
import { fallBackToImageRoute, fileImageUrl } from "@/lib/file-image"
import type { PickableSet } from "./note-set-picker-model"
import { ReviewCandidatesLine } from "./review-candidates-line"

/** Why Notegruva could not place a set, in the director's words. */
export const REVIEW_REASON_TEXT: Record<string, string> = {
  "no-title": "Fant ingen tittel",
  ambiguous: "Ligner på flere notesett",
  similar: "Ligner på et notesett som finnes",
}

export interface ReviewCardProps {
  id: string
  /** Analysis' title guess, if it has one yet. */
  title: string | null
  reason: string
  fileCount: number
  previewFileId: string | null
  previewVersion?: number | null
  /** Signed link to the preview (lib/page-image-links.ts); else the image route. */
  previewSrc?: string
  /** Still being analyzed: the actions wait until it is done. */
  processing: boolean
  /** The sets sorting thinks the pages belong to, named on the card. */
  candidates?: readonly PickableSet[]
  /** The keep / move buttons; a slot so this stays storyable without
   *  server actions (see .claude/skills/preview-ui). */
  actions?: ReactNode
  /** Link component for the title and preview: the page passes Next's
   *  `Link`; stories use a plain anchor. */
  LinkComponent?: ComponentType<{ href: string; style?: CSSProperties; children: ReactNode }>
}

function PlainLink({ href, style, children }: { href: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a href={href} style={style}>
      {children}
    </a>
  )
}

/**
 * One set in "Trenger tilsyn": a preview of its first page, the best title
 * guess, why Notegruva was unsure, and the director's two choices.
 */
export function ReviewCard({
  id,
  title,
  reason,
  fileCount,
  previewFileId,
  previewVersion,
  previewSrc,
  processing,
  candidates = [],
  actions,
  LinkComponent = PlainLink,
}: ReviewCardProps) {
  const Link = LinkComponent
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
      <Link href={`/notesett/${id}`} style={{ flexShrink: 0, textDecoration: "none" }}>
        <div
          style={{
            width: 72,
            height: 96,
            borderRadius: "var(--radius-2)",
            overflow: "hidden",
            background: "var(--gray-3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {previewFileId ? (
            <img
              src={previewSrc ?? fileImageUrl(previewFileId, "preview", previewVersion)}
              onError={fallBackToImageRoute(previewFileId, "preview", previewVersion)}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <Text size="1" color="gray" align="center" style={{ padding: 4, lineHeight: 1.2 }}>
              Ingen bilde
            </Text>
          )}
        </div>
      </Link>
      <Flex direction="column" gap="1" style={{ flex: 1, minWidth: 180 }}>
        <Link href={`/notesett/${id}`} style={{ color: "inherit", textDecoration: "none" }}>
          <Text
            size="3"
            weight="medium"
            style={{
              fontStyle: title ? "normal" : "italic",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              display: "block",
            }}
          >
            {title || "Uten tittel"}
          </Text>
        </Link>
        <Flex gap="2" align="center" wrap="wrap">
          <Badge color="amber" variant="soft" size="1">
            {REVIEW_REASON_TEXT[reason] ?? reason}
          </Badge>
          <Text size="1" color="gray">
            {fileCount} {fileCount === 1 ? "side" : "sider"}
            {processing ? " · behandles" : ""}
          </Text>
        </Flex>
        <ReviewCandidatesLine candidates={candidates} LinkComponent={Link} />
      </Flex>
      {actions && <div style={{ flexShrink: 0 }}>{actions}</div>}
    </Flex>
  )
}
