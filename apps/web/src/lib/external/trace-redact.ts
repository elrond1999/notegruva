/**
 * Clean a Playwright trace before it is stored. A trace records every network
 * request with its cookies, headers and bodies, so a raw one is a working
 * Styreportalen login. Three passes, from specific to blunt:
 *
 * 1. `*.network`: auth-ish headers, cookies and query params get their value
 *    replaced; requests to sign-in / token endpoints lose their bodies (the
 *    files they point at are dropped).
 * 2. `*.trace`: password inputs in DOM snapshots lose their value.
 * 3. Every file: each secret the caller passes (the session's own cookie,
 *    localStorage and IndexedDB values, any password field's value) is
 *    replaced wherever it appears, so a token in a place the first two passes
 *    don't know is caught too.
 *
 * See `docs/specs/third-party-ingest-styreportalen.md#debugging-a-failed-sync`.
 */
import type { ZipEntries } from "./zip"

export const REDACTED = "[redacted]"

const SECRET_HEADER = /^(cookie|set-cookie|authorization|proxy-authorization|x-firebase-.*|x-goog-.*(auth|token).*)$/i
const SECRET_PARAM = /httpheaders|token|auth|password|secret|session/i
/** Firebase Auth's endpoints, plus anything that looks like a sign-in path. */
const AUTH_HOSTS = new Set(["identitytoolkit.googleapis.com", "securetoken.googleapis.com"])
const AUTH_PATH = /token|login|signin|sign-in|auth/i
/** Session values shorter than this are too likely to be ordinary words. */
const MIN_SESSION_SECRET = 16
/** Never scrub shorter needles than this, whatever the caller passes. */
const MIN_NEEDLE = 4

export function redactTrace(entries: ZipEntries, secrets: ReadonlyArray<string>): ZipEntries {
  const dropped = new Set<string>()
  const out: ZipEntries = new Map()
  for (const [name, content] of entries) {
    if (name.endsWith(".network")) {
      out.set(name, mapJsonLines(content, (line) => redactNetworkLine(line, dropped)))
    } else if (name.endsWith(".trace")) {
      out.set(name, mapJsonLines(content, redactPasswordInputs))
    } else {
      out.set(name, content)
    }
  }
  for (const sha1 of dropped) out.delete(`resources/${sha1}`)

  const needles = [...new Set(secrets)]
    .filter((s) => s.length >= MIN_NEEDLE)
    .map((s) => Buffer.from(s, "utf8"))
  const redacted = Buffer.from(REDACTED, "utf8")
  for (const [name, content] of out) out.set(name, replaceAll(content, needles, redacted))
  return out
}

/**
 * Every string worth scrubbing in a Playwright `storageState`: cookie values,
 * localStorage values and IndexedDB record values (Firebase keeps its refresh
 * token there). Names, domains and origins are left out, and so are URLs
 * inside values: scrubbing the portal's own hostname would blank every URL
 * in the bundle.
 */
