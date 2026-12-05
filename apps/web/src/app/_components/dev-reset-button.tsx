"use client"

import { useState, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@radix-ui/themes"

const subscribeNoop = () => () => {}
const getIsLocalhost = () => window.location.hostname === "localhost"
const getServerSnapshot = () => false

export function DevResetButton() {
  const isLocalhost = useSyncExternalStore(subscribeNoop, getIsLocalhost, getServerSnapshot)
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  if (!isLocalhost) return null

  async function handleReset() {
    if (!confirm("Slett alle data? (DB + blobs)")) return
    setLoading(true)
    try {
      await fetch("/api/dev/reset", { method: "DELETE" })
      router.push("/notesett")
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button
      size="1"
      variant="soft"
      color="red"
      onClick={handleReset}
      loading={loading}
    >
      Nullstill data
    </Button>
  )
}
