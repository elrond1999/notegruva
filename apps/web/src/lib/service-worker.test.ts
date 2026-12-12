import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"

function navigate(path: string) {
  const self = new EventTarget()
  const fetch = vi.fn(() => new Promise<Response>(() => {}))
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self, URL, fetch, setTimeout,
    caches: { match: async () => new Response("offline splash") },
  })
  const respondWith = vi.fn()
  self.dispatchEvent(Object.assign(new Event("fetch"), {
    request: { mode: "navigate", method: "GET", url: "https://example.org" + path },
    respondWith,
  }))
  return { fetch, respondWith }
}

it.each(["pdf", "zip", "part&part=cover"])("leaves %s downloads to the browser", format => {
  const { fetch, respondWith } = navigate("/api/notesett/123/download?format=" + format)
  expect(respondWith).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it("still shows the splash for a slow page navigation", async () => {
  vi.useFakeTimers()
  try {
    const { respondWith } = navigate("/notesett/123")
    await vi.advanceTimersByTimeAsync(3000)
    const response = await respondWith.mock.calls[0][0]
    expect(await response.text()).toBe("offline splash")
  } finally {
    vi.useRealTimers()
  }
})
