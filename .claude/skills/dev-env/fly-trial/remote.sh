# run a local .mjs on the prober machine: remote.sh <file> <args...>
F=$1; shift; B=$(base64 < $F | tr -d '\n'); fly ssh console --machine $(cat prober.txt) -C "sh -c 'echo $B | base64 -d > /tmp/p.mjs; node /tmp/p.mjs $*'" 2>&1 | grep -v Connecting
