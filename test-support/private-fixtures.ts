/**
 * Real scanned pages that tests run on.
 *
 * They are licensed sheet music, so they are not in the repo. They live in a
 * private folder on disk with the same layout as the repo: the pages a test
 * in `packages/core/src/orient/` used to read from `./fixtures/x.png` are at
 * `<root>/packages/core/src/orient/fixtures/x.png`.
 *
 * The folder is `$NOTEGRUVA_FIXTURES`, or `~/notegruva-fixtures` when that is
 * not set. Without it, the tests that need a real page are skipped, so a
 * clone without the pages still runs every other test.
 *
 * Test code only: this file is imported by `*.test.ts` files through a
 * relative path and is never built.
 */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join, relative, resolve } from "node:path"

const REPO_ROOT = resolve(import.meta.dirname, "..")

export const PRIVATE_FIXTURES_ROOT = process.env.NOTEGRUVA_FIXTURES || join(homedir(), "notegruva-fixtures")

/** True when the private folder is there. Tests that read a real page skip without it. */
export const hasPrivateFixtures = existsSync(PRIVATE_FIXTURES_ROOT)

/** The private folder that holds the pages for `dir`, a folder in the repo. */
export function privateFixtures(dir: string): string {
  return join(PRIVATE_FIXTURES_ROOT, relative(REPO_ROOT, resolve(dir)))
}
