import { useEffect, useState } from "react"
import { nextFactIndex } from "./header-stats-model"

/**
 * An index that steps through `count` items every `everyMs` while `active`,
 * wrapping around. It starts at 0 on the server and in the browser, so the
 * first render matches. When the list gets shorter the index is folded back
 * into it.
 */
export function useRotatingIndex(count: number, active: boolean, everyMs: number): number {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (!active || count <= 1) return
    const timer = setInterval(() => setIndex((i) => nextFactIndex(i, count)), everyMs)
    return () => clearInterval(timer)
  }, [active, count, everyMs])
  return count === 0 ? 0 : index % count
}
