/**
 * Save a stored blob to a file: the replacement for `curl -o` on a
 * `files.*_blob_url` address, now that the bucket is private.
 *
 *   npx tsx .claude/skills/diagnose/blob-get.mts <address> <out file>
 *
 * Never open the saved page in an agent session: mask it first
 * (mask-page.mts). See blob-read.mts.
 */
import { writeFileSync } from "node:fs"
import { readBlob } from "./blob-read.mts"

const [input, out] = process.argv.slice(2)
if (!input || !out) {
  console.error("usage: blob-get.mts <address> <out file>")
  process.exit(1)
}
const buf = await readBlob(input)
writeFileSync(out, buf)
console.log(`${out}: ${buf.length} bytes`)
