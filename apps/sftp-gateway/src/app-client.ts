/**
 * Calls from the gateway to the web app's `/api/ingest/sftp/*` routes. Every
 * call carries the shared secret; the app holds all policy (logins, batches,
 * the quiet period), the gateway only moves bytes.
 */
import { openAsBlob } from "node:fs"

export interface AppClientConfig {
  appUrl: string
  token: string
}

export type UploadAnswer =
  | { accepted: true; quietAt: Date }
  | { accepted: false; reason: string }

export type CloseAnswer = { closed: true } | { closed: false; quietAt: Date | null }

/** What a sweep did; all zero on a quiet minute. */
export interface SweepAnswer {
  closed: number
  regrouped: number
  reanalyzed: number
  /** Ingest work is recent enough to keep ticking every minute. */
  busy: boolean
}

export interface AppClient {
  authenticate(username: string, password: string): Promise<boolean>
  upload(username: string, path: string, name: string, mimeType: string): Promise<UploadAnswer>
  close(username: string): Promise<CloseAnswer>
  /** The minute tick: the app closes quiet batches and re-fires lost steps. */
  sweep(): Promise<SweepAnswer>
}

/** Longer than a cold start plus a busy sweep, shorter than the idle wait. */
const SWEEP_TIMEOUT_MS = 2 * 60_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export function createAppClient(config: AppClientConfig): AppClient {
  const base = config.appUrl.replace(/\/+$/, "")
  const authorization = `Bearer ${config.token}`

  async function post(
    path: string,
    body: string | FormData,
    json: boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>> {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: json ? { authorization, "content-type": "application/json" } : { authorization },
      body,
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    const parsed: unknown = await response.json()
    if (!isRecord(parsed)) throw new Error(`${path} answered with no object`)
    return parsed
  }

  return {
    async authenticate(username, password) {
      const answer = await post("/api/ingest/sftp/auth", JSON.stringify({ username, password }), true)
      return answer.ok === true
    },

    async upload(username, path, name, mimeType) {
      const form = new FormData()
      form.append("username", username)
      form.append("file", await openAsBlob(path, { type: mimeType }), name)
      const answer = await post("/api/ingest/sftp/upload", form, false)
      if (answer.accepted === true && typeof answer.quietAt === "string") {
        return { accepted: true, quietAt: new Date(answer.quietAt) }
      }
      return {
        accepted: false,
        reason: typeof answer.reason === "string" ? answer.reason : "Ukjent feil",
      }
    },

    async close(username) {
      const answer = await post("/api/ingest/sftp/close", JSON.stringify({ username }), true)
      if (answer.closed === true) return { closed: true }
      return {
        closed: false,
        quietAt: typeof answer.quietAt === "string" ? new Date(answer.quietAt) : null,
      }
    },

    async sweep() {
      // The next tick waits for this one, so a hung request must not stall the clock.
      const answer = await post("/api/ingest/sftp/sweep", "{}", true, SWEEP_TIMEOUT_MS)
      const count = (key: "closed" | "regrouped" | "reanalyzed") =>
        typeof answer[key] === "number" ? (answer[key] as number) : 0
      return {
        closed: count("closed"),
        regrouped: count("regrouped"),
        reanalyzed: count("reanalyzed"),
        // An app that does not say is treated as busy: the old minute tick.
        busy: answer.busy !== false,
      }
    },
  }
}
