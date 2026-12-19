import { stagingStudioEnabled } from "@notegruva/vlm"
import { resolveSingleTitle } from "@/lib/set-labels"
import { and, eq, desc, sql, isNotNull, isNull, getTableColumns } from "drizzle-orm"
import { db } from "@/db"
import { files, noteSets, studioVersions as versions } from "@/db/schema"
import { loadVoiceValidation } from "@/lib/voice-summary"
import { customVoiceName, readVoiceNames, voiceNameId } from "@/lib/voice-names"
import { orgHasFeature } from "@/lib/org-features"
import { shiftFor, type Library, type Voice } from "./types"

export async function readerBlock(org: string, source: string) {
  if (source === "homr") {
    if (!process.env.STUDIO_HOMR_PYTHON) return "homr er ikke installert på denne serveren."
    const localOptIn = process.env.NODE_ENV === "development" && process.env.STUDIO_DEV_MUSIC_ORG === org
    return localOptIn || (await orgHasFeature(org, "music"))
      ? ""
      : "Organisasjonen må aktivere musikklesing for homr."
  }
  if (!(await orgHasFeature(org, "ai"))) return "Organisasjonen må aktivere AI-lesing."
  if (!stagingStudioEnabled()) return "OpenAI-lesing er bare tilgjengelig på staging."
  return process.env.OPENAI_API_KEY?.trim() ? "" : "OpenAI-nøkkel mangler på serveren."
}
export async function voices(setId: string, org: string) {
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, setId), eq(noteSets.orgId, org)),
    columns: {
      id: true,
      title: true,
      titleManual: true,
      typedFields: true,
      voiceNames: true,
      storageMode: true,
    },
  })
  if (!set) return null
  const validation = await loadVoiceValidation(setId)
  if (!validation) return null
  const active = await db
    .select({ id: files.id, originalName: files.originalName })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, setId),
        eq(files.status, "done"),
        isNotNull(files.cleanedBlobUrl),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )
  const ids = new Set(active.map((f) => f.id)),
    names = readVoiceNames(set.voiceNames)
  const rows = validation.scoreRow ? [validation.scoreRow, ...validation.orderedRows] : validation.orderedRows
  const list: Voice[] = []
  for (const r of rows) {
    const pages = r.pages.map((p) => p.id)
    if (!pages.length || !pages.every((p) => ids.has(p))) continue
    const v = r.instrument
    list.push({
      id: r.isScore ? "score" : voiceNameId(v),
      name: r.isScore ? "Partitur" : customVoiceName(names, v) || r.label,
      pages,
      score: !!r.isScore,
      shift: shiftFor(v.name, v.key, v.clef),
    })
  }
  const title = await resolveSingleTitle(org, setId, set)
  return { set, list, title }
}
export async function library(setId: string, org: string, admin: boolean): Promise<Library | null> {
  const data = await voices(setId, org)
  if (!data) return null
  const { xml, details, touchedAt, createdAt, setId: ignored, ...columns } = getTableColumns(versions)
  const rows = await db
    .select({ ...columns, createdAt, target: sql<number | null>`(${details}->0->>'target')::integer` })
    .from(versions)
    .where(eq(versions.setId, setId))
    .orderBy(desc(versions.createdAt))
  return {
    id: setId,
    title: data.title || "Uten tittel",
    admin,
    ai: admin ? await readerBlock(org, "openai") : "",
    homr: admin ? await readerBlock(org, "homr") : "",
    voices: data.list,
    versions: rows.map(({ createdAt, ...r }) => ({ ...r, date: createdAt.toISOString() })),
  }
}

export async function homrParent(set: string, voice: string, pages: string[], id: string) {
  const parent = await db.query.studioVersions.findFirst({
    where: and(
      eq(versions.id, id),
      eq(versions.setId, set),
      eq(versions.voice, voice),
      eq(versions.source, "homr"),
      eq(versions.status, "ready"),
    ),
    columns: { pages: true, xml: true },
  })
  return parent && JSON.stringify(parent.pages) === JSON.stringify(pages) ? parent.xml : null
}
