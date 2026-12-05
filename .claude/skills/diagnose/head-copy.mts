/**
 * Import HEAD's version of a source file next to the working tree's, to
 * compare old and new behaviour on the same data. The HEAD copy is written
 * beside the original (so its relative imports resolve) under a temporary
 * name and removed again by `cleanup()`. tsx runs both from source.
 *
 *   const { head, now, cleanup } = await importHeadAndNow<typeof import("...")>("packages/core/src/x.ts")
 */
import { execFileSync } from "node:child_process"
import { unlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")

export async function importHeadAndNow<T>(repoPath: string): Promise<{ head: T; now: T; cleanup: () => void }> {
  const source = execFileSync("git", ["-C", root, "show", `HEAD:${repoPath}`], { encoding: "utf8" })
  const copy = join(root, dirname(repoPath), `__head-${process.pid}-${repoPath.split("/").pop()}`)
  writeFileSync(copy, source)
  const cleanup = () => {
    try {
      unlinkSync(copy)
    } catch {
      // already gone
    }
  }
  process.on("exit", cleanup)
  try {
    const head = (await import(copy)) as T
    const now = (await import(join(root, repoPath))) as T
    return { head, now, cleanup }
  } catch (err) {
    cleanup()
    throw err
  }
}

/** Run one read query through prod-sql.sh and parse its single json_agg cell. */
export function prodJson<T>(query: string): T {
  const csv = execFileSync(join(root, ".claude/skills/diagnose/prod-sql.sh"), ["--csv", query], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
  const cell = csv.slice(csv.indexOf("\n") + 1).trim()
  if (!cell) return [] as T
  return JSON.parse(cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell) as T
}
