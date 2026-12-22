// A member's first visit while every machine sleeps: one page request, and the splash's poll of /alive.
const url = process.argv[2], t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1)
const get = async (p, ms) => { const s = Date.now(); try { const r = await fetch(url + p, { signal: AbortSignal.timeout(ms), headers: { connection: "close" } }); return `${r.status} ${await r.text()} (${Date.now() - s} ms)` } catch (e) { return `ERR ${e.cause?.code ?? e.name} (${Date.now() - s} ms)` } }
const page = get("", 90000).then((r) => console.log(`page answered at ${at()} s: ${r}`))
for (let ok = false; !ok && Date.now() - t0 < 90000; ) { const r = await get("alive", 4000); if (r.startsWith("200")) { ok = true; console.log(`alive at ${at()} s: ${r}`) } else await new Promise((d) => setTimeout(d, 1000)) }
await page
