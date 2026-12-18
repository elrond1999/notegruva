"use client"

import { useEffect, useState } from "react"

type Progress = "idle" | "pending" | "ready" | "changed" | "failed"

// Keep polling while the dialog is closed so review can continue.
export function useDownload(path: string) {
  const [job, setJob] = useState("")
  const [progress, setProgress] = useState<Progress>("idle")

  async function start(format: string) {
    setProgress("pending")
    setJob("")
    try {
      const response = await fetch(path + "?format=" + format, {
        method: "POST", headers: { "X-Notegruva-Download": "1" },
      })
      if (!response.ok) throw new Error()
      setJob((await response.json()).job)
    } catch {
      setProgress("failed")
    }
  }

  useEffect(() => {
    if (!job) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const response = await fetch(path + "?job=" + job, { signal: controller.signal })
        if (response.status === 202) {
          if (!controller.signal.aborted) timer = setTimeout(poll, 2000)
          return
        }
        const { status, lifetime } = await response.json()
        if (controller.signal.aborted) return
        if (response.ok && status === "ready") {
          setProgress("ready")
          timer = setTimeout(() => setProgress("idle"), Math.max(0, lifetime))
        } else {
          setProgress(status === "changed" ? "changed" : "failed")
        }
      } catch {
        if (!controller.signal.aborted) setProgress("failed")
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [job, path])

  return { start, progress, href: path + "?job=" + job + "&file=1" }
}
