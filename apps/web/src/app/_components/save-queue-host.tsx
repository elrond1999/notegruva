"use client"

import { useEffect } from "react"
import Link from "next/link"
import { BackgroundSavesIndicator } from "./background-saves-indicator"
import { saveQueue, useSaveStatus } from "./use-save-queue"

const LEAVE_WHILE_SAVING = "Endringer lagres fortsatt. Vil du forlate siden?"

/** The tab's saves in the top bar, on every page. A set's page shows them by
 *  its title instead, and hides this one (globals.css, `.top-bar-saves`). */
export function SaveQueueHost() {
  const status = useSaveStatus()
  const saving = status.running > 0

  // Saves go on when the member moves within the app; only closing the tab
  // or reloading would cut them off.
  useEffect(() => {
    if (!saving) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = LEAVE_WHILE_SAVING
      return LEAVE_WHILE_SAVING
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [saving])

  return (
    <div className="top-bar-saves">
      <BackgroundSavesIndicator status={status} onDismiss={saveQueue.dismissError} LinkComponent={Link} />
    </div>
  )
}
