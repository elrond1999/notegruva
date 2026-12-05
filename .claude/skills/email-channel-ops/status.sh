#!/usr/bin/env bash
# Show the whole email ingestion channel's live state in one shot: DNS,
# Cloudflare Email Routing (apex + ingestion subdomain), the Worker, and the
# app's secrets. Read-only — it never changes anything.
#
#   bash .claude/skills/email-channel-ops/status.sh [apex] [subdomain]
#
# Assembling this by hand takes five CLI calls and a dig; the point of the
# script is that the next run gets the picture in one.
set -uo pipefail

APEX="${1:-notegruva.no}"
SUB="${2:-post.$APEX}"
FLY_APP="${FLY_APP:-notegruva}"
WORKER="${WORKER:-notegruva-email}"
WR="npx -y wrangler@4"

section() { printf '\n\033[1m── %s\033[0m\n' "$1"; }

section "DNS"
printf 'MX %-24s %s\n' "$APEX" "$(dig +short MX "$APEX" | tr '\n' ' ' | sed 's/ $//')"
sub_mx=$(dig +short MX "$SUB" | tr '\n' ' ' | sed 's/ $//')
printf 'MX %-24s %s\n' "$SUB" "${sub_mx:-<none — subdomain not enabled (dashboard-only step)>}"

section "Email Routing zones"
$WR email routing list 2>/dev/null | sed -n '/┌/,/└/p'

section "Routing rules on $APEX"
# Includes the catch-all line. Rules for the ingestion subdomain show up here
# too — they are stored on the zone, matched by the full address.
$WR email routing settings "$APEX" 2>/dev/null | sed -n '/Email Routing for/,$p'
$WR email routing rules list "$APEX" 2>/dev/null | sed -n '/^Rule:/,$p'

section "Worker $WORKER"
$WR deployments list --name "$WORKER" 2>/dev/null | tail -12 \
  || echo "(no deployments — run pnpm deploy:email)"
echo "secrets:"
$WR secret list --name "$WORKER" 2>/dev/null || echo "  (none)"

section "App secrets ($FLY_APP)"
# 'Staged' means set but not yet applied to running machines — they land on the
# next deploy. A staged EMAIL_INGEST_TOKEN is why a live route can still 503.
fly secrets list -a "$FLY_APP" 2>/dev/null | grep -iE 'NAME|EMAIL_INGEST' \
  || echo "  (fly unavailable — check 'fly auth whoami')"
