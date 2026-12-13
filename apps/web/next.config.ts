import type { NextConfig } from "next"

const config: NextConfig = {
  transpilePackages: ["@notegruva/parser"],
  // @notegruva/telemetry MUST be external. It holds a module-singleton metrics
  // sink (registry.ts `active`): instrumentation.ts installs the DbMetricsSink
  // via setMetricsSink, and the stage code (in the external @notegruva/core)
  // reads it via getMetricsSink. If telemetry is bundled, Next gives the bundled
  // instrumentation its OWN copy — the sink is set on one instance and read from
  // another (the node_modules copy core uses), so every timing silently goes to
  // the Noop default and stage_timings stays empty in prod. Keeping it external
  // means both sides resolve the same node_modules singleton.
  // @sentry/node is external for the same class of reason plus its own: it
  // patches Node internals through OpenTelemetry, which only works on the real
  // node_modules copy — a bundled one would init a client the route code never
  // sees (lib/log.ts).
  serverExternalPackages: ["@notegruva/vlm", "@notegruva/core", "@notegruva/telemetry", "@sentry/node", "sharp", "unpdf", "pdfjs-dist", "@gutenye/ocr-node", "@gutenye/ocr-common", "ppu-paddle-ocr", "ppu-ocv", "@napi-rs/canvas", "pg"],
  experimental: {
    serverActions: {
      bodySizeLimit: "50mb",
    },
    // With proxy.ts (the WorkOS gate) present, Next buffers every matched
    // request body so it can be read in both the proxy and the route — capped
    // at 10MB by default. Bodies over the cap are silently truncated, which
    // breaks /api/ingest: formData() throws "expected boundary after body"
    // (500) on any upload >10MB. 200mb covers the ~100MB scanner PDFs the
    // ingest route is sized for (Cloudflare caps request bodies at 100MB
    // anyway). Note the buffer is held in memory on top of the route's own
    // arrayBuffer copy — sized for the 2gb web VM, not the 1gb it OOM'd on.
    proxyClientMaxBodySize: "200mb",
  },
}

export default config
