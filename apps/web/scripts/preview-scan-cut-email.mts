/**
 * Write the early "scan looks cut off" email and the status email that carries
 * the same warning to HTML files, to look at or screenshot.
 *   npx tsx scripts/preview-scan-cut-email.mts ../../tmp/mail-preview
 */
import { writeFileSync } from "node:fs"
import { composeBatchEmail } from "../src/lib/batch-notify.js"
import { composeScanCutEmail } from "../src/lib/scan-cut.js"

const dir = process.argv[2] ?? "tmp/mail-preview"
const app = "https://app.notegruva.no"
const early = composeScanCutEmail("swpScanCenter_17938945499581173482706.pdf", app, "Store Bergan Skolekorps")
writeFileSync(`${dir}/scan-cut-early.html`, early.html)
const status = composeBatchEmail(
  [
    {
      id: "a",
      title: "The Great Locomotive Chase",
      pipelineStatus: "done",
      kind: "new",
      status: "missing_voices",
      statusDetail: "mangler Tuba, Horn 2",
      statusWarning: null,
    },
  ],
  app,
  "Store Bergan Skolekorps",
  0,
  44,
)
writeFileSync(`${dir}/scan-cut-status.html`, status.html)
console.log(early.subject, "|", status.subject)
