/**
 * Real scanned pages that tests run on.
 *
 * They are licensed sheet music, so they are not in the repo. They live in a
 * private folder on disk with the same layout as the repo: the pages a test
 * in `packages/core/src/orient/` used to read from `./fixtures/x.png` are at
 * `<root>/packages/core/src/orient/fixtures/x.png`.
 *
 * The folder is `$NOTEGRUVA_FIXTURES`, or `~/notegruva-fixtures` when that is
 * not set. A test that reads a real page gates itself with
 * `hasFixtures(<every page it reads>)`, so it is skipped when the folder is
 * missing, and also when the folder holds only some of the pages (an outside
 * contributor may get a subset). A clone without the pages still runs every
 * other test.
 *
 * Test code only: this file is imported by `*.test.ts` files through a
 * relative path and is never built.
 */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join, relative, resolve } from "node:path"

const REPO_ROOT = resolve(import.meta.dirname, "..")

export const PRIVATE_FIXTURES_ROOT = process.env.NOTEGRUVA_FIXTURES || join(homedir(), "notegruva-fixtures")

/** True when the private folder is there. Prefer `hasFixtures`, which also checks the pages. */
export const hasPrivateFixtures = existsSync(PRIVATE_FIXTURES_ROOT)

/**
 * True when the private folder is there and holds every page in `paths`
 * (absolute paths, as built with `privateFixtures`). Gate each test on the
 * pages it reads, so a partial folder skips the tests it cannot run.
 */
export function hasFixtures(...paths: string[]): boolean {
  return hasPrivateFixtures && paths.every((path) => existsSync(path))
}

/** The private folder that holds the pages for `dir`, a folder in the repo. */
export function privateFixtures(dir: string): string {
  return join(PRIVATE_FIXTURES_ROOT, relative(REPO_ROOT, resolve(dir)))
}
