/**
 * Liveness probe, polled by the splash. Fly's check on a web machine is
 * `/api/health/ready` (server.ts), which also waits for the pages to load.
 *
 * Deliberately does no DB or storage work: it answers as soon as Next.js is up
 * and serving, which is exactly the moment the offline cold-start splash
 * (`public/offline.html`) wants to stop waiting and reload into the real app.
 * The poll request also doubles as a wake signal for the scaled-to-zero `web`
 * machine. Kept out of any cache so every poll reflects current liveness.
 */
export const dynamic = "force-dynamic"

export function GET(): Response {
  return new Response("ok", {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  })
}
