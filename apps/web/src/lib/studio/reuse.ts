import { createHash } from "node:crypto"
import { and, desc, eq, sql } from "drizzle-orm"
import { studioReader } from "@notegruva/vlm"
import { db } from "@/db"
import { studioVersions as versions } from "@/db/schema"
import { getStorage, type StorageMode } from "@/lib/storage"
import { prompt } from "@/app/api/notestudio/read/transcript"
import type { Voice } from "./types"

const scorePrompt =
  prompt.replace("one scanned band part", "all instruments of a scanned conductor score") +
  ' For this score, wrap the result as {"parts":[...]} using the above schema for each printed instrument in top-to-bottom order, combining successive systems. Add a name and integer shift (semitones from written to concert pitch) to each. Keep identical bar counts. Use the same labels for abbreviated names. Never combine staves belonging to different instruments.'

export type PagePlan = { hash: string; reuse?: string; target?: number }

export function instructions(voice: Voice, target?: number, index = 0) {
  if (voice.score) return scorePrompt
  if (!target) return prompt
  const context =
    voice.pages.length === 1
      ? `The other parts suggest ${target} written measures here.`
      : `This is page ${index + 1} of ${voice.pages.length}. The other parts suggest ${target} written measures across ALL pages, not on this page. Transcribe only this page.`
  return (
    prompt +
    " Recheck the printed barlines, pickup, coda, repeated measures and multi-bar rests against the image. " +
    context +
    " Use that count only if supported by the page. Never pad with invented bars, drop music, or change durations to fit."
  )
}

export function fingerprint(image: Buffer, voice: Voice, index: number, target?: number) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "studio-v1",
        studioReader,
        instructions(voice, target, index),
        voice.id,
        voice.shift,
        voice.pages[index],
      ]),
    )
    .update(image)
    .digest("hex")
}

const scope = (set: string, voice: string) =>
  and(
    eq(versions.setId, set),
    eq(versions.voice, voice),
    eq(versions.status, "ready"),
    eq(versions.source, "openai"),
  )

// Fetch only identifiers and hashes during review. Never send XML or hashes to the browser.
export async function planVoice(
  set: string,
  mode: StorageMode,
  voice: Voice,
  force: boolean,
  target?: number,
) {
  const prior =
    force || target
      ? []
      : await db
          .select({
            id: versions.id,
            pages: versions.pages,
            hashes: sql<string[]>`array(
              select entry->>'hash'
              from jsonb_array_elements(
                case when jsonb_typeof(${versions.details})='array'
                  then ${versions.details} else '[]'::jsonb end
              ) entry
            )`,
          })
          .from(versions)
          .where(scope(set, voice.id))
          .orderBy(desc(versions.createdAt))
  const plan: PagePlan[] = []
  for (const [index, page] of voice.pages.entries()) {
    const image = await getStorage(mode).read(page, "cleaned")
    const hash = fingerprint(image, voice, index, target)
    const reuse = prior.find((r) => r.hashes.includes(hash))?.id
    plan.push({ hash, reuse, target })
  }
  const complete = prior.some(
    (r) => r.pages.length === plan.length && plan.every((p, i) => p.hash === r.hashes[i]),
  )
  return { plan, complete }
}

export async function cachedPage(set: string, voice: string, plan: PagePlan) {
  const [row] = await db
    .select({ xml: versions.xml, details: versions.details, pages: versions.pages })
    .from(versions)
    .where(and(scope(set, voice), eq(versions.id, plan.reuse!)))
  const detail = Array.isArray(row?.details) && row.details.find((d) => d.hash === plan.hash)
  const xml = detail && (row.pages.length === 1 ? row.xml : detail.pageXml)
  if (typeof xml !== "string" || !xml) throw Error("changed")
  return xml
}
