# syntax=docker/dockerfile:1.7
#
# A Linux (glibc) box for page-memory.mts, set up like the prod worker image
# (same base, tesseract, pnpm install) minus the Next build. macOS RSS hides
# what glibc does with freed memory, so take final numbers here.
#
#   docker build -f .claude/skills/diagnose/memory-linux.Dockerfile -t notegruva-mem .
#   docker run --rm --cpus 4 -e OCR_CONCURRENCY=1 -e OMP_NUM_THREADS=2 -e MALLOC_ARENA_MAX=2 \
#     -v ~/.cache/ppu-paddle-ocr:/root/.cache/ppu-paddle-ocr -v "$PWD/tmp/pages:/pages" \
#     -v "$PWD/.claude/skills/diagnose:/app/.claude/skills/diagnose:ro" \
#     -w /app/packages/core notegruva-mem \
#     npx tsx ../../.claude/skills/diagnose/page-memory.mts /pages/a.png /pages/b.png
#
# Pass the worker's fly.toml [env] values with -e (the image does not read
# fly.toml); --cpus 4 matches performance-4x. The model mount saves a download:
# an empty cache fills on first use. The scripts are mounted, since the root
# .dockerignore leaves .claude out. Rebuild after a change under packages/ or
# apps/web (the install layer stays cached).
FROM mcr.microsoft.com/playwright:v1.59.1-noble
RUN apt-get update \
    && apt-get install -y --no-install-recommends software-properties-common \
    && add-apt-repository -y ppa:alex-p/tesseract-ocr5 \
    && apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-nor \
    && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@9.15.1 --activate
WORKDIR /app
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
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web
RUN pnpm -r --filter "./packages/**" build
