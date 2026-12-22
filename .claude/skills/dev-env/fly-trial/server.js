// Stand-in for the real web server: takes 6 s to listen, and is ready 8 s later.
const http = require("http"), fs = require("fs")
const version = fs.readFileSync("version.txt", "utf8").trim()
const up = Date.now()
const who = `${version} ${process.env.FLY_MACHINE_ID}`
setTimeout(() => {
  http.createServer((req, res) => {
    const ready = Date.now() - up > 14000
    const src = req.headers["fly-replay-src"]
    if (req.url === "/ready") { console.log("check", ready); res.writeHead(ready ? 200 : 503); return res.end(ready ? "ready" : "loading") }
    if (req.url === "/alive") return res.end(`alive ${who}`)
    if (req.url.startsWith("/asset/")) {
      const want = req.url.slice(7)
      if (want === version) return res.end(`asset ${want} from ${who}${src ? " (replayed)" : ""}`)
      const maker = /(?:^|; )web=([0-9a-f]{14})/.exec(req.headers.cookie ?? "")?.[1]
      if (!src && maker && maker !== process.env.FLY_MACHINE_ID) {
        res.writeHead(404, { "fly-replay": `instance=${maker};timeout=2s;fallback=force_self` })
        return res.end(`no ${want} at ${who}`)
      }
      if (src || req.headers["x-by-cookie"]) { res.writeHead(404); return res.end(`no ${want} at ${who} (replayed: ${src})`) }
      res.writeHead(404, { "fly-replay": "elsewhere=true;timeout=2s;fallback=force_self" })
      return res.end(`no ${want} at ${who}`)
    }
    const wait = ready ? 0 : 14000 - (Date.now() - up) // a page before "ready" is slow
    res.setHeader("set-cookie", `web=${process.env.FLY_MACHINE_ID}; Path=/; Max-Age=60`)
    setTimeout(() => res.end(`${who} ${process.env.FLY_PROCESS_GROUP}`), wait)
  }).listen(8080)
}, 6000)
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0))
