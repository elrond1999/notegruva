/**
 * One timer per SFTP account: when the app says the batch will be quiet at a
 * given time, ask it to close the batch then. A file arriving meanwhile moves
 * the time, so the app answers "not yet" with the new time and the timer is
 * set again. The app also closes quiet batches on page loads, so a timer lost
 * to a restart only delays the email, it never loses scans.
 */
import type { AppClient } from "./app-client.js"
import type { Logger } from "@notegruva/log"

/** Small slack so the close lands after `quiet_at`, not on it. */
const SLACK_MS = 2_000
const RETRY_MS = 60_000
const MAX_RETRIES = 10

export class QuietTimers {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly app: AppClient,
    private readonly log: Logger,
  ) {}

  schedule(username: string, quietAt: Date, attempt = 0): void {
    const existing = this.timers.get(username)
    if (existing) clearTimeout(existing)
    const delay = Math.max(0, quietAt.getTime() - Date.now()) + SLACK_MS
    this.timers.set(
      username,
      setTimeout(() => {
        this.timers.delete(username)
        void this.fire(username, attempt)
      }, delay),
    )
  }

  private async fire(username: string, attempt: number): Promise<void> {
    try {
      const answer = await this.app.close(username)
      if (!answer.closed && answer.quietAt) this.schedule(username, answer.quietAt)
    } catch (error) {
      if (attempt >= MAX_RETRIES) {
        this.log.error("giving up closing batch", error, { attempt })
        return
      }
      this.log.warn("closing batch failed, retrying", {
        attempt,
        error: error instanceof Error ? error.message : String(error),
      })
      this.schedule(username, new Date(Date.now() + RETRY_MS), attempt + 1)
    }
  }

  /** Pending timers, for tests and shutdown. */
  get size(): number {
    return this.timers.size
  }

  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }
}
