"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { Lightbox } from "@/app/_components/lightbox"
import { TextGatherProvider } from "@/app/_components/text-gather-host"
import type { PickableSet } from "@/app/notesett/_components/note-set-picker"
import type { StagingArea as StagingAreaData } from "@/lib/staging-area"
import {
  acceptSuggestion,
  dismissSuggestion,
  ignorePages,
  markPagesRescan,
  placePages,
  readEditedPages,
  rerunOcr,
  resortPages,
} from "@/app/filer/actions"
import { applyImageEdit, storeImageEdit } from "@/app/notesett/[id]/actions"
import { editableImageUrl } from "@/lib/file-image"
import { renderImageEdit } from "@/lib/image-edit-render"
import { loadImage, rotatePages } from "@/lib/staging-rotate"
import { StagingAreaView } from "./staging-area-view"

/** The staging area wired to its server actions. */
export function StagingArea({
  area,
  pickable,
  canGather,
}: {
  area: StagingAreaData
  pickable: PickableSet[]
  /** The org has the `gather` flag: lines of text on a page can be tapped. */
  canGather: boolean
}) {
  const router = useRouter()
  return (
    <StagingAreaView
      area={area}
      pickable={pickable}
      onPlace={async (fileIds, target) => {
        const result = await placePages(fileIds, target)
        router.refresh()
        return result
      }}
      onAccept={async (fileIds, noteSetId) => {
        const result = await acceptSuggestion(fileIds, noteSetId)
        router.refresh()
        return result
      }}
      onDismiss={async (fileIds, noteSetIds) => {
        for (const noteSetId of noteSetIds) await dismissSuggestion(fileIds, noteSetId)
        router.refresh()
      }}
      onRerunOcr={async (fileIds) => {
        const result = await rerunOcr(fileIds)
        router.refresh()
        return result
      }}
      onResort={async (fileIds) => {
        const result = await resortPages(fileIds)
        router.refresh()
        return result
      }}
      onRotate={async (pages, rotation) => {
        const result = await rotatePages(pages, rotation, {
          render: async (page, edit) => renderImageEdit(await loadImage(editableImageUrl(page.id, page.updatedAt)), edit),
          store: storeImageEdit,
          apply: applyImageEdit,
          read: readEditedPages,
        })
        router.refresh()
        return result
      }}
      onIgnore={async (fileIds, ignored) => {
        const result = await ignorePages(fileIds, ignored)
        router.refresh()
        return result
      }}
      onRescan={async (fileIds, requested) => {
        const result = await markPagesRescan(fileIds, requested)
        router.refresh()
        return result
      }}
      lightbox={(props, onGathered) => (
        <TextGatherProvider
          enabled={canGather}
          onSet={null}
          onGathered={(result) => {
            onGathered(result)
            router.refresh()
          }}
        >
          <Lightbox {...props} />
        </TextGatherProvider>
      )}
      LinkComponent={Link}
    />
  )
}
