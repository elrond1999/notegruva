// One request every 250 ms until stopped; prints each change and every slow or failed answer.
const url = process.argv[2], end = Date.now() + Number(process.argv[3]) * 1000, t0 = Date.now()
const all = []
const one = async () => {
  const at = Date.now()
  let what
  try { const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { connection: "close" } }); what = r.ok ? await r.text() : `HTTP ${r.status}` } catch (e) { what = `ERR ${e.cause?.code ?? e.name}` }
  all.push({ at: (at - t0) / 1000, ms: Date.now() - at, what })
}
const running = []
while (Date.now() < end) { running.push(one()); await new Promise((r) => setTimeout(r, 250)) }
await Promise.all(running)
all.sort((a, b) => a.at - b.at)
let last
for (const r of all) { if (r.what !== last || r.ms > 1500) console.log(`${r.at.toFixed(1)} s  ${String(r.ms).padStart(6)} ms  ${r.what}`); last = r.what }
const bad = all.filter((r) => /^(HTTP|ERR)/.test(r.what)), slow = all.filter((r) => r.ms > 1500)
console.log(`${all.length} requests, ${bad.length} failed, ${slow.length} over 1.5 s, slowest ${Math.max(...all.map((r) => r.ms))} ms`)
