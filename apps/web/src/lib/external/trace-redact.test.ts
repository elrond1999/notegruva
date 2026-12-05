import { describe, expect, it } from "vitest"
import { REDACTED, redactTrace, secretsOf } from "./trace-redact"
import { readZip, writeZip } from "./zip"

const ID_TOKEN = "eyJhbGciOiJSUzI1NiJ9.idtoken-payload.signature"
const REFRESH = "AMf-vBrefresh-token-value-1234567890"

function networkLine(request: Record<string, unknown>, response: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "resource-snapshot",
    snapshot: {
      request: { method: "POST", cookies: [], headers: [], queryString: [], ...request },
      response: { status: 200, cookies: [], headers: [], content: { size: 0 }, ...response },
    },
  })
}

function text(entries: Map<string, Buffer>, name: string): string {
  return entries.get(name)?.toString("utf8") ?? ""
}

describe("redactTrace", () => {
  it("blanks cookies, auth headers and token query params, keeps the rest", () => {
    const line = networkLine({
      url: `https://firestore.googleapis.com/Listen/channel?database=x&%24httpHeaders=Authorization%3ABearer`,
      cookies: [{ name: "sid", value: "cookie-value" }],
      headers: [
        { name: "Authorization", value: `Bearer ${ID_TOKEN}` },
        { name: "content-type", value: "application/json" },
      ],
      queryString: [
        { name: "database", value: "x" },
        { name: "$httpHeaders", value: "Authorization:Bearer" },
      ],
    })
    const out = redactTrace(new Map([["trace.network", Buffer.from(line)]]), [])
    const snap = JSON.parse(text(out, "trace.network")).snapshot

    expect(snap.request.cookies).toEqual([{ name: "sid", value: REDACTED }])
    expect(snap.request.headers).toEqual([
      { name: "Authorization", value: REDACTED },
      { name: "content-type", value: "application/json" },
    ])
    expect(snap.request.queryString).toEqual([
      { name: "database", value: "x" },
      { name: "$httpHeaders", value: REDACTED },
    ])
    expect(new URL(snap.request.url).searchParams.get("$httpHeaders")).toBe(REDACTED)
    expect(new URL(snap.request.url).searchParams.get("database")).toBe("x")
  })

  it("drops the bodies of token requests and the files that hold them", () => {
    const line = networkLine(
      {
        url: "https://securetoken.googleapis.com/v1/token?key=abc",
        postData: { mimeType: "text/plain", text: "", _sha1: "req.txt" },
      },
      { content: { size: 10, mimeType: "application/json", _sha1: "resp.json" } },
    )
    const firestore = networkLine({
      url: "https://firestore.googleapis.com/Write/channel",
      postData: { mimeType: "text/plain", text: "", _sha1: "write.txt" },
    })
    const out = redactTrace(
      new Map([
        ["trace.network", Buffer.from(`${line}\n${firestore}\n`)],
        ["resources/req.txt", Buffer.from(`refresh_token=${REFRESH}`)],
        ["resources/resp.json", Buffer.from(`{"id_token":"${ID_TOKEN}"}`)],
        ["resources/write.txt", Buffer.from("a write the portal made")],
      ]),
      [],
    )

    expect(out.has("resources/req.txt")).toBe(false)
    expect(out.has("resources/resp.json")).toBe(false)
    expect(text(out, "resources/write.txt")).toBe("a write the portal made")
    const auth = JSON.parse(text(out, "trace.network").split("\n")[0])
    expect(auth.snapshot.request.postData).toEqual({ mimeType: "text/plain", text: REDACTED })
    expect(auth.snapshot.response.content._sha1).toBeUndefined()
  })

  it("blanks password inputs in DOM snapshots", () => {
    const snapshot = JSON.stringify({
      type: "frame-snapshot",
      snapshot: {
        html: [
          "HTML",
          {},
          ["BODY", {}, ["INPUT", { type: "password", value: "hunter2", __playwright_value_: "hunter2" }]],
          ["INPUT", { type: "text", __playwright_value_: "Alto sax 1" }],
        ],
      },
    })
    const out = text(redactTrace(new Map([["trace.trace", Buffer.from(snapshot)]]), []), "trace.trace")

    expect(out).not.toContain("hunter2")
    expect(out).toContain("Alto sax 1")
  })

  it("scrubs the session's own secrets from every file", () => {
    const out = redactTrace(
      new Map([
        ["trace.trace", Buffer.from(JSON.stringify({ type: "console", text: `token ${REFRESH}` }))],
        ["resources/page.html", Buffer.from(`<script>var t="${ID_TOKEN}"</script>`)],
      ]),
      [REFRESH, ID_TOKEN, "short"],
    )

    expect(text(out, "trace.trace")).toContain(`token ${REDACTED}`)
    expect(text(out, "resources/page.html")).toBe(`<script>var t="${REDACTED}"</script>`)
  })

  it("drops a line it cannot parse rather than keep a secret in it", () => {
    const out = redactTrace(new Map([["trace.network", Buffer.from(`not json ${ID_TOKEN}`)]]), [])
    expect(text(out, "trace.network")).toBe("")
  })
})

describe("secretsOf", () => {
  it("finds cookie values and tokens inside stored JSON (Firebase's IndexedDB user)", () => {
    const state = {
      cookies: [{ name: "sid", value: "cookie-value-long-enough", domain: "x" }],
      origins: [
        {
          origin: "https://drift.styreportalen.no",
          localStorage: [{ name: "k", value: JSON.stringify({ token: ID_TOKEN }) }],
          indexedDB: [
            {
              name: "firebaseLocalStorageDb",
              stores: [{ records: [{ value: { stsTokenManager: { refreshToken: REFRESH } } }] }],
            },
          ],
        },
      ],
    }
    const found = secretsOf(state)

    expect(found).toContain("cookie-value-long-enough")
    expect(found).toContain(ID_TOKEN)
    expect(found).toContain(REFRESH)
    expect(found).not.toContain("sid")
  })

  it("leaves out the portal's own host and URLs, so URLs in the bundle stay readable", () => {
    const state = {
      cookies: [{ name: "sid", value: "x", domain: ".drift.styreportalen.no" }],
      origins: [
        {
          origin: "https://drift.styreportalen.no",
          localStorage: [
            {
              name: "firebase:authUser",
              value: JSON.stringify({
                authDomain: "drift.styreportalen.no",
                photoURL: "https://drift.styreportalen.no/avatar.png",
                refreshToken: REFRESH,
              }),
            },
          ],
        },
      ],
    }
    expect(secretsOf(state).filter((s) => !s.startsWith("{"))).toEqual([REFRESH])
  })
})

describe("zip", () => {
  it("reads back what it writes", () => {
    const entries = new Map([
      ["info.json", Buffer.from('{"a":1}')],
      ["resources/æøå.txt", Buffer.from("norsk")],
      ["empty", Buffer.alloc(0)],
    ])
    expect(readZip(writeZip(entries))).toEqual(entries)
  })
})
