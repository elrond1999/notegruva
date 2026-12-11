import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The manual action log (lib/manual-actions.ts) is only worth reading if it
// is complete. So every server action in the files below must write a row
// with `recordManualAction`, or be listed here with the reason it does not.

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const ACTION_FILES = [
  "app/actions.ts",
  "app/notesett/[id]/actions.ts",
  "app/filer/actions.ts",
  "app/ny-skann/actions.ts",
  "app/gather/actions.ts",
]

const NOT_LOGGED: Record<string, string> = {
  getFileStatuses: "a read",
  getNoteSetStatus: "a read",
  unsortedPageCount: "a read",
  gatherCount: "a read",
  rescanPageCount: "a read",
  kickCleanQueue: "a no-op",
  markNoteSetOpened: "opening the page is not an edit",
  deleteNoteSetAndLeave: "calls deleteNoteSet, which records",
  createNoteSet: "an upload, in ingest_batches and the set itself",
  createNoteSetForDrop: "an upload, in ingest_batches and the set itself",
  openUploadBatch: "an upload, in ingest_batches",
  closeBatchNow: "about a batch, not a note set",
  readEditedPages: "the read after Roter; each page's turn is recorded by storeImageEdit or applyImageEdit",
}

/** Each exported async function of a file, with its source text. */
function serverActions(file: string): Array<{ name: string; body: string }> {
  const source = readFileSync(join(srcRoot, file), "utf8")
  // A new top-level declaration starts at column 0 with one of these words.
  const chunks = source.split(/^(?=(?:export |async function |function |const |type |interface |\/\*\*))/m)
  return chunks.flatMap((chunk) => {
    const name = /^export async function (\w+)/.exec(chunk)?.[1]
    return name ? [{ name, body: chunk }] : []
  })
}

describe("manual action log coverage", () => {
  const actions = ACTION_FILES.flatMap((file) => serverActions(file).map((a) => ({ ...a, file })))

  it("finds the server actions", () => {
    expect(actions.length).toBeGreaterThan(40)
  })

  it("has every server action record what it did, or say why not", () => {
    const silent = actions
      .filter((a) => !a.body.includes("recordManualAction(") && !(a.name in NOT_LOGGED))
      .map((a) => `${a.file}: ${a.name}`)
    expect(silent).toEqual([])
  })

  it("lists no exemption for an action that is gone or that records", () => {
    const stale = Object.keys(NOT_LOGGED).filter((name) => {
      const action = actions.find((a) => a.name === name)
      return !action || action.body.includes("recordManualAction(")
    })
    expect(stale).toEqual([])
  })
})
