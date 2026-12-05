"use client"

import { errorMessage } from "@/lib/error-message"
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useRouter } from "next/navigation"
import { Flex, Text } from "@radix-ui/themes"
import { FileDropzone } from "@/app/notesett/[id]/_components/file-dropzone"
import { UploadProgressBar } from "@/app/_components/upload-progress-bar"
import { xhrUpload } from "@/app/_components/sse"
import { openUploadBatch } from "@/app/actions"

/** Keeps the staging set's upload gate alive; below its 30 s TTL. */
const GATE_HEARTBEAT_MS = 10_000

interface Progress {
  uploadedBytes: number
  totalBytes: number
  filesUploaded: number
  totalFiles: number
}

/** The home page's uploader, for a button that opens a file picker: the same
 *  path a drop takes. */
export interface HomeUpload {
  upload: (files: File[]) => void
  busy: boolean
  /** Uploads are refused (a demo org out of room); the picker is disabled. */
  locked: boolean
}

const HomeUploadContext = createContext<HomeUpload | null>(null)

export function useHomeUpload(): HomeUpload | null {
  return useContext(HomeUploadContext)
}

/**
 * The home page's drop zone. Files dropped here do not go into a chosen note
 * set: they become an upload batch, and once every file has landed Notegruva
 * sorts the pages into note sets itself (new, existing, or "Trenger tilsyn").
 * The director stays on the home page; the batch shows as one processing set
 * until it has been sorted. See docs/spec.md, *Batch ingestion*.
 *
 * `lockedMessage` refuses every drop with that message instead of uploading
 * (a demo org with no room left, lib/org-plan.ts). The server refuses too.
 */
export function HomeDropzone({
  children,
  lockedMessage = null,
}: {
  children: ReactNode
  lockedMessage?: string | null
}) {
  const router = useRouter()
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const handleFilesDropped = useCallback(
    async (dropped: File[]) => {
      if (busy.current || dropped.length === 0) return
      if (lockedMessage) {
        setError(lockedMessage)
        return
      }
      busy.current = true
      setError(null)
      // Sorting follows upload order, and a dropped folder is read in no
      // particular order. Scanners number their files, so sort by name.
      const files = [...dropped].sort((a, b) =>
        a.name.localeCompare(b.name, "nb", { numeric: true }),
      )
      const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
      setProgress({ uploadedBytes: 0, totalBytes, filesUploaded: 0, totalFiles: files.length })

      let noteSetId: string | null = null
      let heartbeat: ReturnType<typeof setInterval> | null = null
      const sendGate = (uploading: boolean) =>
        fetch("/api/ingest/uploading", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ noteSetId, uploading }),
          keepalive: true,
        }).catch(() => undefined)

      try {
        noteSetId = (await openUploadBatch()).noteSetId
        router.refresh()
        void sendGate(true)
        heartbeat = setInterval(() => void sendGate(true), GATE_HEARTBEAT_MS)

        let sentBefore = 0
        for (const [index, file] of files.entries()) {
          const form = new FormData()
          form.append("file", file)
          form.append("noteSetId", noteSetId)
          const response = await xhrUpload("/api/ingest", form, {
            onUploadProgress: (loaded, total) =>
              setProgress({
                uploadedBytes: sentBefore + (total > 0 ? (loaded / total) * file.size : 0),
                totalBytes,
                filesUploaded: index,
                totalFiles: files.length,
              }),
            // PDF uploads stream page events; the home page doesn't need them.
            onSSE: () => undefined,
          })
          if (!response.ok) throw new Error(`Opplasting av ${file.name} feilet (${response.status})`)
          sentBefore += file.size
        }
      } catch (err) {
        setError(errorMessage(err, "Opplastingen feilet"))
      } finally {
        if (heartbeat) clearInterval(heartbeat)
        // Closes the batch: whatever landed is sorted into note sets.
        if (noteSetId) await sendGate(false)
        setProgress(null)
        busy.current = false
        router.refresh()
      }
    },
    [router, lockedMessage],
  )

  const homeUpload = useMemo<HomeUpload>(
    () => ({
      upload: (files) => void handleFilesDropped(files),
      busy: progress !== null,
      locked: lockedMessage !== null,
    }),
    [handleFilesDropped, progress, lockedMessage],
  )

  return (
    <HomeUploadContext.Provider value={homeUpload}>
    <FileDropzone onFilesDropped={handleFilesDropped}>
      {(progress || error) && (
        <Flex
          direction="column"
          align="center"
          gap="2"
          p="4"
          mb="5"
          style={{
            background: "var(--gray-1)",
            border: "1px solid var(--gray-a5)",
            borderRadius: "var(--radius-4)",
          }}
        >
          {progress && <UploadProgressBar {...progress} />}
          {progress && (
            <Text size="1" color="gray">
              Notegruva sorterer filene i notesett når alt er lastet opp.
            </Text>
          )}
          {error && (
            <Text size="2" color="red">
              {error}
            </Text>
          )}
        </Flex>
      )}
      {children}
    </FileDropzone>
    </HomeUploadContext.Provider>
  )
}
