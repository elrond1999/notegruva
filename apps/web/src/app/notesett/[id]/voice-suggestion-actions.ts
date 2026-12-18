"use server"

import { revalidatePath } from "next/cache"
import { planVoiceSuggestions, saveVoiceSuggestions, type VoiceSuggestionChoice } from "@/lib/classify-voices"
import { observe, recordManualAction } from "@/lib/manual-actions"
import { requireEditableNoteSet } from "@/lib/note-set-access"
import { refreshVoiceSummary } from "@/lib/voice-summary"

export async function previewVoiceSuggestions(noteSetId: string) {
  const orgId = await requireEditableNoteSet(noteSetId)
  const plan = await planVoiceSuggestions(noteSetId, orgId)
  return plan?.map((p) => p.view) ?? null
}

export async function applyVoiceSuggestions(noteSetId: string, choices: VoiceSuggestionChoice[]) {
  const orgId = await requireEditableNoteSet(noteSetId)
  if (!Array.isArray(choices) || choices.some((c) =>
    !c || typeof c.fileId !== "string" || typeof c.token !== "string" || !/^[a-f0-9]{64}$/.test(c.token)
  )) return null

  const seen = await observe(noteSetId, choices.map((c) => c.fileId))
  const result = await saveVoiceSuggestions(noteSetId, orgId, choices)
  if (!result) return null

  const { saved, skipped } = result
  if (saved.length > 0) {
    await recordManualAction({
      action: "page.voice.set",
      orgId,
      noteSetId,
      fileIds: saved.map((p) => p.fileId),
      seen,
      after: { choices: saved },
    })
    await refreshVoiceSummary(noteSetId)
    revalidatePath(`/notesett/${noteSetId}`)
    revalidatePath("/notesett")
  }
  return { saved: saved.length, skipped }
}
