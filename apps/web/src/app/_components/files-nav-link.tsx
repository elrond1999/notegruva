"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { unsortedPageCount } from "@/app/filer/actions"
import { FilesNavLinkView } from "./files-nav-link-view"

/**
 * "Filer" in the top bar, with the number of pages waiting in the staging
 * area. The layout renders the first count; it is fetched again on every
 * navigation and once a minute, since sorting runs in the background and
 * the layout is not re-rendered when the page changes.
 */
export function FilesNavLink({ initial }: { initial: number }) {
  const [count, setCount] = useState(initial)
  const pathname = usePathname()
  useEffect(() => {
    let cancelled = false
    const refresh = () =>
      void unsortedPageCount()
        .then((n) => {
          if (!cancelled) setCount(n)
        })
        .catch(() => undefined)
    refresh()
    const timer = setInterval(refresh, 60_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [pathname])
  return <FilesNavLinkView unsorted={count} LinkComponent={Link} />
}
