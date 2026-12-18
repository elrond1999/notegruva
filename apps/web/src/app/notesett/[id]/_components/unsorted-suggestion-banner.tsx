"use client"

import { useState, type AnchorHTMLAttributes, type ComponentType } from "react"
import { Button, Flex, Text } from "@radix-ui/themes"
import { PageThumbnail } from "@/app/_components/page-thumbnail"
import type { StagingPage } from "@/lib/staging-area"
import { pagesText, suggestionBannerTitle } from "@/lib/staging-suggestion-text"
import { SuggestionPagePreview } from "./suggestion-page-preview"

// Takes every anchor attribute, so `Button asChild` can style it.
type LinkLike = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>
const PlainLink: LinkLike = (props) => <a {...props} />

/** How many of the pages the banner shows as thumbnails. */
const SHOWN = 6

/**
 * Pages in the staging area (*Usorterte sider*) that may belong to this set,
 * by the same catalog number or the same title (docs/use-cases.md, UC-7).
 * Offers to add them, to look at them where they lie, or to say they do not
 * belong here. A thumbnail opens a small preview on this page
 * (suggestion-page-preview.tsx) that steps through every suggested page.
 * Presentational; unsorted-suggestion-item.tsx wires the server
 * actions, so this stays storyable.
 */
export function UnsortedSuggestionBanner({
  pages,
  reason,
  seeHref,
  busy,
  error,
  onAccept,
  onDismiss,
  LinkComponent: Link = PlainLink,
}: {
  pages: StagingPage[]
  /** Why: "samme tittel «Loch Lomond»" (lib/staging-suggestion-text.ts). */
  reason: string
  /** The staging area, where the pages can be looked at and placed one by one. */
  seeHref: string
  busy: boolean
  error: string | null
  onAccept: () => void
  onDismiss: () => void
  LinkComponent?: LinkLike
}) {
  const more = pages.length - SHOWN
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const closeThen = (action: () => void) => () => {
    setPreviewIndex(null)
    action()
  }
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
      <Flex direction="column" gap="2" style={{ flex: 1, minWidth: 260 }}>
        <Flex direction="column" gap="1">
          <Text size="3" weight="medium">
            {suggestionBannerTitle(pages.length)}
          </Text>
          <Text size="2" color="gray">
            {pages.length === 1 ? "Den har" : "De har"} {reason}. Legg {pages.length === 1 ? "den" : "dem"} til, så
            blir notesettet analysert på nytt.
          </Text>
          {error && (
            <Text size="2" color="red">
              {error}
            </Text>
          )}
        </Flex>
        <Flex gap="2" align="center" wrap="wrap">
          {pages.slice(0, SHOWN).map((page, i) => (
            <div key={page.id} style={{ width: 48, flexShrink: 0 }}>
              <PageThumbnail
                compact
                showCategory={false}
                onClick={() => setPreviewIndex(i)}
                page={{
                  id: page.id,
                  name: page.name,
                  jobId: "",
                  cleanStatus: page.status === "done" ? "done" : page.status === "failed" ? "failed" : "queued",
                  activeStage: null,
                  updatedAt: page.updatedAt ?? undefined,
                  images: page.images,
                }}
              />
            </div>
          ))}
          {more > 0 && (
            <Button size="1" variant="ghost" color="gray" onClick={() => setPreviewIndex(SHOWN)}>
              +{more}
            </Button>
          )}
        </Flex>
      </Flex>
      <Flex gap="2" align="center" wrap="wrap" style={{ flexShrink: 0 }}>
        <Button size="1" variant="ghost" color="gray" disabled={busy} onClick={onDismiss}>
          Ikke her
        </Button>
        <Button size="1" variant="soft" asChild>
          <Link href={seeHref}>Se sidene</Link>
        </Button>
        <Button size="1" variant="solid" color="bronze" loading={busy} onClick={onAccept}>
          Legg til {pagesText(pages.length)}
        </Button>
      </Flex>
      <SuggestionPagePreview
        pages={pages}
        index={previewIndex}
        onIndexChange={setPreviewIndex}
        onClose={() => setPreviewIndex(null)}
        busy={busy}
        onAccept={closeThen(onAccept)}
        onDismiss={closeThen(onDismiss)}
      />
    </Flex>
  )
}
