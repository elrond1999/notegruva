-- Replay the worker-hours cost alert (apps/web/src/lib/cost-alerts.ts) per hour
-- over the last 30 days: for each hour, the 24 hours before it. One row per day.
-- Run: .claude/skills/diagnose/prod-sql.sh "$(cat .claude/skills/diagnose/worker-hours-replay.sql)"
-- To try another rule, change the numbers in the three count(*) filter lines.
with ticks as (
  select generate_series(date_trunc('hour', now()) - interval '30 days', date_trunc('hour', now()), interval '1 hour') as t
), life as (
  select recorded_at, duration_ms from stage_timings
  where stage = 'machine.life' and detail->'machine'->>'group' = 'worker' and recorded_at > now() - interval '31 days'
), page as (
  select recorded_at, duration_ms / greatest(coalesce((detail->>'concurrency')::numeric, 1), 1) as busy_ms from stage_timings
  where stage = 'worker.page' and detail->'machine'->>'group' = 'worker' and recorded_at > now() - interval '31 days'
), roll as (
  select t,
    (select coalesce(sum(duration_ms), 0) / 3600000.0 from life where recorded_at > t - interval '24 hours' and recorded_at <= t) as alive_h,
    (select count(*) from life where recorded_at > t - interval '24 hours' and recorded_at <= t) as lives,
    (select coalesce(sum(busy_ms), 0) / 3600000.0 from page where recorded_at > t - interval '24 hours' and recorded_at <= t) as busy_h,
    (select count(*) from page where recorded_at > t - interval '24 hours' and recorded_at <= t) as pages
  from ticks
)
select t::date as day,
  round(max(alive_h)::numeric, 1) as max_alive_h,
  round(max(greatest(alive_h - busy_h, 0))::numeric, 1) as max_idle_h,
  round((array_agg(alive_h order by greatest(alive_h - busy_h, 0) desc))[1]::numeric, 1) as alive_h_at_max_idle,
  max(lives) as max_lives,
  max(pages) as max_pages,
  count(*) filter (where alive_h - busy_h > 4 and alive_h - busy_h > 0.5 * alive_h) as idle_alert_hours,
  count(*) filter (where alive_h > 48) as total_alert_hours,
  count(*) filter (where alive_h > 12) as old_rule_hours
from roll group by 1 order by 1
