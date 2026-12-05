/**
 * Entry point of the SFTP gateway (`apps/sftp-gateway`). Configuration comes
 * from the environment; see README.md for the Fly setup.
 */
import { consoleSink, createLoggerFactory } from "@notegruva/log"
import { createAppClient } from "./app-client.js"
import { createGateway } from "./server.js"

const logger = createLoggerFactory([consoleSink()])
const log = logger("sftp-gateway")

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    log.error(`${name} is not set`)
    process.exit(1)
  }
  return value
}

/** The host key as PEM. Accepted base64-encoded too, since a multi-line
 *  secret is easy to mangle when pasting. */
function hostKey(): string {
  const raw = required("SFTP_HOST_KEY")
  return raw.startsWith("-----") ? raw : Buffer.from(raw, "base64").toString("utf8")
}

const gateway = createGateway({
  hostKey: hostKey(),
  app: createAppClient({
    appUrl: process.env.APP_URL?.trim() || "https://app.notegruva.no",
    token: required("INGEST_TOKEN"),
  }),
  log,
  maxFileBytes: (Number(process.env.MAX_FILE_MB) || 190) * 1024 * 1024,
  sweepIntervalMs: (Number(process.env.SWEEP_SECONDS) || 60) * 1000,
  sweepIdleMs: (Number(process.env.SWEEP_IDLE_SECONDS) || 1800) * 1000,
  proxyProtocol: process.env.PROXY_PROTOCOL === "1",
})

const port = Number(process.env.PORT) || 2222
const listening = await gateway.listen(port)
log.info("listening", { port: listening })

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log.info("shutting down", { signal, pendingBatchTimers: gateway.timers.size })
    void gateway.close().then(() => process.exit(0))
  })
}
