"use client"

import { useRef } from "react"
import { Button } from "@radix-ui/themes"
import { useHomeUpload } from "./home-dropzone"
import { UPLOAD_ACCEPT } from "@/app/notesett/[id]/_components/file-dropzone"

/**
 * The files view's primary action: pick files from disk. They take exactly
 * the drop path (one upload batch, sorted into note sets once landed), so a
 * director who never drags anything still gets the sorting. The home page's
 * "Last opp filer" is a link here instead (upload-files-link.tsx). Renders
 * disabled outside the HomeDropzone provider, while an upload is running, or
 * when uploads are locked (a demo org out of room).
 */
export function UploadFilesButton({
  size = "3",
  variant = "solid",
}: {
  size?: "2" | "3"
  variant?: "solid" | "soft"
}) {
  const upload = useHomeUpload()
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        style={{ display: "none" }}
        onChange={(e) => {
          const list = e.target.files
          if (list && list.length > 0) upload?.upload(Array.from(list))
          e.target.value = ""
        }}
      />
      <Button
        size={size}
        variant={variant}
        disabled={!upload || upload.busy || upload.locked}
        onClick={() => inputRef.current?.click()}
      >
        Last opp filer
      </Button>
    </>
  )
}
