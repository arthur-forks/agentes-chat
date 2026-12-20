#!/bin/sh
# up.sh   Starts the three sides, each a container of the product's image:
#   wf67-up   the made-up outside services, at an address the outbound guard counts as public (network wf67-out)
#   wf67-srv  the server's side: the relay, with the repository's own net-guard.ts (networks wf67-out and wf67-inner)
#   wf67-box  the App sandbox: the supervisor and its confined workerd processes (network wf67-inner only)
# Both networks are marked internal: nothing here has a route off this computer.
# `./up.sh services` starts only the services (what direct.sh needs). BUN=/bun-newest/bun-linux-x64/bun runs the relay
# under the Bun unpacked into bun-newest/ instead of the image's.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; BUN=${BUN:-bun}
GUARD=${GUARD:-$(cd "$here/../../../.." && pwd)/packages/engine/src/net-guard.ts}
"$here/down.sh"
mkdir -p "$here/certs" "$here/bun-newest"
[ -f "$here/certs/client.key" ] || docker run --rm --name wf67-certs --entrypoint sh -v "$here":/bench:ro -v "$here/certs":/certs "$IMAGE" /bench/make-certs.sh /certs >/dev/null || exit 1
docker network create --internal --subnet 44.67.67.0/24 wf67-out >/dev/null || exit 1
docker network create --internal wf67-inner >/dev/null || exit 1
safe="--cap-drop ALL --security-opt no-new-privileges --read-only"
docker run -d --name wf67-up --network wf67-out --ip 44.67.67.10 $safe --tmpfs /tmp --memory 512m --memory-swap 512m \
  --network-alias chat.relay.example --network-alias cert.relay.example --network-alias hostile.relay.example \
  --network-alias closer.relay.example --network-alias othername.relay.example \
  -v "$here":/bench:ro -v "$here/certs":/certs:ro --entrypoint bun "$IMAGE" /bench/service.ts >/dev/null || exit 1
[ "$1" = services ] && { sleep 2; docker logs wf67-up 2>&1 | tail -2; exit 0; }
# The relay runs in a loop, so that a restart (or a kill by the memory cap) brings a new one up.
docker run -d --name wf67-srv --network wf67-out --network wf67-inner $safe --tmpfs /tmp --memory ${SRV_MEM:-1g} --memory-swap ${SRV_MEM:-1g} \
  -v "$here":/bench:ro -v "$here/certs":/certs:ro -v "$here/bun-newest":/bun-newest:ro -v "$GUARD":/app/packages/engine/src/net-guard.ts:ro \
  -e NODE_EXTRA_CA_CERTS=/certs/ca.pem -e BUN="$BUN" --entrypoint sh "$IMAGE" \
  -c 'while :; do "$BUN" /bench/server.ts; echo "$(date +%s) the relay ended with $?" >> /tmp/relay-ends; sleep 0.2; done' >/dev/null || exit 1
docker run -d --name wf67-box --network wf67-inner $safe --security-opt seccomp=unconfined --tmpfs /tmp:exec,size=64m \
  --memory ${BOX_MEM:-1500m} --memory-swap ${BOX_MEM:-1500m} --cpus 4 \
  -v "$here":/bench:ro -v "$here/deps":/deps:ro --entrypoint bun "$IMAGE" /bench/supervisor.ts >/dev/null || exit 1
n=0; until docker logs wf67-box 2>&1 | grep -q "supervisor ready" || [ $n -ge 120 ]; do sleep 0.25; n=$((n+1)); done
for c in wf67-up wf67-srv wf67-box; do docker logs $c 2>&1 | sed "s/^/$c: /" | tail -6; done
