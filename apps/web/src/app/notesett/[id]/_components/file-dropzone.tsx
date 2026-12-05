"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Text, Flex } from "@radix-ui/themes"

interface FileDropzoneProps {
  onFilesDropped: (files: File[]) => void
  children: ReactNode
}

// What the pipeline reads (lib/ingest-intake.ts classifyUpload): PDF, and
// the image types sharp decodes. HEIC is deliberately not here.
const ACCEPTED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/tiff",
  "image/bmp",
  "image/webp",
  "application/pdf",
])
const ACCEPTED_EXT = /\.(png|jpe?g|tiff?|bmp|webp|pdf)$/i

/** `accept` for a file input, matching the drop filter above. */
export const UPLOAD_ACCEPT =
  ".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,application/pdf,image/png,image/jpeg,image/tiff,image/bmp,image/webp"

/** The file types, as the UI names them. */
export const UPLOAD_TYPES_TEXT = "PDF, PNG, JPG, TIFF, BMP eller WebP"

function isAccepted(file: File): boolean {
  return ACCEPTED_MIME.has(file.type) || ACCEPTED_EXT.test(file.name)
}

function isFileDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types
  if (!types) return false
  for (let i = 0; i < types.length; i++) {
    if (types[i] === "Files") return true
  }
  return false
}

function entryToFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject)
  })
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject)
  })
}

async function walkEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await entryToFile(entry as FileSystemFileEntry)
    out.push(file)
    return
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // readEntries returns at most ~100 entries per call — loop until empty.
    while (true) {
      const batch = await readEntries(reader)
      if (batch.length === 0) break
      await Promise.all(batch.map((child) => walkEntry(child, out)))
    }
  }
}

async function collectFiles(entries: FileSystemEntry[]): Promise<File[]> {
  const out: File[] = []
  await Promise.all(entries.map((entry) => walkEntry(entry, out)))
  return out
}

export function FileDropzone({ onFilesDropped, children }: FileDropzoneProps) {
  const [isDragActive, setIsDragActive] = useState(false)
  const enterCountRef = useRef(0)
  const onFilesDroppedRef = useRef(onFilesDropped)

  useEffect(() => {
    onFilesDroppedRef.current = onFilesDropped
  }, [onFilesDropped])

  useEffect(() => {
    function handleDragEnter(event: DragEvent) {
      if (!isFileDrag(event)) return
      event.preventDefault()
      enterCountRef.current += 1
      if (enterCountRef.current === 1) setIsDragActive(true)
    }

    function handleDragOver(event: DragEvent) {
      if (!isFileDrag(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    }

    function handleDragLeave(event: DragEvent) {
      if (!isFileDrag(event)) return
      enterCountRef.current = Math.max(0, enterCountRef.current - 1)
      if (enterCountRef.current === 0) setIsDragActive(false)
    }

    function handleDrop(event: DragEvent) {
      if (!isFileDrag(event)) return
      event.preventDefault()
      enterCountRef.current = 0
      setIsDragActive(false)

      const dt = event.dataTransfer
      if (!dt) return

      // Snapshot directory entries synchronously — DataTransferItem is invalidated
      // after the handler returns, but FileSystemEntry handles remain walkable.
      const entries: FileSystemEntry[] = []
      if (dt.items && dt.items.length > 0) {
        for (let i = 0; i < dt.items.length; i++) {
          const item = dt.items[i]
          if (typeof item.webkitGetAsEntry === "function") {
            const entry = item.webkitGetAsEntry()
            if (entry) entries.push(entry)
          }
        }
      }
      const fallbackFiles: File[] = []
      if (entries.length === 0 && dt.files) {
        for (let i = 0; i < dt.files.length; i++) fallbackFiles.push(dt.files[i])
      }

      void (async () => {
        const collected =
          entries.length > 0 ? await collectFiles(entries) : fallbackFiles
        const accepted = collected.filter(isAccepted)
        if (accepted.length > 0) onFilesDroppedRef.current(accepted)
      })()
    }

    function handleWindowBlur() {
      enterCountRef.current = 0
      setIsDragActive(false)
    }

    window.addEventListener("dragenter", handleDragEnter)
    window.addEventListener("dragover", handleDragOver)
    window.addEventListener("dragleave", handleDragLeave)
    window.addEventListener("drop", handleDrop)
    window.addEventListener("blur", handleWindowBlur)

    return () => {
      window.removeEventListener("dragenter", handleDragEnter)
      window.removeEventListener("dragover", handleDragOver)
      window.removeEventListener("dragleave", handleDragLeave)
      window.removeEventListener("drop", handleDrop)
      window.removeEventListener("blur", handleWindowBlur)
    }
  }, [])

  return (
    <div style={{ position: "relative", minHeight: "100%", flex: 1 }}>
      {isDragActive && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "var(--accent-a3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: "3px dashed var(--accent-9)",
            pointerEvents: "none",
          }}
        >
          <Flex direction="column" align="center" gap="2">
            <Text size="6" weight="bold" color="orange">
              Slipp filer her...
            </Text>
            <Text size="3" color="gray">
              {UPLOAD_TYPES_TEXT}
            </Text>
          </Flex>
        </div>
      )}

      {children}
    </div>
  )
}
