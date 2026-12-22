/**
 * Moves of pages that may be asked for twice.
 *
 * The browser saves a move behind the page and sends it again when no answer
 * came (app/_components/save-queue.ts). The first one may have gone through:
 * only its answer was lost, or it is still running. So each move
 *
 * - names what it makes: the browser picks the id of the new set or batch
 *   (`browserId`), and a second insert of that id fails,
 * - happens in one transaction, so its pages are all moved or none are, and a
 *   second one that comes meanwhile waits on the rows of the first,
 * - and when it is refused, looks whether its pages are where it wanted them
 *   (`moveOnce`). Then the first one did the work, and the answer is the same.
 *
 * See docs/spec/processing-pipeline.md, *Fast requests on the web machine*.
 */
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { and, eq, inArray } from "drizzle-orm"
import { createId } from "@/lib/ids"

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
/** The database, or a transaction on it. */
export type DbOrTx = typeof db | Tx

const ID_FORMAT = /^[A-Za-z0-9_-]{21}$/

/** The id the browser picked for a new row, or a new one when it picked none. */
export function browserId(id: string | undefined): string {
  if (id === undefined) return createId()
  if (!ID_FORMAT.test(id)) throw new Error("Ugyldig id")
  return id
}

/** Run `move`. When it fails and `done` finds it done already, answer with that. */
export async function moveOnce<T>(move: () => Promise<T>, done: () => Promise<T | null>): Promise<T> {
  try {
    return await move()
  } catch (err) {
    const answer = await done()
    if (answer === null) throw err
    return answer
  }
}

/** Whether every one of these pages is in the set, and the set is the org's. */
export async function pagesAreIn(orgId: string, fileIds: string[], noteSetId: string): Promise<boolean> {
  const wanted = [...new Set(fileIds)]
  if (wanted.length === 0) return false
  const there = await db
    .select({ id: files.id })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(and(inArray(files.id, wanted), eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  return there.length === wanted.length
}
