import { generateKeyPairSync } from "node:crypto"
import { createServer, type Server as HttpServer } from "node:http"
import { createConnection } from "node:net"
import { Readable } from "node:stream"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import ssh2 from "ssh2"
import type { SFTPWrapper } from "ssh2"
import { createLoggerFactory, type LogEvent } from "@notegruva/log"
import { createAppClient, type AppClient } from "./app-client.js"
import { parseProxyHeader } from "./proxy-protocol.js"
import { createGateway } from "./server.js"
import { sniffType, uploadName } from "./sniff.js"

const { Client } = ssh2

describe("sniffType", () => {
  it("recognises scans by their first bytes", () => {
    expect(sniffType(Buffer.from("%PDF-1.7 rest"))?.mimeType).toBe("application/pdf")
    expect(sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.mimeType).toBe("image/jpeg")
    expect(sniffType(Buffer.from("RIFF0000WEBPVP8 "))?.mimeType).toBe("image/webp")
  })

  it("rejects anything else", () => {
    expect(sniffType(Buffer.from("hello printer test"))).toBeNull()
    expect(sniffType(Buffer.alloc(0))).toBeNull()
  })

  it("adds the real extension to a temp name", () => {
    const pdf = { mimeType: "application/pdf", extension: "pdf" }
    expect(uploadName("/scans/scan_0001.tmp", pdf)).toBe("scan_0001.tmp.pdf")
    expect(uploadName("/scan.PDF", pdf)).toBe("scan.PDF")
  })
})

interface Received {
  path: string
  body: Record<string, unknown>
  file?: { name: string; type: string; size: number }
}

/** A stand-in for the web app's /api/ingest/sftp/* routes. */
function startFakeApp(received: Received[]): Promise<{ server: HttpServer; url: string }> {
  const server = createServer((req, res) => {
    void (async () => {
      if (req.headers.authorization !== "Bearer secret") {
        res.writeHead(401).end()
        return
      }
      const request = new Request(`http://local${req.url}`, {
        method: "POST",
        headers: req.headers as Record<string, string>,
        body: Readable.toWeb(req) as ReadableStream,
        duplex: "half",
      })
      const reply = (body: unknown) => {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body))
      }
      if (req.url === "/api/ingest/sftp/upload") {
        const form = await request.formData()
        const file = form.get("file")
        received.push({
          path: req.url,
          body: { username: form.get("username") },
          file: file instanceof File ? { name: file.name, type: file.type, size: file.size } : undefined,
        })
        reply({ accepted: true, batchId: "b1", quietAt: new Date(Date.now() + 100).toISOString() })
        return
      }
      const body = (await request.json()) as Record<string, unknown>
      received.push({ path: req.url ?? "", body })
      if (req.url === "/api/ingest/sftp/auth") reply({ ok: body.password === "right" })
      else if (req.url === "/api/ingest/sftp/sweep") reply({ closed: 0, regrouped: 1, reanalyzed: 0 })
      else reply({ closed: true })
    })()
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      resolve({ server, url: `http://127.0.0.1:${port}` })
    })
  })
}

