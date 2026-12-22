#!/usr/bin/env bash
# Type check apps/web/server.ts, which `tsc --noEmit` leaves out (it is not in
# tsconfig.json's `include`). Run it after every edit of server.ts.
set -u
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)/apps/web" || exit 2
config=tsconfig.server-check.json
trap 'rm -f "$config"' EXIT
echo '{"extends":"./tsconfig.json","include":["next-env.d.ts","server.ts"],"compilerOptions":{"incremental":false}}' > "$config"
npx tsc -p "$config"
