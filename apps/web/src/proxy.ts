/**
 * App-level auth gate (M10) — WorkOS AuthKit.
 *
 * Next 16 runs `proxy.ts` (the renamed `middleware.ts`) in the Node.js runtime
 * by default, so `process.env.WORKOS_*` is read at request time from the
 * container env (Fly secrets / local `.env.local`) — nothing is baked into the
 * image. The one exception is `NEXT_PUBLIC_WORKOS_REDIRECT_URI`, which Next
 * inlines at build time; it's a non-secret URL supplied as a Docker build arg.
 *
 * Auth is enforced everywhere, including local dev — `WORKOS_*` must be set for
 * the app to run. (`INGEST_CLAIM_TOKEN` is the only auth value that stays
 * optional locally, since the worker drain runs in-process in dev.)
 */
import { authkitProxy } from "@workos-inc/authkit-nextjs"
import type { NextFetchEvent, NextRequest } from "next/server"
import { machineCookie } from "@/lib/page-machine"

const gate = authkitProxy({
  middlewareAuth: {
    enabled: true,
    // Everything else requires a user session. Exemptions:
    // - `/`               public landing / sign-in fallback.
    // - `/login`          sign-in entry point (redirects to the hosted flow).
    // - `/callback`       the AuthKit redirect target.
    // - `/api/health`     cold-start probe, polled by the splash. (Fly's own
    //                     check, `/api/health/ready`, is answered by server.ts.)
    // - `/api/health/db`  database probe, called by the deploy workflow.
    // - `/api/ingest/claim` machine-to-machine worker drain (no session);
    //                     auth'd by its own INGEST_CLAIM_TOKEN instead.
    // - `/api/external/sync/kick` machine-to-machine wake-up of the sync
    //                     machine (no session); auth'd by INGEST_CLAIM_TOKEN.
    // - `/api/external/login/run` the portal login, passed on from `web` to
    //                     the sync machine (no session); answered only on the
    //                     sync machine, which is flycast only.
    // - `/api/ingest/sweep` the post-deploy recovery sweep from CI; auth'd by
    //                     SFTP_INGEST_TOKEN like the gateway's own sweep.
    // - `/api/ingest/email` inbound mail from the Cloudflare Email Worker. Mail
    //                     carries no session either; auth'd by EMAIL_INGEST_TOKEN,
    //                     then by recipient token + sender allowlist in the route.
    // - `/api/omr/*`    the OMR service asking for pages to read and answering
    //                     (no session); auth'd by OMR_SECRET, 404 without one.
    unauthenticatedPaths: [
      "/",
      "/login",
      "/callback",
      "/api/health",
      "/api/health/db",
      "/api/ingest/claim",
      "/api/external/sync/kick",
      "/api/external/login/run",
      "/api/ingest/email",
      "/api/ingest/sftp/auth",
      "/api/ingest/sftp/upload",
      "/api/ingest/sftp/close",
      "/api/ingest/sftp/sweep",
      "/api/ingest/sweep",
      "/api/omr/claim",
      "/api/omr/page",
      "/api/omr/result",
      "/api/omr/stopped",
    ],
  },
})

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  const response = await gate(request, event)
  // Names this machine, for the files of the page (lib/page-machine.ts). Here
  // and not in server.ts: a renewed session replaces every cookie set earlier.
  const cookie = machineCookie(process.env.FLY_MACHINE_ID)
  if (cookie) response?.headers.append("set-cookie", cookie)
  return response
}

export const config = {
  matcher: [
    // Gate everything except Next internals, public static assets, the icon
    // files Next serves from src/app (a signed-out browser still asks for the
    // favicon), and the iOS splash images in public/splash/.
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|sw.js|offline.html|fonts/|splash/).*)",
  ],
}
