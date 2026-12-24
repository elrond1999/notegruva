# Make the throwaway app: two web and two worker machines (256 MB). Prints its address.
#   cp -r .claude/skills/dev-env/fly-trial <scratchpad>/trial && cd <scratchpad>/trial && bash up.sh
set -e
APP=bg-trial-$(openssl rand -hex 4)
echo "$APP" > app.txt; echo v1 > version.txt
sed -i '' "s/^app = .*/app = '$APP'/" fly.toml
fly apps create "$APP" --org personal | tail -1
fly deploy --remote-only --ha=false > up.log 2>&1 || { tail -20 up.log; exit 1; }
fly scale count web=2 worker=2 --yes | tail -3
fly machine run node:22-alpine sleep 14400 --app "$APP" --region arn --name prober --vm-memory 512 > prober.log 2>&1 || { tail -5 prober.log; exit 1; }
fly machines list --json | python3 -c "import json,sys; [print(m['id']) for m in json.load(sys.stdin) if m['name'] == 'prober']" > prober.txt
bash ids.sh; echo "https://$APP.fly.dev  (when done: fly apps destroy $APP --yes)"
