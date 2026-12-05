import { createServer } from "node:http"
import { Readable } from "node:stream"
createServer(async (req, res) => {
  const r = new Request(`http://x${req.url}`, { method: "POST", headers: req.headers, body: Readable.toWeb(req), duplex: "half" })
  const send = (b) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(b))
  if (req.url.endsWith("/upload")) {
    const f = (await r.formData()).get("file")
    console.log("UPLOAD", f.name, f.type, f.size)
    return send({ accepted: true, quietAt: new Date(Date.now() + 500).toISOString() })
  }
  const b = await r.json(); console.log("CALL", req.url, b.username ?? "")
  if (req.url.endsWith("/sweep")) return send({ closed: 0, regrouped: 0, reanalyzed: 0 })
  send(req.url.endsWith("/auth") ? { ok: b.password === "pw" } : { closed: true })
}).listen(Number(process.env.PORT) || 3999)
