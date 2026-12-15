// Run only from the trusted QA workspace. No password, session or private key
// is sent to the application. Each signature is bound to one role for a minute.
import { randomBytes, sign } from "node:crypto"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"

const url = "https://notegruva-elrond1999.fly.dev/_qa/roles"
const role = process.argv[2]
if (!["member", "admin"].includes(role) || !process.env.STAGING_QA_SIGNER) {
  console.error("Set STAGING_QA_SIGNER to the private key file and select member or admin.")
  process.exit(2)
}
const fields = [role, Date.now(), randomBytes(16).toString("hex")]
const signature = sign(null, Buffer.from([url, ...fields].join("\n")), readFileSync(process.env.STAGING_QA_SIGNER))
const header = [...fields, signature.toString("base64url")].join(".")
const response = spawnSync("curl", ["-q", "--silent", "--show-error", "--max-time", "110",
  "--request", "POST", "--config", "-", url], { encoding: "utf8", input: 'header = "Authorization: ' + header + '"\n' })
let report
try { report = JSON.parse(response.stdout) } catch { /* Never dump an unexpected server response. */ }
console.log(JSON.stringify(report ?? { ok: false, phase: "transport" }))
if (response.status !== 0 || report?.ok !== true || report?.role !== role) process.exitCode = 1
