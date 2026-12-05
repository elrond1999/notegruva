# syntax=docker/dockerfile:1.7
#
# Notegruva SFTP gateway: Fly.io image. Built from the repo root so the
# workspace package it depends on (@notegruva/log) is in the context:
#   fly deploy --config apps/sftp-gateway/fly.toml --dockerfile apps/sftp-gateway/Dockerfile .

FROM node:22-bookworm-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1

# Same pnpm as the web image (see the root Dockerfile).
RUN corepack enable && corepack prepare pnpm@9.15.1 --activate

WORKDIR /app
COPY . .

# Only the gateway and what it depends on; the trailing `...` pulls in
# workspace dependencies.
RUN pnpm install --frozen-lockfile --filter @notegruva/sftp-gateway... \
 && pnpm --filter @notegruva/log build \
 && pnpm --filter @notegruva/sftp-gateway build

ENV NODE_ENV=production \
    PORT=2222

EXPOSE 2222
CMD ["node", "apps/sftp-gateway/dist/index.js"]
