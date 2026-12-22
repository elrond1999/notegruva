# the deploy the proposal describes: build once, web blue-green, then the rest
set -e
t() { echo "[$(date +%T)] $*"; }
LABEL=$(cat version.txt)-$(date +%s)
t build; fly deploy --remote-only --build-only --push --image-label $LABEL > build.log 2>&1 || { tail -5 build.log; exit 1; }
IMG=registry.fly.io/$(cat app.txt):$LABEL
t web; fly deploy --image $IMG --process-groups web --strategy bluegreen > web.log 2>&1 || { tail -30 web.log; exit 1; }
t rest; fly deploy --image $IMG --process-groups worker --max-concurrent 1 > rest.log 2>&1 || { tail -30 rest.log; exit 1; }
t done
