/**
 * Write the batch notification email to an HTML file with sample sets, so the
 * branded layout can be looked at in a browser or screenshotted.
 *   npx tsx scripts/preview-batch-email.mts ../../tmp/mail-preview/batch.html
 * With `--send-script <to> <file.mjs>` it also writes a script that mails the
 * same message to <to> through Cloudflare Email Sending; run it on a prod
 * machine (see the email-channel-ops skill) so it uses the live secrets.
 */
import { writeFileSync } from "node:fs"
import { composeBatchEmail } from "../src/lib/batch-notify.js"
import { getMailFrom, parseAddress } from "../src/lib/mail.js"

const out = process.argv[2] ?? "tmp/mail-preview/batch.html"
const { subject, text, html } = composeBatchEmail(
  [
    {
      id: "a",
      title: "Loch Lomond",
      pipelineStatus: "done",
      kind: "new",
      status: "voices_complete",
      statusDetail: "14 av 14 stemmer",
      statusWarning: "5 sider uten stemme",
    },
    {
      id: "b",
      title: "Stars and Stripes Forever",
      pipelineStatus: "done",
      kind: "new",
      status: "missing_voices",
      statusDetail: "mangler Tuba, Horn 2",
      statusWarning: null,
    },
    {
      id: "c",
      title: "Kongesangen",
      pipelineStatus: "done",
      kind: "added",
      status: "voices_complete",
      statusDetail: "ingen oversiktsside å sjekke mot",
      statusWarning: null,
    },
    {
      id: "d",
      title: "A Christmas Suite",
      pipelineStatus: "done",
      kind: "review",
      status: "missing_voices",
      statusDetail: "2 stemmer kan mangle sider",
      statusWarning: null,
    },
    { id: "e", title: null, pipelineStatus: "failed", kind: "new", status: "failed", statusDetail: null, statusWarning: null },
  ],
  "https://app.notegruva.no",
  "Bergen Brass",
)
writeFileSync(out, html)
console.log(`${subject} → ${out}`)

const flag = process.argv.indexOf("--send-script")
if (flag !== -1) {
  const [to, file] = process.argv.slice(flag + 1, flag + 3)
  if (!to || !file) throw new Error("--send-script needs <to> <file.mjs>")
  const body = JSON.stringify({ from: parseAddress(getMailFrom()), to, subject: `[Test] ${subject}`, text, html })
  writeFileSync(
    file,
    `const env = (k) => process.env[k].trim()
const r = await fetch(\`https://api.cloudflare.com/client/v4/accounts/\${env("CLOUDFLARE_ACCOUNT_ID")}/email/sending/send\`, {
  method: "POST",
  headers: { authorization: \`Bearer \${env("CLOUDFLARE_EMAIL_API_TOKEN")}\`, "content-type": "application/json" },
  body: ${JSON.stringify(body)},
})
console.log(r.status, await r.text())
`,
  )
  console.log(`send script → ${file}`)
}
