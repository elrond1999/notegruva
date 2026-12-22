"use client"

import { useMemo } from "react"
import Link from "next/link"
import { Lightbox } from "@/app/_components/lightbox"
import { LightboxSavesContext, type LightboxSaves } from "@/app/_components/lightbox-saves"
import { applyPatches } from "@/app/_components/save-queue"
import { TextGatherProvider } from "@/app/_components/text-gather-host"
import { afterSaves, useSaveView } from "@/app/_components/use-save-queue"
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
import { createId } from "@/lib/ids"
import { renderImageEdit } from "@/lib/image-edit-render"
import { STAGING_HREF } from "@/lib/staging-href"
import { loadImage, rotatePages } from "@/lib/staging-rotate"
import { StagingAreaView } from "./staging-area-view"
import {
  ignoreStagedPages,
  lightboxPatch,
  rescanStagedPages,
  withoutStagedPages,
  withoutSuggestion,
} from "./staging-patches"

const ABOUT = { label: "Usorterte sider", href: STAGING_HREF }

/**
 * The staging area wired to its server actions. What a member decides about
 * pages shows at once and is saved behind (save-queue.ts). Reading, turning
 * and sorting pages again give an answer only the server has, so those wait,
 * after everything that is on its way.
 */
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
  const { saves, patches } = useSaveView<StagingAreaData>("staging", ABOUT, area)
  const shown = useMemo(() => applyPatches(area, patches), [area, patches])
  const lightboxSaves = useMemo<LightboxSaves>(
    () => ({
      save: ({ change, failText, run, onFailed }) =>
        saves.save({ failText, patch: lightboxPatch(change), quiet: true, run, onFailed }),
      hold: saves.hold,
    }),
    [saves],
  )

  return (
    <LightboxSavesContext.Provider value={lightboxSaves}>
      <StagingAreaView
        area={shown}
        pickable={pickable}
        onPlace={(fileIds, target, then) => {
          // The new set's id is made here, so a save sent again finds the set
          // the first one made (lib/move-once.ts).
          const noteSetId = target.kind === "new" ? createId() : target.noteSetId
          saves.save({
            failText: fileIds.length === 1 ? "Kunne ikke legge siden i notesettet." : "Kunne ikke legge sidene i notesettet.",
            patch: withoutStagedPages(fileIds),
            run: () => placePages(fileIds, target.kind === "new" ? { kind: "new", id: noteSetId } : target),
            onSaved: then.onSaved,
            onFailed: then.onFailed,
          })
          return noteSetId
        }}
        onAccept={(fileIds, noteSetId, then) =>
          saves.save({
            failText: "Kunne ikke legge sidene i notesettet.",
            patch: withoutStagedPages(fileIds),
            run: () => acceptSuggestion(fileIds, noteSetId),
            onSaved: then.onSaved,
            onFailed: then.onFailed,
          })
        }
        onDismiss={(fileIds, noteSetIds) =>
          saves.save({
            failText: "Kunne ikke lagre «Ikke her».",
            patch: withoutSuggestion(fileIds, noteSetIds),
            run: async () => {
              for (const noteSetId of noteSetIds) await dismissSuggestion(fileIds, noteSetId)
            },
          })
        }
        onIgnore={(fileIds, ignored, then) =>
          saves.save({
            failText: ignored ? "Kunne ikke ignorere sidene." : "Kunne ikke ta med sidene igjen.",
            patch: ignoreStagedPages(fileIds, ignored),
            run: () => ignorePages(fileIds, ignored),
            onFailed: then.onFailed,
          })
        }
        onRescan={(fileIds, requested, then) =>
          saves.save({
            failText: "Kunne ikke lagre merket for ny skann.",
            patch: rescanStagedPages(fileIds, requested),
            run: () => markPagesRescan(fileIds, requested),
            onFailed: then.onFailed,
          })
        }
        // These call revalidatePath("/filer"), so their answer already carries
        // this page drawn again. A router.refresh() on top would load it twice.
        onRerunOcr={(fileIds) => afterSaves(() => rerunOcr(fileIds))}
        onResort={(fileIds) => afterSaves(() => resortPages(fileIds))}
        onRotate={(pages, rotation) =>
          afterSaves(() =>
            rotatePages(pages, rotation, {
              render: async (page, edit) =>
                renderImageEdit(await loadImage(editableImageUrl(page.id, page.updatedAt)), edit),
              store: storeImageEdit,
              apply: applyImageEdit,
              read: readEditedPages,
            }),
          )
        }
        lightbox={(props, onGathered) => (
          <TextGatherProvider enabled={canGather} onSet={null} onGathered={onGathered}>
            <Lightbox {...props} />
          </TextGatherProvider>
        )}
        LinkComponent={Link}
      />
    </LightboxSavesContext.Provider>
  )
}
