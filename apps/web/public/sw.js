/*
 * Notegruva offline cold-start service worker.
 *
 * The Fly `web` machine scales to zero (fly.toml: min_machines_running = 0), so
 * a returning user's first request after an idle period pays a cold start — the
 * browser shows a blank page for the ~seconds it takes the VM to boot. Nothing
 * served from the origin can fill that gap, because the origin is what's booting.
 *
 * This worker, installed on a prior (warm) visit, precaches a self-contained
 * splash (/offline.html). On a navigation it races the network against a short
 * timeout: a warm server wins and the real page loads as normal; on a cold start
 * the timeout wins and we hand back the cached splash instantly. The original
 * navigation request keeps running in the background — it IS the signal that
 * wakes the machine — and the splash polls /api/health and reloads once the
 * server answers. So only returning users (who carry this worker) get the
 * "getting ready" message; first-time visitors fall back to the plain wait.
 *
 * The splash also fronts DEPLOY-WINDOW failures: a navigation answered with a
 * 5xx (Fly proxy mid-rollout, machine being replaced) gets the splash instead
 * of a raw error page. The splash's own loop guard (offline.html) keeps a
 * persistently-500ing origin from auto-reload cycling — after two quick
 * round-trips it parks on "prøv igjen om litt" with a manual retry.
 */
const CACHE = "notegruva-offline-v5"
const OFFLINE_URL = "/offline.html"
// Precached alongside the splash so its wordmark/greeting render in the real
// display serif (Fraunces) even when fully offline — not a system fallback.
const OFFLINE_ASSETS = [OFFLINE_URL, "/fonts/fraunces-latin-var.woff2"]
const PRECACHED_PATHS = new Set(OFFLINE_ASSETS)
// How long to wait for the origin before assuming a cold start and showing the
// splash. A warm server responds well under this; a cold VM takes much longer.
const NAV_TIMEOUT_MS = 3000
const TIMED_OUT = Symbol("timed-out")

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          OFFLINE_ASSETS.map((url) => new Request(url, { cache: "reload" }))
        )
      )
  )
  // Take over as soon as installed so the splash is available on the very next
  // cold start, not only after every tab has closed.
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
      )
      await self.clients.claim()
    })()
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request

  // Top-level navigations get the splash treatment.
  if (request.mode === "navigate") {
    // Safari can send download links as navigations. Building a PDF or ZIP
    // can take longer than the splash timeout. Let the browser wait for the file.
    if (/^\/api\/notesett\/[^/]+\/download\/?$/.test(new URL(request.url).pathname)) return

    event.respondWith(handleNavigation(request))
    return
  }

  // Precached splash assets (the Fraunces font) are served cache-first so the
  // splash renders in the real serif even fully offline. Everything else — API
  // calls (incl. /api/health) and other sub-resources — falls through to the
  // network untouched.
  if (request.method === "GET") {
    const path = new URL(request.url).pathname
    if (PRECACHED_PATHS.has(path)) {
      event.respondWith(
        caches.match(request, { ignoreVary: true }).then((hit) => hit || fetch(request))
      )
    }
  }
})

function timeout(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(TIMED_OUT), ms))
}

async function handleNavigation(request) {
  const network = fetch(request)
  try {
    const winner = await Promise.race([network, timeout(NAV_TIMEOUT_MS)])
    if (winner !== TIMED_OUT) {
      // Origin answered but with a server error — a deploy replacing machines
      // or a crashed instance. The raw 5xx page is useless to the user; serve
      // the splash, which polls /api/health and reloads when the new machines
      // answer (its loop guard handles the origin staying broken).
      if (winner.status >= 500) {
        const cached = await caches.match(OFFLINE_URL)
        if (cached) return cached
      }
      return winner
    }
    // Cold start: origin is slow. Show the splash now; `network` stays in flight
    // and keeps waking the machine. If we somehow have no cached splash, wait it
    // out on the network rather than failing the navigation.
    return (await caches.match(OFFLINE_URL)) || network
  } catch {
    // Origin unreachable (boot error, network blip). Serve the splash if cached;
    // it will keep polling until the server returns.
    const cached = await caches.match(OFFLINE_URL)
    if (cached) return cached
    return network
  }
}
