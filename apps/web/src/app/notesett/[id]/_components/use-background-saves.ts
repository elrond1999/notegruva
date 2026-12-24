"use client"

import { createContext, useContext, useMemo } from "react"
import type { PageEntry } from "@/app/_components/types"
import type { LightboxChange, LightboxSaves } from "@/app/_components/lightbox-saves"
import type { SavePatch } from "@/app/_components/save-queue"
import type { ViewSaves } from "@/app/_components/use-save-queue"
import { setVerdicts, swapVersion } from "./set-view-patches"
import type { ExpectedInstrument } from "./voice-validation-summary"

/** What the set's page shows that a small change can patch before it is saved. */
export interface SetView {
  pages: PageEntry[]
  coverFileId: string | null
  expectedInstruments: ExpectedInstrument[] | null
}

/** The set's page in the tab's save queue (app/_components/use-save-queue.ts). */
export type BackgroundSaves = ViewSaves<SetView>

/** Provided by the set's page. Null in Storybook and in the staging area,
 *  which has its own data and patches (filer/_components/staging-patches.ts). */
export const BackgroundSavesContext = createContext<BackgroundSaves | null>(null)

export function useBackgroundSavesContext(): BackgroundSaves | null {
  return useContext(BackgroundSavesContext)
}

export function setViewKey(noteSetId: string): string {
  return `set:${noteSetId}`
}

const lightboxPatch = (change: LightboxChange): SavePatch<SetView> =>
  change.kind === "version"
    ? swapVersion(change.keep, change.demote)
    : setVerdicts(change.verdicts, change.useInstead)

/** What is decided in a lightbox on the set's page. It is shown there
 *  already, so the page takes it, and its one refresh, when it closes. */
export function useLightboxSavesOnSet(saves: BackgroundSaves): LightboxSaves {
  return useMemo(
    () => ({
      save: ({ change, failText, run, onFailed }) =>
        saves.save({ failText, patch: lightboxPatch(change), quiet: true, run, onFailed }),
      hold: saves.hold,
    }),
    [saves],
  )
}
