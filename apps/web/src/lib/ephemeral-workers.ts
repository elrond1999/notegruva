import { isIPv6 } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { db } from "@/db/index"
import { authorizationHeader, createFleetScaler } from "@/lib/fleet-scale"
import { maxFleet, positiveIngestInt } from "@/lib/ingest-fanout"
import { logger } from "@/lib/log"
import { sql } from "drizzle-orm"

const log = logger("ingest")
const ACTIVE = new Set(["created", "starting", "started", "replacing", "updating"])
const FLEET_LOCK = 1426586715
const MARKER = "notegruva_ocr_ephemeral"

interface FlyMachine {
  id: string
  name: string
  state: string
  private_ip?: string
  config: {
    env?: Record<string, string>
    init?: { cmd?: string[]; entrypoint?: string[] }
    metadata?: Record<string, string>
    stop_config?: { signal?: string; timeout?: string | number }
  }
  image_ref: { registry: string; repository: string; digest: string }
}

function isEphemeral(machine: FlyMachine): boolean {
  return machine.config.metadata?.fly_process_group === "worker"
    && machine.config.metadata[MARKER] === "true"
}

export function ephemeralWorkerMode(): boolean {
  return Boolean(process.env.FLY_EPHEMERAL_WORKER_REGION?.trim())
}

export function ephemeralMachineConfig(caller: FlyMachine, region: string, name: string) {
  const { registry, repository, digest } = caller.image_ref
  if (!registry || !repository || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
    throw new Error("Fly did not return a pinned app image")
  }
  return {
    name,
    region,
    config: {
      image: `${registry}/${repository}@${digest}`,
      env: {
        OCR_CONCURRENCY: "1",
        ...caller.config.env,
        FLY_PROCESS_GROUP: "worker",
        HOSTNAME: "::",
      },
      init: caller.config.init,
      metadata: { fly_process_group: "worker", [MARKER]: "true" },
      guest: {
        cpu_kind: process.env.FLY_EPHEMERAL_WORKER_CPU_KIND === "shared" ? "shared" : "performance",
        cpus: positiveIngestInt(process.env.FLY_EPHEMERAL_WORKER_CPUS, 1),
        memory_mb: positiveIngestInt(process.env.FLY_EPHEMERAL_WORKER_MEMORY_MB, 2048),
      },
      stop_config: { timeout: "60s", ...caller.config.stop_config },
      auto_destroy: true,
      restart: { policy: "no" },
    },
  }
}

function makeFleet() {
  const region = process.env.FLY_EPHEMERAL_WORKER_REGION?.trim()
  const app = process.env.FLY_APP_NAME
  const machineId = process.env.FLY_MACHINE_ID
  const token = process.env.MACHINES_API_TOKEN?.trim()
  const claimToken = process.env.INGEST_CLAIM_TOKEN?.trim()
  if (!region || !app || !machineId || !token || !claimToken) return null
  const capacity = maxFleet()

  const url = `https://api.machines.dev/v1/apps/${encodeURIComponent(app)}/machines`
  async function api(path = "", body?: unknown) {
    const response = await fetch(url + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: authorizationHeader(token!), "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`Fly Machines API HTTP ${response.status}`)
    return response
  }
  const list = async (): Promise<FlyMachine[]> => {
    const response = await api("?metadata.fly_process_group=worker")
    return (await response.json() as FlyMachine[]).filter(isEphemeral)
  }
  const ensure = createFleetScaler({
    // Upload, sweep and workers can all kick. A transaction lock serializes
    // list/create across processes, and stable names cover an ambiguous POST timeout.
    reconcile: (target) => db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${FLEET_LOCK})`)
      const workers = (await list()).filter((m) => m.state !== "destroyed")
      const running = workers.filter((m) => ACTIVE.has(m.state)).length
      const missing = Math.max(0, Math.min(target, capacity) - running)
      const occupied = new Set(workers.map((m) => m.name))
      const slots: string[] = []
      for (let i = 1; i <= capacity && slots.length < missing; i++) {
        const name = `notegruva-ocr-${i}`
        if (!occupied.has(name)) slots.push(name)
      }
      if (!slots.length) return { running, started: 0, failed: missing }

      const caller = await (await api(`/${encodeURIComponent(machineId!)}`)).json() as FlyMachine
      const results = await Promise.allSettled(slots.map((name) =>
        api("", ephemeralMachineConfig(caller, region!, name))))
      const started = results.filter((result) => result.status === "fulfilled").length
      const failed = missing - started
      const rejected = results.find((result) => result.status === "rejected")
      if (rejected) log.warn("could not create OCR workers", { error: String(rejected.reason) })
      return { running, started, failed }
    }),
  })

  async function ensureQueued(target: number, currentTarget: () => Promise<number>): Promise<boolean> {
    for (const waitMs of [1_000, 3_000, 7_000]) {
      const result = await ensure(target)
      if (result.status === "started" ? result.failed === 0
        : result.status === "skipped" && result.reason !== "in-flight") return true
      // A slot may still be stopping or a create may have timed out while
      // Fly accepted it. Re-read both sides before attempting another fill.
      await delay(waitMs)
      target = await currentTarget()
    }
    const last = await ensure(target)
    return last.status === "started" ? last.failed === 0 : last.status === "skipped"
  }

  /** Direct 6PN calls keep these Machines off the public proxy. */
  async function poke(body: { warm: true } | { readyOnly: true; noteSetId: string }): Promise<void> {
    const isWarm = "warm" in body
    const deadline = Date.now() + (isWarm ? 0 : 110_000)
    do {
      const result = await ensure(1)
      const machines = await list().catch((error: unknown) => {
        log.warn("could not locate OCR workers", { error: String(error) })
        return []
      })
      const workers = machines.filter((m) => m.state === "started" && isIPv6(m.private_ip ?? ""))
      for (const worker of workers) {
        const response = await fetch(`http://[${worker.private_ip}]:8080/api/ingest/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-ingest-claim-token": claimToken! },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(2_000),
        }).catch(() => null)
        if (response?.ok) return
      }
      if (isWarm) return
      if (result.status === "failed") log.warn("worker not ready", { error: result.error })
      await delay(3_000)
    } while (Date.now() < deadline)
    log.warn("OCR worker did not accept the ready-check", { noteSetId: body.noteSetId })
  }
  return { ensure, ensureQueued, poke }
}

const KEY = Symbol.for("notegruva.ephemeral-workers")
export function getEphemeralFleet() {
  const global = globalThis as { [KEY]?: ReturnType<typeof makeFleet> }
  return global[KEY] ??= makeFleet()
}
