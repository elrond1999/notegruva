/**
 * The PROXY protocol header (v1 text and v2 binary,
 * https://www.haproxy.org/download/2.9/doc/proxy-protocol.txt) that Fly's
 * proxy puts in front of a TCP stream when the service port has
 * `handlers = ["proxy_proto"]`. Without it every client shows up as the
 * proxy's own address, so a per-IP limit becomes one shared bucket.
 */
import type { Socket } from "node:net"

export type ProxyHeader =
  | { kind: "incomplete" }
  | { kind: "invalid" }
  /** `ip` is null for a header that carries no address (v1 UNKNOWN, v2
   *  LOCAL or a non-IP family): keep the socket's own address then. */
  | { kind: "ok"; ip: string | null; length: number }

const V2_SIGNATURE = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a])
const V1_PREFIX = Buffer.from("PROXY ")
/** The longest v1 line, CRLF included, per the spec. */
const V1_MAX = 107

/** Read a PROXY header from the start of `data`. */
export function parseProxyHeader(data: Buffer): ProxyHeader {
  if (startsWithPart(data, V2_SIGNATURE)) return parseV2(data)
  if (startsWithPart(data, V1_PREFIX)) return parseV1(data)
  return { kind: "invalid" }
}

/** True when `data` is a prefix of `marker`, or starts with all of it. */
function startsWithPart(data: Buffer, marker: Buffer): boolean {
  const n = Math.min(data.length, marker.length)
  return data.subarray(0, n).equals(marker.subarray(0, n))
}

function parseV1(data: Buffer): ProxyHeader {
  const end = data.indexOf("\r\n")
  if (end === -1) return data.length < V1_MAX ? { kind: "incomplete" } : { kind: "invalid" }
  const length = end + 2
  if (length > V1_MAX) return { kind: "invalid" }
  const parts = data.subarray(0, end).toString("ascii").split(" ")
  if (parts[1] === "UNKNOWN") return { kind: "ok", ip: null, length }
  if ((parts[1] !== "TCP4" && parts[1] !== "TCP6") || parts.length !== 6) return { kind: "invalid" }
  return { kind: "ok", ip: parts[2] ?? null, length }
}

function parseV2(data: Buffer): ProxyHeader {
  if (data.length < 16) return { kind: "incomplete" }
  const versionCommand = data[12] ?? 0
  if (versionCommand >> 4 !== 2) return { kind: "invalid" }
  const length = 16 + data.readUInt16BE(14)
  if (data.length < length) return { kind: "incomplete" }
  const command = versionCommand & 0x0f
  if (command === 0) return { kind: "ok", ip: null, length } // LOCAL: a health check
  if (command !== 1) return { kind: "invalid" }
  const family = (data[13] ?? 0) >> 4
  if (family === 1) {
    if (length < 16 + 12) return { kind: "invalid" }
    return { kind: "ok", ip: [...data.subarray(16, 20)].join("."), length }
  }
  if (family === 2) {
    if (length < 16 + 36) return { kind: "invalid" }
    const groups: string[] = []
    for (let i = 16; i < 32; i += 2) groups.push(data.readUInt16BE(i).toString(16))
    // URL compresses the address to its usual short form.
    return { kind: "ok", ip: new URL(`http://[${groups.join(":")}]`).hostname.slice(1, -1), length }
  }
  return { kind: "ok", ip: null, length }
}

/**
 * Wait for the PROXY header on a fresh socket, then call `ready` with the
 * client's real address, the header consumed and the bytes after it put
 * back. A socket that sends no valid header in time is destroyed: with the
 * handler enabled, only Fly's health check connects without one, and it
 * only needs the TCP connect to succeed.
 */
export function readProxyHeader(
  socket: Socket,
  ready: (ip: string | null) => void,
  timeoutMs = 10_000,
): void {
  let buffered = Buffer.alloc(0)
  const timer = setTimeout(() => socket.destroy(), timeoutMs)
  const fail = () => {
    clearTimeout(timer)
    socket.off("data", onData)
    socket.destroy()
  }
  const onData = (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk])
    const header = parseProxyHeader(buffered)
    if (header.kind === "incomplete") return
    if (header.kind === "invalid") return fail()
    clearTimeout(timer)
    socket.off("data", onData)
    socket.pause()
    const rest = buffered.subarray(header.length)
    if (rest.length > 0) socket.unshift(rest)
    ready(header.ip)
  }
  socket.on("data", onData)
  socket.on("error", () => clearTimeout(timer))
  socket.on("close", () => clearTimeout(timer))
}
