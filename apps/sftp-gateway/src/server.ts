/**
 * The SFTP server printers upload scans to.
 *
 * Write-only by construction: a login can create and write files, and that is
 * all. Directory listings are always empty, reads are refused, and the
 * housekeeping printers do around an upload (make a folder, rename a temp
 * file, delete a test file) answers OK and changes nothing, because some
 * printers fail the job when it errors. Each closed file is checked by its
 * first bytes and posted to the web app; the app holds every policy. See
 * docs/spec.md, *SFTP ingestion*.
 */
import { randomUUID } from "node:crypto"
import { open, rm, type FileHandle } from "node:fs/promises"
import { createServer as createTcpServer, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"
import ssh2 from "ssh2"
import type { Algorithms, Attributes, ClientInfo, Connection, SFTPWrapper } from "ssh2"
import type { Logger } from "@notegruva/log"
import type { AppClient } from "./app-client.js"
import { readProxyHeader } from "./proxy-protocol.js"
import { QuietTimers } from "./quiet-timers.js"
import { SNIFF_BYTES, sniffType, uploadName } from "./sniff.js"

const { Server, utils } = ssh2
const { STATUS_CODE, OPEN_MODE } = utils.sftp

export interface GatewayConfig {
  hostKey: string | Buffer
  app: AppClient
  log: Logger
  /** Largest file accepted; bigger uploads fail at write time. */
  maxFileBytes: number
  /** Where uploads are buffered until the printer closes them. */
  tempDir?: string
  /** How often to ask the app to sweep its batches while ingest work is
   *  recent (default one minute; 0 disables). This process is the app's
   *  only always-on clock. */
  sweepIntervalMs?: number
  /** How long to wait instead when the app says nothing is going on
   *  (default 30 minutes), so the web app and its database can sleep. */
  sweepIdleMs?: number
  /** Expect a PROXY protocol header on every connection (Fly's
   *  `proxy_proto` handler) and take the client's IP from it. Off for local
   *  runs and tests, which connect directly. */
  proxyProtocol?: boolean
}

const DEFAULT_SWEEP_MS = 60_000
const DEFAULT_SWEEP_IDLE_MS = 30 * 60_000

/**
 * Office printers run old SSH stacks. On top of ssh2's modern defaults, allow
 * the older key exchange, host-key signature and CBC ciphers they commonly
 * need. Weaker, but the alternative is a printer that cannot connect at all,
 * and what crosses this link is sheet music behind a write-only login.
 */
const LEGACY_ALGORITHMS: Algorithms = {
  kex: { append: ["diffie-hellman-group14-sha1"], prepend: [], remove: [] },
  serverHostKey: { append: ["ssh-rsa"], prepend: [], remove: [] },
  cipher: { append: ["aes128-cbc", "aes256-cbc"], prepend: [], remove: [] },
}

/**
 * Usernames the app issues: `ng` + 8 chars of the inbox alphabet (see
 * apps/web/src/lib/ids.ts). Port 22 on the internet sees constant password
 * guessing for root/admin/…; rejecting other names here keeps that noise
 * from ever reaching the app's login check.
 */
const USERNAME_PATTERN = /^ng[a-hjkmnp-z2-9]{8}$/

/** Failed logins allowed per IP within the window before it is refused
 *  outright for the rest of the window. */
const MAX_FAILURES = 10
const FAILURE_WINDOW_MS = 15 * 60_000

class FailureLimiter {
  private readonly failures = new Map<string, number[]>()

  private recent(ip: string): number[] {
    const cutoff = Date.now() - FAILURE_WINDOW_MS
    const kept = (this.failures.get(ip) ?? []).filter((t) => t > cutoff)
    if (kept.length > 0) this.failures.set(ip, kept)
    else this.failures.delete(ip)
    return kept
  }

  blocked(ip: string): boolean {
    return this.recent(ip).length >= MAX_FAILURES
  }

  record(ip: string): void {
    this.failures.set(ip, [...this.recent(ip), Date.now()])
  }
}

interface FileUpload {
  kind: "file"
  path: string
  tempPath: string
  fd: FileHandle
  size: number
  tooLarge: boolean
}

interface DirListing {
  kind: "dir"
  done: boolean
}

type Handle = FileUpload | DirListing

const DIR_MODE = 0o040755
const FILE_MODE = 0o100644

function attrs(mode: number, size = 0): Attributes {
  const now = Math.floor(Date.now() / 1000)
  return { mode, uid: 0, gid: 0, size, atime: now, mtime: now }
}

function normalize(path: string): string {
  return posix.normalize(posix.join("/", path || "."))
}

/**
 * Uploads of one account go to the app one at a time, in close order: intake
 * derives each file's place in the batch from the files before it.
 */
class UploadQueue {
  private readonly tails = new Map<string, Promise<unknown>>()

  run<T>(username: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(username) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(work)
    this.tails.set(username, next)
    void next.finally(() => {
      if (this.tails.get(username) === next) this.tails.delete(username)
    })
    return next
  }
}

export function createGateway(config: GatewayConfig) {
  const { app, log } = config
  const tempDir = config.tempDir ?? tmpdir()
  const timers = new QuietTimers(app, log)
  const queue = new UploadQueue()
  const limiter = new FailureLimiter()

  /** Post one closed file to the app. Returns false when the printer should
   *  be told the upload failed. */
  async function deliver(username: string, upload: FileUpload): Promise<boolean> {
    try {
      const head = Buffer.alloc(SNIFF_BYTES)
      const reader = await open(upload.tempPath, "r")
      const { bytesRead } = await reader.read(head, 0, SNIFF_BYTES, 0)
      await reader.close()
      const type = sniffType(head.subarray(0, bytesRead))
      if (!type) {
        // A connection test or an empty file: not a scan. Answer OK so the
        // printer is satisfied, and keep it away from the app.
        log.info("ignored a file that is not a scan", { bytes: upload.size })
        return true
      }
      const answer = await queue.run(username, () =>
        app.upload(username, upload.tempPath, uploadName(upload.path, type), type.mimeType),
      )
      if (!answer.accepted) {
        log.warn("app refused upload", { reason: answer.reason })
        return false
      }
      timers.schedule(username, answer.quietAt)
      hurrySweep()
      return true
    } catch (error) {
      log.error("upload to app failed", error, { bytes: upload.size })
      return false
    } finally {
      await rm(upload.tempPath, { force: true })
    }
  }

  function attachSftp(sftp: SFTPWrapper, username: string): void {
    const handles = new Map<number, Handle>()
    const madeDirs = new Set<string>(["/"])
    let nextHandle = 1

    function addHandle(handle: Handle): Buffer {
      const id = nextHandle++
      handles.set(id, handle)
      const buffer = Buffer.alloc(4)
      buffer.writeUInt32BE(id)
      return buffer
    }

    function getHandle(buffer: Buffer): { id: number; handle: Handle } | null {
      if (buffer.length !== 4) return null
      const id = buffer.readUInt32BE(0)
      const handle = handles.get(id)
      return handle ? { id, handle } : null
    }

    sftp.on("OPEN", (reqId, filename, flags) => {
      if (!(flags & OPEN_MODE.WRITE)) {
        sftp.status(reqId, STATUS_CODE.PERMISSION_DENIED, "Denne kontoen kan bare laste opp")
        return
      }
      const tempPath = join(tempDir, `sftp-${randomUUID()}`)
      open(tempPath, "w")
        .then((fd) => {
          const handle = addHandle({
            kind: "file",
            path: normalize(filename),
            tempPath,
            fd,
            size: 0,
            tooLarge: false,
          })
          sftp.handle(reqId, handle)
        })
        .catch((error: unknown) => {
          log.error("could not open temp file", error)
          sftp.status(reqId, STATUS_CODE.FAILURE)
        })
    })

    sftp.on("WRITE", (reqId, buffer, offset, data) => {
      const found = getHandle(buffer)
      if (!found || found.handle.kind !== "file") {
        sftp.status(reqId, STATUS_CODE.FAILURE)
        return
      }
      const upload = found.handle
      if (offset + data.length > config.maxFileBytes) {
        upload.tooLarge = true
        sftp.status(reqId, STATUS_CODE.FAILURE, "Filen er for stor")
        return
      }
      upload.fd
        .write(data, 0, data.length, offset)
        .then(() => {
          upload.size = Math.max(upload.size, offset + data.length)
          sftp.status(reqId, STATUS_CODE.OK)
        })
        .catch((error: unknown) => {
          log.error("temp write failed", error)
          sftp.status(reqId, STATUS_CODE.FAILURE)
        })
    })

    sftp.on("CLOSE", (reqId, buffer) => {
      const found = getHandle(buffer)
      if (!found) {
        sftp.status(reqId, STATUS_CODE.FAILURE)
        return
      }
      handles.delete(found.id)
      const handle = found.handle
      if (handle.kind === "dir") {
        sftp.status(reqId, STATUS_CODE.OK)
        return
      }
      void (async () => {
        await handle.fd.close()
        if (handle.tooLarge) {
          await rm(handle.tempPath, { force: true })
          sftp.status(reqId, STATUS_CODE.FAILURE, "Filen er for stor")
          return
        }
        // Answer only once the app has the file, so a failed delivery shows
        // up as a failed scan on the printer instead of vanishing.
        const ok = await deliver(username, handle)
        sftp.status(reqId, ok ? STATUS_CODE.OK : STATUS_CODE.FAILURE)
      })()
    })

    sftp.on("READ", (reqId) => {
      sftp.status(reqId, STATUS_CODE.PERMISSION_DENIED, "Denne kontoen kan bare laste opp")
    })

    sftp.on("OPENDIR", (reqId, path) => {
      if (!madeDirs.has(normalize(path))) {
        sftp.status(reqId, STATUS_CODE.NO_SUCH_FILE)
        return
      }
      sftp.handle(reqId, addHandle({ kind: "dir", done: false }))
    })

    sftp.on("READDIR", (reqId, buffer) => {
      const found = getHandle(buffer)
      if (!found || found.handle.kind !== "dir") {
        sftp.status(reqId, STATUS_CODE.FAILURE)
        return
      }
      // Always empty: nothing uploaded can be listed back.
      sftp.status(reqId, STATUS_CODE.EOF)
    })

    sftp.on("REALPATH", (reqId, path) => {
      const resolved = normalize(path)
      sftp.name(reqId, [{ filename: resolved, longname: resolved, attrs: attrs(DIR_MODE) }])
    })

    const statPath = (reqId: number, path: string) => {
      if (madeDirs.has(normalize(path))) sftp.attrs(reqId, attrs(DIR_MODE))
      else sftp.status(reqId, STATUS_CODE.NO_SUCH_FILE)
    }
    sftp.on("STAT", statPath)
    sftp.on("LSTAT", statPath)

    sftp.on("FSTAT", (reqId, buffer) => {
      const found = getHandle(buffer)
      if (!found) sftp.status(reqId, STATUS_CODE.FAILURE)
      else if (found.handle.kind === "dir") sftp.attrs(reqId, attrs(DIR_MODE))
      else sftp.attrs(reqId, attrs(FILE_MODE, found.handle.size))
    })

    sftp.on("MKDIR", (reqId, path) => {
      madeDirs.add(normalize(path))
      sftp.status(reqId, STATUS_CODE.OK)
    })

    // Housekeeping around an upload: harmless no-ops, see the module comment.
    for (const event of ["SETSTAT", "FSETSTAT", "RMDIR", "REMOVE", "RENAME"] as const) {
      sftp.on(event, (reqId: number) => sftp.status(reqId, STATUS_CODE.OK))
    }

    sftp.on("end", () => {
      // The printer went away mid-upload: drop whatever it never closed.
      for (const handle of handles.values()) {
        if (handle.kind === "file") {
          void handle.fd.close().finally(() => rm(handle.tempPath, { force: true }))
        }
      }
      handles.clear()
    })
  }

  function onConnection(client: Connection, info: ClientInfo): void {
    let username: string | null = null

    let ours = false

    client.on("authentication", (ctx) => {
      const name = ctx.username.trim().toLowerCase()
      // Only names shaped like ours are logged and counted: bots guessing
      // root/admin must not fill the lockout. On Fly every client arrives
      // from the proxy's IP, so one shared bucket would lock the printer out.
      const shaped = USERNAME_PATTERN.test(name)
      if (shaped && !ours) {
        ours = true
        log.info("login attempt", { ip: info.ip, client: info.header.identRaw })
      }
      if (ctx.method !== "password") {
        ctx.reject(["password"])
        return
      }
      if (!shaped) {
        ctx.reject()
        return
      }
      if (limiter.blocked(info.ip)) {
        // Not recorded: retries while blocked must not keep the block alive.
        log.warn("login blocked by the failure limit", { ip: info.ip })
        ctx.reject()
        return
      }
      app
        .authenticate(name, ctx.password)
        .then((ok) => {
          if (ok) {
            username = name
            ctx.accept()
          } else {
            limiter.record(info.ip)
            log.info("login refused", { ip: info.ip })
            ctx.reject()
          }
        })
        .catch((error: unknown) => {
          log.error("login check failed", error)
          ctx.reject()
        })
    })

    client.on("ready", () => {
      client.on("session", (acceptSession) => {
        const session = acceptSession()
        session.on("sftp", (acceptSftp) => {
          if (!username) return
          attachSftp(acceptSftp(), username)
        })
      })
    })

    client.on("error", (error) => {
      // Mostly scanners and bots dropping the connection: not worth a warning.
      log.debug("client connection error", { error: error.message })
    })
  }

  const server = new Server(
    { hostKeys: [config.hostKey], algorithms: LEGACY_ALGORITHMS },
    onConnection,
  )

  /** With the PROXY protocol, this plain TCP server takes the connections,
   *  strips the header and hands each socket to ssh2 with its real address. */
  const front = config.proxyProtocol
    ? createTcpServer((socket: Socket) => {
        readProxyHeader(socket, (ip) => {
          // ssh2 reads the client's IP from `remoteAddress` when the socket
          // is injected.
          if (ip) Object.defineProperty(socket, "remoteAddress", { value: ip })
          server.injectSocket(socket)
        })
      })
    : null

  /**
   * The app has no scheduler, so this always-on process ticks for it: at
   * boot (a restart lost every quiet timer), then every minute while the app
   * answers `busy`, and every `sweepIdleMs` once it does not. Each tick wakes
   * a web app that scaled to zero and its database, so an idle minute tick
   * would keep both awake all day. A failed tick is only a warning; the
   * next one, a minute later, retries.
   */
  async function sweep(): Promise<boolean> {
    try {
      const { busy, ...result } = await app.sweep()
      if (result.closed + result.regrouped + result.reanalyzed > 0) log.info("sweep", { ...result })
      return busy
    } catch (error) {
      log.warn("sweep failed", { error: error instanceof Error ? error.message : String(error) })
      return true
    }
  }
  const sweepIntervalMs = config.sweepIntervalMs ?? DEFAULT_SWEEP_MS
  const sweepIdleMs = config.sweepIdleMs ?? DEFAULT_SWEEP_IDLE_MS
  let sweeper: ReturnType<typeof setTimeout> | null = null
  /** When the next tick is due, while one is scheduled. */
  let sweepDueAt = 0
  let sweeping = false
  /** A scan came in during a tick: its answer may predate the scan. */
  let hurried = false
  let closed = false

  function scheduleSweep(delayMs: number): void {
    if (sweeper) clearTimeout(sweeper)
    sweepDueAt = Date.now() + delayMs
    sweeper = setTimeout(() => void tick(), delayMs)
  }

  async function tick(): Promise<void> {
    sweeper = null
    sweeping = true
    const busy = await sweep()
    sweeping = false
    if (closed) return
    scheduleSweep(busy || hurried ? sweepIntervalMs : sweepIdleMs)
    hurried = false
  }

  /** A scan came in: back to the minute tick if the gateway was idling. */
  function hurrySweep(): void {
    if (sweepIntervalMs <= 0 || closed) return
    if (sweeping) hurried = true
    else if (sweepDueAt - Date.now() > sweepIntervalMs) scheduleSweep(sweepIntervalMs)
  }

  return {
    server,
    timers,
    sweep,
    listen(port: number, host = "0.0.0.0"): Promise<number> {
      const listener = front ?? server
      return new Promise((resolve) => {
        listener.listen(port, host, () => {
          const address = listener.address()
          if (sweepIntervalMs > 0) void tick()
          resolve(typeof address === "object" && address ? address.port : port)
        })
      })
    },
    close(): Promise<void> {
      timers.clear()
      closed = true
      if (sweeper) clearTimeout(sweeper)
      if (front) return new Promise((resolve) => front.close(() => resolve()))
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
