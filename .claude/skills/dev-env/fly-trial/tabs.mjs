// Each tab is a browser: one HTTP/2 connection, a page, then 6 of its files on that connection.
import http2 from "node:http2"
const [, , url, secs, useCookie] = process.argv, t0 = Date.now(), tabs = [], running = []
const ask = (s, path, headers = {}) => new Promise((ok, no) => { const r = s.request({ ":path": path, "x-by-cookie": "1", ...headers }); let h, b = ""; r.setTimeout(30000, () => no(new Error("timeout"))); r.on("response", (x) => (h = x)); r.on("data", (d) => (b += d)); r.on("end", () => ok({ status: h[":status"], cookie: h["set-cookie"]?.[0]?.split(";")[0], body: b })); r.on("error", no); r.end() })
const tab = async () => {
  const at = (Date.now() - t0) / 1000, s = http2.connect(url); s.on("error", () => {})
  try {
    const page = await ask(s, "/"), [version] = page.body.split(" ")
    const files = await Promise.all([1, 2, 3, 4, 5, 6].map(async () => { const b = Date.now(), f = await ask(s, `/asset/${version}`, useCookie === "yes" ? { cookie: page.cookie } : {}); return { ok: f.status === 200, passed: f.status === 200 && /replayed/.test(f.body), ms: Date.now() - b } }))
    tabs.push({ at, version, missing: files.filter((f) => !f.ok).length, passed: files.filter((f) => f.passed).length, ms: Math.max(...files.map((f) => f.ms)) })
  } catch (e) { tabs.push({ at, error: e.message }) } finally { s.close() }
}
while (Date.now() - t0 < secs * 1000) { running.push(tab()); await new Promise((r) => setTimeout(r, 300)) }
await Promise.all(running)
const ok = tabs.filter((t) => !t.error), vs = [...new Set(ok.map((t) => t.version))].map((v) => ok.filter((t) => t.version === v).map((t) => t.at))
const from = Math.min(...(vs[1] ?? [0])), to = Math.max(...vs[0]), both = ok.filter((t) => t.at >= from && t.at <= to)
console.log(`${tabs.length} tabs, ${tabs.length - ok.length} failed; both versions answer from ${from.toFixed(1)} to ${to.toFixed(1)} s`)
console.log(`in that time ${both.length} tabs: ${both.filter((t) => t.missing).length} miss a file, ${both.filter((t) => t.passed).length} got a file passed on, slowest file ${Math.max(...both.map((t) => t.ms))} ms; at other times ${ok.length - both.length} tabs, ${ok.filter((t) => t.missing && !both.includes(t)).length} miss a file`)
