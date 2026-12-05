"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import type { RescanSet } from "@/lib/rescan-list"
import { clearRescan } from "../actions"
import { RescanListView } from "./rescan-list-view"

/** The rescan list wired to its server action. */
export function RescanList({ sets }: { sets: RescanSet[] }) {
  const router = useRouter()
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  return (
    <RescanListView
      sets={sets}
      pending={pending}
      LinkComponent={Link}
      onClear={(noteSetId, voice) => {
        const id = `${noteSetId}|${voice.key}`
        setPending((prev) => new Set([...prev, id]))
        void clearRescan(
          noteSetId,
          voice.pages.map((p) => p.id),
        )
          .then(() => router.refresh())
          .catch(() => undefined)
          .finally(() => setPending((prev) => new Set([...prev].filter((k) => k !== id))))
      }}
    />
  )
}