export function secretsOf(storageState: unknown): string[] {
  const found: string[] = []
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (v.length >= MIN_SESSION_SECRET && !/^https?:\/\//i.test(v)) found.push(v)
      // A stored JSON value (Firebase's user object) hides its tokens inside.
      if (v.startsWith("{") || v.startsWith("[")) {
        try {
          walk(JSON.parse(v))
        } catch {
          // not JSON
        }
      }
    } else if (Array.isArray(v)) {
      v.forEach(walk)
    } else if (isRecord(v)) {
      Object.values(v).forEach(walk)
    }
  }
  if (!isRecord(storageState)) return found
  const hosts = new Set<string>()
  for (const cookie of asArray(storageState.cookies)) {
    if (!isRecord(cookie)) continue
    walk(cookie.value)
    if (typeof cookie.domain === "string") hosts.add(cookie.domain.replace(/^\./, ""))
  }
  for (const origin of asArray(storageState.origins)) {
    if (!isRecord(origin)) continue
    if (typeof origin.origin === "string") hosts.add(origin.origin.replace(/^https?:\/\//, ""))
    for (const item of asArray(origin.localStorage)) if (isRecord(item)) walk(item.value)
    for (const database of asArray(origin.indexedDB)) {
      if (!isRecord(database)) continue
      for (const store of asArray(database.stores)) {
        if (!isRecord(store)) continue
        for (const record of asArray(store.records)) {
          if (isRecord(record)) [record.value, record.valueEncoded].forEach(walk)
        }
      }
    }
  }
  // A Firebase user object may name the portal's own host (authDomain).
  return found.filter((s) => !hosts.has(s))
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function mapJsonLines(content: Buffer, fn: (line: unknown) => unknown): Buffer {
  const lines = content.toString("utf8").split("\n")
  return Buffer.from(
    lines
      .map((line) => {
        if (!line.trim()) return line
        try {
          return JSON.stringify(fn(JSON.parse(line)))
        } catch {
          // Not a line we can read: keep it out rather than risk a secret.
          return ""
        }
      })
      .join("\n"),
    "utf8",
  )
}

/** HAR-style `[{ name, value }]` lists: headers, cookies, query params. */
function redactNameValues(list: unknown, all: boolean, pattern: RegExp): unknown {
  if (!Array.isArray(list)) return list
  return list.map((item: unknown) => {
    if (!isRecord(item) || typeof item.name !== "string") return item
    return all || pattern.test(item.name) ? { ...item, value: REDACTED } : item
  })
}

function redactUrl(url: unknown): unknown {
  if (typeof url !== "string") return url
  try {
    const u = new URL(url)
    let changed = false
    for (const key of [...u.searchParams.keys()]) {
      if (SECRET_PARAM.test(key)) {
        u.searchParams.set(key, REDACTED)
        changed = true
      }
    }
    return changed ? u.toString() : url
  } catch {
    return url
  }
}

function isAuthUrl(url: unknown): boolean {
  if (typeof url !== "string") return false
  try {
    const u = new URL(url)
    return AUTH_HOSTS.has(u.hostname) || AUTH_PATH.test(u.pathname)
  } catch {
    return false
  }
}

function redactNetworkLine(line: unknown, dropped: Set<string>): unknown {
  if (!isRecord(line) || !isRecord(line.snapshot)) return line
  const snap = line.snapshot
  const request = isRecord(snap.request) ? snap.request : null
  const response = isRecord(snap.response) ? snap.response : null
  const auth = isAuthUrl(request?.url)

  const cleanRequest = request && {
    ...request,
    url: redactUrl(request.url),
    cookies: redactNameValues(request.cookies, true, SECRET_HEADER),
    headers: redactNameValues(request.headers, false, SECRET_HEADER),
    queryString: redactNameValues(request.queryString, false, SECRET_PARAM),
    ...(isRecord(request.postData)
      ? { postData: auth ? dropBody(request.postData, dropped) : request.postData }
      : {}),
  }
  const cleanResponse = response && {
    ...response,
    cookies: redactNameValues(response.cookies, true, SECRET_HEADER),
    headers: redactNameValues(response.headers, false, SECRET_HEADER),
    ...(auth && isRecord(response.content)
      ? { content: dropBody(response.content, dropped) }
      : {}),
  }
  return {
    ...line,
    snapshot: {
      ...snap,
      ...(cleanRequest ? { request: cleanRequest } : {}),
      ...(cleanResponse ? { response: cleanResponse } : {}),
    },
  }
}

/** A body record without its text or the resource file holding it. */
function dropBody(body: Record<string, unknown>, dropped: Set<string>): Record<string, unknown> {
  if (typeof body._sha1 === "string") dropped.add(body._sha1)
  const { _sha1: _, text: __, params: ___, ...rest } = body
  return { ...rest, text: REDACTED }
}

/** Snapshot nodes are `[tag, attrs, ...children]`; walk them all. */
function redactPasswordInputs(v: unknown): unknown {
  if (Array.isArray(v)) {
    const [tag, attrs] = v
    if (
      typeof tag === "string" &&
      tag.toUpperCase() === "INPUT" &&
      isRecord(attrs) &&
      typeof attrs.type === "string" &&
      attrs.type.toLowerCase() === "password"
    ) {
      const clean = { ...attrs }
      for (const key of ["value", "__playwright_value_"]) if (key in clean) clean[key] = REDACTED
      return [tag, clean, ...v.slice(2).map(redactPasswordInputs)]
    }
    return v.map(redactPasswordInputs)
  }
  if (isRecord(v)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactPasswordInputs(x)]))
  }
  return v
}

function replaceAll(content: Buffer, needles: ReadonlyArray<Buffer>, by: Buffer): Buffer {
  let buf = content
  for (const needle of needles) {
    let at = buf.indexOf(needle)
    if (at < 0) continue
    const parts: Buffer[] = []
    let from = 0
    while (at >= 0) {
      parts.push(buf.subarray(from, at), by)
      from = at + needle.length
      at = buf.indexOf(needle, from)
    }
    parts.push(buf.subarray(from))
    buf = Buffer.concat(parts)
  }
  return buf
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}