function connect(port: number, password: string, username = "ngabcdefgh"): Promise<{ client: InstanceType<typeof Client>; sftp: SFTPWrapper }> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    client
      .on("ready", () => {
        client.sftp((error, sftp) => (error ? reject(error) : resolve({ client, sftp })))
      })
      .on("error", reject)
      .connect({ host: "127.0.0.1", port, username, password })
  })
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("SFTP gateway (end to end)", () => {
  const received: Received[] = []
  let app: { server: HttpServer; url: string }
  let gateway: ReturnType<typeof createGateway>
  let port: number

  beforeAll(async () => {
    app = await startFakeApp(received)
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "pkcs1", format: "pem" },
    })
    gateway = createGateway({
      hostKey: privateKey,
      app: createAppClient({ appUrl: app.url, token: "secret" }),
      log: createLoggerFactory([])("sftp-gateway"),
      maxFileBytes: 1024 * 1024,
    })
    port = await gateway.listen(0, "127.0.0.1")
  })

  afterAll(async () => {
    await gateway.close()
    await new Promise((resolve) => app.server.close(resolve))
  })

  it("asks the app to sweep its batches as soon as it is up", async () => {
    await wait(200)
    expect(received.some((r) => r.path === "/api/ingest/sftp/sweep")).toBe(true)
    // The fake app does not say `busy`, so the gateway keeps the minute tick.
    expect(await gateway.sweep()).toBe(true)
  })

  it("refuses a wrong password", async () => {
    await expect(connect(port, "wrong")).rejects.toThrow()
  })

  it("refuses a username the app never issues without asking the app", async () => {
    const before = received.filter((r) => r.path === "/api/ingest/sftp/auth").length
    await expect(connect(port, "right", "root")).rejects.toThrow()
    expect(received.filter((r) => r.path === "/api/ingest/sftp/auth").length).toBe(before)
  })

  it("does not let bots guessing other names lock out a real login", async () => {
    // Behind Fly's proxy every client shares one IP, as here on 127.0.0.1.
    for (let i = 0; i < 12; i++) {
      await expect(connect(port, "guess", "root")).rejects.toThrow()
    }
    const { client } = await connect(port, "right")
    client.end()
  })

  it("delivers a scan, ignores a test file, and closes the batch when quiet", async () => {
    const { client, sftp } = await connect(port, "right")
    const write = (path: string, data: Buffer) =>
      new Promise<void>((resolve, reject) => sftp.writeFile(path, data, (e) => (e ? reject(e) : resolve())))

    await new Promise<void>((resolve, reject) => sftp.mkdir("/scans", (e) => (e ? reject(e) : resolve())))
    await write("/scans/scan_0001.tmp", Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5000)]))
    await write("/test.txt", Buffer.from("connection test"))

    // Nothing can be listed or read back.
    const listing = await new Promise<unknown[]>((resolve, reject) =>
      sftp.readdir("/", (e, list) => (e ? reject(e) : resolve(list))),
    )
    expect(listing).toEqual([])
    await expect(
      new Promise((resolve, reject) => sftp.readFile("/scans/scan_0001.tmp", (e, d) => (e ? reject(e) : resolve(d)))),
    ).rejects.toThrow()

    const uploads = received.filter((r) => r.path === "/api/ingest/sftp/upload")
    expect(uploads).toHaveLength(1)
    expect(uploads[0].body.username).toBe("ngabcdefgh")
    expect(uploads[0].file).toEqual({ name: "scan_0001.tmp.pdf", type: "application/pdf", size: 5009 })

    await wait(2500)
    expect(received.some((r) => r.path === "/api/ingest/sftp/close" && r.body.username === "ngabcdefgh")).toBe(true)
    client.end()
  }, 15_000)

  it("fails an upload that is too large", async () => {
    const { client, sftp } = await connect(port, "right")
    await expect(
      new Promise<void>((resolve, reject) =>
        sftp.writeFile("/big.pdf", Buffer.concat([Buffer.from("%PDF"), Buffer.alloc(2 * 1024 * 1024)]), (e) =>
          e ? reject(e) : resolve(),
        ),
      ),
    ).rejects.toThrow()
    client.end()
  })
})

describe("sweep cadence", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "pkcs1", format: "pem" },
  })

  async function countSweeps(busy: boolean): Promise<number> {
    let sweeps = 0
    const app: AppClient = {
      authenticate: async () => false,
      upload: async () => ({ accepted: false, reason: "test" }),
      close: async () => ({ closed: true }),
      sweep: async () => {
        sweeps++
        return { closed: 0, regrouped: 0, reanalyzed: 0, busy }
      },
    }
    const gateway = createGateway({
      hostKey: privateKey,
      app,
      log: createLoggerFactory([])("sftp-gateway"),
      maxFileBytes: 1024,
      sweepIntervalMs: 20,
      sweepIdleMs: 60_000,
    })
    await gateway.listen(0, "127.0.0.1")
    await wait(400)
    await gateway.close()
    return sweeps
  }

  it("ticks fast while the app is busy", async () => {
    expect(await countSweeps(true)).toBeGreaterThan(3)
  })

  it("backs off when the app is idle, so it can sleep", async () => {
    expect(await countSweeps(false)).toBe(1)
  })
})

