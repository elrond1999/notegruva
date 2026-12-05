"use client"

import { Fragment, type ComponentType, type CSSProperties, type ReactNode } from "react"
import { Text } from "@radix-ui/themes"
import { pickableSetLabel, type PickableSet } from "./note-set-picker-model"

export type ReviewLink = ComponentType<{ href: string; style?: CSSProperties; children: ReactNode }>

function PlainLink({ href, style, children }: { href: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a href={href} style={style}>
      {children}
    </a>
  )
}

/**
 * "Ligner på: Frozen (arr. X)": the sets review thinks the pages belong to,
 * each a link, so the director can check before moving the pages.
 */
export function ReviewCandidatesLine({
  candidates,
  LinkComponent = PlainLink,
}: {
  candidates: readonly PickableSet[]
  LinkComponent?: ReviewLink
}) {
  if (candidates.length === 0) return null
  const Link = LinkComponent
  return (
    <Text size="2" color="gray">
      Ligner på:{" "}
      {candidates.map((set, i) => (
        <Fragment key={set.id}>
          {i > 0 && ", "}
          <Link href={`/notesett/${set.id}`} style={{ color: "var(--accent-11)", fontWeight: 500 }}>
            {pickableSetLabel(set)}
          </Link>
        </Fragment>
      ))}
    </Text>
  )
}
