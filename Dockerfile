# syntax=docker/dockerfile:1.7
#
# Notegruva web app — Fly.io image.
#
# Uses Microsoft's official Playwright image, which already bundles Chromium,
# Node.js, and the system libraries Playwright needs. Pin the tag to the
# playwright version in pnpm-lock.yaml so the bundled browser binary matches
# the API surface our code links against.

ARG PLAYWRIGHT_VERSION=v1.59.1
ARG WEB_VARIANT=base
FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION}-noble AS base

# Staging only. Cache the models separately from changes to the web app.
FROM base AS studio-homr
ENV STUDIO_HOMR_PYTHON=/opt/homr/bin/python
COPY apps/omr/install-homr.sh /tmp/install-homr.sh
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3-venv libglib2.0-0t64 libgomp1 \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/homr \
 && sh /tmp/install-homr.sh "$STUDIO_HOMR_PYTHON"
COPY apps/omr/service.py apps/omr/bar_facts.py apps/omr/studio.py /app/apps/omr/
RUN --network=none cd /app/apps/omr && "$STUDIO_HOMR_PYTHON" -c 'from service import HomrReader; HomrReader()'

FROM ${WEB_VARIANT} AS web

# Note: NODE_ENV is *not* set yet — pnpm@9 skips devDependencies when
# NODE_ENV=production, but the build needs them (turbo, next, typescript,
# vitest, …). We flip NODE_ENV=production after the build, just before CMD.
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1 \
    NEXT_TELEMETRY_DISABLED=1

# System packages:
#   poppler-utils  — `pdfimages`/`pdfinfo`/`pdftoppm`, used by packages/core/pdf
#                    for the fast scanned-PDF extraction path. Locally these
#                    come from Homebrew; without them core silently falls back
#                    to slower/less-accurate routes (this is the gap the
#                    Vercel deployment lived with).
#   tesseract-ocr  — `tesseract` binary used by packages/core/ocr for the
#                    orientation/skew OCR signal. Code probes via `which` and
#                    skips when absent, so the prod pipeline differs from
#                    local in subtle ways without it.
#                    Installed from ppa:alex-p/tesseract-ocr5 (5.5.x), NOT
#                    noble's 5.3.4: the orient vote thresholds are tuned
#                    against 5.5.x scores (Homebrew dev machines), and 5.3.4
#                    reads sparse continuation pages at ~⅓ the confidence —
#                    measured 0.046 vs 0.128 on the Loch Lomond String Bass p2
#                    fixture — which silently drops the tesseract rescue vote
#                    and ships those pages upside down. CI installs from the
#                    same PPA so tests exercise the prod engine.
#   tesseract-ocr-{eng,nor} — language data packs; core invokes Tesseract
#                    with `-l eng+nor`. (Same tessdata_fast 4.1.0 data in the
#                    PPA, noble, and Homebrew — the engine version is what
#                    changes the scores. tessdata_best scores String Bass
#                    higher but flips the Baritone p2 verdict to the wrong
#                    side; keep fast.)
RUN apt-get update \
    && apt-get install -y --no-install-recommends software-properties-common \
    && add-apt-repository -y ppa:alex-p/tesseract-ocr5 \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        poppler-utils \
        tesseract-ocr \
        tesseract-ocr-eng \
        tesseract-ocr-nor \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@9.15.1 --activate

WORKDIR /app

# Workspace manifests first — keeps the install layer cached when only source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/image/package.json packages/image/package.json
COPY packages/log/package.json packages/log/package.json
COPY packages/ocr/package.json packages/ocr/package.json
COPY packages/parser/package.json packages/parser/package.json
COPY packages/telemetry/package.json packages/telemetry/package.json
COPY packages/vlm/package.json packages/vlm/package.json

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Source
COPY tsconfig.base.json turbo.json ./
COPY packages packages
COPY apps/web apps/web
COPY test-support test-support

# WorkOS redirect URI (M10). It's a `NEXT_PUBLIC_*` var, so Next inlines it at
# build time — it must be present here, not just at runtime. Non-secret (a URL),
# so it's passed as a build arg from fly.toml [build.args], not a Fly secret.
# The other WORKOS_* values are real secrets read at runtime by the Node-runtime
# proxy/routes; they stay out of the image (set via `fly secrets set`).
ARG NEXT_PUBLIC_WORKOS_REDIRECT_URI=""
ENV NEXT_PUBLIC_WORKOS_REDIRECT_URI=$NEXT_PUBLIC_WORKOS_REDIRECT_URI

# Build core + parser (tsc) then Next.js. Turbo respects `dependsOn: ["^build"]`
# so dependencies build before dependents.
#
# Next.js derives every Server Action ID from NEXT_SERVER_ACTIONS_ENCRYPTION_KEY.
# Without it each build makes a random key, so every deploy renames every
# action, and a tab opened before the deploy gets "Server Action ... was not
# found on the server" on its next click. The deploy workflow passes a fixed key
# as a build secret, so the IDs stay the same across deploys (docs/spec.md,
# *Deploys and shutdown*). Next also writes the key into the build output, so
# the runtime needs no Fly secret. A build without the secret (a local
# `docker build`) gets a random key, as before.
RUN --mount=type=secret,id=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \
    key="$(cat /run/secrets/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY 2>/dev/null || true)"; \
    [ -n "$key" ] || echo "WARNING: no NEXT_SERVER_ACTIONS_ENCRYPTION_KEY build secret; every Server Action gets a new ID and open tabs break"; \
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$key" pnpm build

# Pre-warm the PaddleOCR model cache. ppu-paddle-ocr fetches its ONNX models +
# dictionary from GitHub into ~/.cache/ppu-paddle-ocr on first use; bake them
# into the image here (build and runtime both run as root, so the path lines
# up). Scale-to-zero workers have no persistent disk — without this every cold
# boot re-downloaded the models mid-ingest, starving the box (the contention
# behind the upside-down Loch Lomond pages, see packages/core/src/orient) and
# risking a silent PP-OCRv4 fallback. warmPaddleOcr throws if v5 can't
# initialize, failing the build loudly instead of shipping a cold image.
RUN node -e "import('/app/packages/ocr/dist/index.js').then((m) => m.warmPaddleOcr()).catch((err) => { console.error(err); process.exit(1) })"

ENV NODE_ENV=production \
    PORT=8080 \
    HOSTNAME=0.0.0.0

EXPOSE 8080

CMD ["pnpm", "--filter", "@notegruva/web", "exec", "tsx", "server.ts"]
