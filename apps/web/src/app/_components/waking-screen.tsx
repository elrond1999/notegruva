"use client"

import { useEffect, useState } from "react"

/**
 * The "getting ready" splash (cold start, deploy or slow server), as a React component.
 *
 * The page actually served while the Fly machine boots is the self-contained
 * static file `apps/web/public/offline.html` (it must carry zero runtime deps so
 * the service worker can hand it back with no network). This component is the
 * design/preview mirror of that file — used by `waking-screen.stories.tsx` so
 * the layout, greeting and animation can be iterated in Storybook. Keep the markup,
 * styles and `wakingGreeting` buckets here in sync with `offline.html`.
 */

/** Idiomatic Norwegian greeting for a given local hour (0–23), 5-way. */
export function wakingGreeting(hour: number): string {
  if (hour >= 5 && hour < 10) return "God morgen"
  if (hour >= 10 && hour < 12) return "God formiddag"
  if (hour >= 12 && hour < 18) return "God dag"
  if (hour >= 18 && hour < 23) return "God kveld"
  return "God natt"
}

const STYLES = `
/* Self-hosted Fraunces (the exact subset next/font ships), so the wordmark and
   greeting render in the real display serif in Storybook / offline, not a system
   fallback. Declared style:normal like the app; CSS applies the faux italic. */
@font-face {
  font-family: "Fraunces";
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url("/fonts/fraunces-latin-var.woff2") format("woff2");
}
.waking-screen {
  --paper: #faf9f7;
  --ink: #21201c;
  --muted: #6f6a62;
  --bronze: #a18072;
  --bronze-soft: #c9b3a6;
  position: relative;
  min-height: 100svh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  background: var(--paper);
  color: var(--ink);
  font-family: "Inter Tight", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
.waking-screen::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.35;
  mix-blend-mode: multiply;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.35 0 0 0 0 0.25 0 0 0 0 0.15 0 0 0 0.22 0'/></filter><rect width='100%25' height='100%25' filter='url(%23n)'/></svg>");
}
.waking-wrap {
  position: relative;
  max-width: 30rem;
  text-align: center;
}
/* Exact replica of the top-bar wordmark (.brand-mark, Radix Heading size 4)
   from layout.tsx + globals.css: serif, italic, weight 500, 18px, line-height
   1.25, letter-spacing -0.01em; "Note" in sand-12, "gruva" in bronze-11
   (accent-11, the forced light theme). Keep in sync with offline.html. */
.waking-brand {
  margin: 0 0 2.75rem;
  font-family: "Fraunces", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  font-weight: 500;
  font-style: italic;
  font-size: 18px;
  line-height: 1.25;
  letter-spacing: -0.01em;
  color: #21201c;
}
.waking-brand b {
  color: #7d5e54;
  font-weight: 500;
  font-style: italic;
}
.waking-greeting {
  margin: 0 0 1.1rem;
  font-family: "Fraunces", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  font-weight: 500;
  font-size: clamp(2.1rem, 7vw, 3.1rem);
  letter-spacing: -0.01em;
  line-height: 1.15;
}
.waking-lead {
  margin: 0 0 0.5rem;
  font-family: "Fraunces", "Iowan Old Style", Palatino, Georgia, serif;
  font-style: italic;
  font-size: 1.1rem;
  color: var(--ink);
}
.waking-sub {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--muted);
}
.waking-pulse {
  display: inline-flex;
  gap: 0.5rem;
  margin-top: 2.75rem;
}
.waking-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--bronze);
  opacity: 0.3;
  animation: waking-breathe 1.4s ease-in-out infinite;
}
.waking-dot:nth-child(2) {
  animation-delay: 0.18s;
}
.waking-dot:nth-child(3) {
  animation-delay: 0.36s;
}
@keyframes waking-breathe {
  0%, 100% {
    opacity: 0.25;
    transform: translateY(0);
  }
  50% {
    opacity: 1;
    transform: translateY(-3px);
  }
}
.waking-status {
  margin-top: 1.5rem;
  min-height: 1.1em;
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  color: var(--bronze-soft);
}
@media (prefers-reduced-motion: reduce) {
  .waking-dot {
    animation: none;
    opacity: 0.6;
  }
}
`

interface WakingScreenProps {
  /** Override the greeting; defaults to one derived from the visitor's clock. */
  greeting?: string
  /** Show the "Kobler til …" reconnect line that appears after a failed poll. */
  connecting?: boolean
}

export function WakingScreen({
  greeting,
  connecting = false,
}: WakingScreenProps): React.JSX.Element {
  // Derive the clock greeting on the client so the markup matches offline.html
  // and there's no server/client time mismatch.
  const [autoGreeting, setAutoGreeting] = useState("God dag")
  useEffect(() => {
    setAutoGreeting(wakingGreeting(new Date().getHours()))
  }, [])
  const shown = greeting ?? autoGreeting

  return (
    <div className="waking-screen">
      <style>{STYLES}</style>
      <div className="waking-wrap">
        <p className="waking-brand">
          Note<b>gruva</b>
        </p>
        <h1 className="waking-greeting">{shown}</h1>
        <p className="waking-lead">Notegruva gjør seg klar …</p>
        <p className="waking-sub">
          Det kan være en oppdatering på vei inn. Notene dine ligger trygt,
          <br />
          så ta deg gjerne en kopp kaffe imens.
        </p>
        <div className="waking-pulse" aria-hidden="true">
          <span className="waking-dot" />
          <span className="waking-dot" />
          <span className="waking-dot" />
        </div>
        <p className="waking-status" role="status" aria-live="polite">
          {connecting ? "Kobler til …" : ""}
        </p>
      </div>
    </div>
  )
}