describe("parseProxyHeader", () => {
  const v2 = (command: number, family: number, address: number[]) => {
    const head = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a, 0x20 | command, family, 0, 0])
    head.writeUInt16BE(address.length, 14)
    return Buffer.concat([head, Buffer.from(address)])
  }

  it("reads the client address from a v1 line", () => {
    const data = Buffer.from("PROXY TCP4 81.166.1.2 10.0.0.1 51000 22\r\nSSH-2.0-x")
    expect(parseProxyHeader(data)).toEqual({ kind: "ok", ip: "81.166.1.2", length: 41 })
    expect(parseProxyHeader(Buffer.from("PROXY UNKNOWN\r\n"))).toEqual({ kind: "ok", ip: null, length: 15 })
  })

  it("reads the client address from a v2 header", () => {
    const ipv4 = [81, 166, 1, 2, 10, 0, 0, 1, 0xc7, 0x38, 0, 22]
    expect(parseProxyHeader(v2(1, 0x11, ipv4))).toEqual({ kind: "ok", ip: "81.166.1.2", length: 28 })
    const ipv6 = [0x2a, 0x01, ...Array<number>(13).fill(0), 1, ...Array<number>(16).fill(0), 0, 1, 0, 22]
    expect(parseProxyHeader(v2(1, 0x21, ipv6))).toEqual({ kind: "ok", ip: "2a01::1", length: 52 })
    expect(parseProxyHeader(v2(0, 0, []))).toEqual({ kind: "ok", ip: null, length: 16 })
  })

  it("waits for a split header and refuses anything else", () => {
    expect(parseProxyHeader(Buffer.from("PROXY TCP4 81.1"))).toEqual({ kind: "incomplete" })
    const ipv4 = v2(1, 0x11, [81, 166, 1, 2, 10, 0, 0, 1, 0xc7, 0x38, 0, 22])
    expect(parseProxyHeader(ipv4.subarray(0, 20))).toEqual({ kind: "incomplete" })
    expect(parseProxyHeader(v2(1, 0x11, [81, 166]))).toEqual({ kind: "invalid" })
    expect(parseProxyHeader(Buffer.from("SSH-2.0-OpenSSH_10.3\r\n"))).toEqual({ kind: "invalid" })
    expect(parseProxyHeader(Buffer.from("PROXY TCP4 nonsense\r\n"))).toEqual({ kind: "invalid" })
  })
})

describe("SFTP gateway behind the PROXY protocol", () => {
  const received: Received[] = []
  const events: LogEvent[] = []
  let app: { server: HttpServer; url: string }
  let gateway: ReturnType<typeof createGateway>
  let port: number

  beforeAll(async () => {
    app = await startFakeApp(received)
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "pkcs1", format: "pem" },
    })
    gateway = createGateway({
      hostKey: privateKey,
      app: createAppClient({ appUrl: app.url, token: "secret" }),
      log: createLoggerFactory([{ log: (event) => events.push(event) }])("sftp-gateway"),
      maxFileBytes: 1024 * 1024,
      sweepIntervalMs: 0,
      proxyProtocol: true,
    })
    port = await gateway.listen(0, "127.0.0.1")
  })

  afterAll(async () => {
    await gateway.close()
    await new Promise((resolve) => app.server.close(resolve))
  })

  /** Connect the way Fly's proxy does: the header first, then the client. */
  function connectViaProxy(clientIp: string, password: string) {
    return new Promise<{ client: InstanceType<typeof Client>; sftp: SFTPWrapper }>((resolve, reject) => {
      const sock = createConnection(port, "127.0.0.1", () => {
        sock.write(`PROXY TCP4 ${clientIp} 10.0.0.1 51000 22\r\n`)
        const client = new Client()
        client
          .on("ready", () => client.sftp((error, sftp) => (error ? reject(error) : resolve({ client, sftp }))))
          .on("error", reject)
          .connect({ sock, username: "ngabcdefgh", password })
      })
    })
  }

  it("sees each client's own IP, so one client's failures do not lock out another", async () => {
    for (let i = 0; i < 11; i++) {
      await expect(connectViaProxy("203.0.113.9", "wrong")).rejects.toThrow()
    }
    const { client, sftp } = await connectViaProxy("81.166.1.2", "right")
    await new Promise<void>((resolve, reject) =>
      sftp.writeFile("/scan.pdf", Buffer.from("%PDF-1.7 scan"), (e) => (e ? reject(e) : resolve())),
    )
    client.end()
    const ips = events.filter((e) => e.message === "login attempt").map((e) => e.context.ip)
    expect(ips).toContain("203.0.113.9")
    expect(ips).toContain("81.166.1.2")
    expect(events.some((e) => e.message === "login blocked by the failure limit" && e.context.ip === "203.0.113.9")).toBe(true)
    expect(received.some((r) => r.path === "/api/ingest/sftp/upload")).toBe(true)
  })

  it("drops a connection that sends no header", async () => {
    await expect(connect(port, "right")).rejects.toThrow()
  })
})
