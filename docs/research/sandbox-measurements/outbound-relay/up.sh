#!/bin/sh
# up.sh   Starts the three sides, each a container of the product's image:
#   wf57-up   the made-up outside services, at an address the outbound guard counts as public (network wf57-out)
#   wf57-srv  the server's side: the relay, with the repository's own net-guard.ts (networks wf57-out and wf57-inner)
#   wf57-box  the App sandbox: the supervisor and its confined workerd processes (network wf57-inner only)
# Both networks are marked internal: nothing here has a route off this computer.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}
GUARD=${GUARD:-$(cd "$here/../../../.." && pwd)/packages/engine/src/net-guard.ts}
"$here/down.sh"
mkdir -p "$here/certs"
[ -f "$here/certs/client.key" ] || docker run --rm --name wf57-certs --entrypoint sh -v "$here":/bench:ro -v "$here/certs":/certs "$IMAGE" /bench/make-certs.sh /certs >/dev/null || exit 1
docker network create --internal --subnet 44.57.57.0/24 wf57-out >/dev/null || exit 1
docker network create --internal wf57-inner >/dev/null || exit 1
safe="--cap-drop ALL --security-opt no-new-privileges --read-only"
docker run -d --name wf57-up --network wf57-out --ip 44.57.57.10 $safe --tmpfs /tmp --memory 1g --memory-swap 1g \
  --network-alias chat.relay.example --network-alias cert.relay.example --network-alias elsewhere.relay.example \
  --network-alias reconnect.relay.example --network-alias unapproved.relay.example \
  -v "$here":/bench:ro -v "$here/certs":/certs:ro --entrypoint bun "$IMAGE" /bench/service.ts >/dev/null || exit 1
docker run -d --name wf57-srv --network wf57-out --network wf57-inner $safe --tmpfs /tmp --memory 1g --memory-swap 1g \
  -v "$here":/bench:ro -v "$here/certs":/certs:ro -v "$GUARD":/app/packages/engine/src/net-guard.ts:ro \
  -e NODE_EXTRA_CA_CERTS=/certs/ca.pem --entrypoint bun "$IMAGE" /bench/server.ts >/dev/null || exit 1
docker run -d --name wf57-box --network wf57-inner $safe --security-opt seccomp=unconfined --tmpfs /tmp:exec,size=64m \
  --memory ${BOX_MEM:-1500m} --memory-swap ${BOX_MEM:-1500m} --cpus 4 \
  -v "$here":/bench:ro -v "$here/deps":/deps:ro --entrypoint bun "$IMAGE" /bench/supervisor.ts >/dev/null || exit 1
n=0; until docker logs wf57-box 2>&1 | grep -q "supervisor ready" || [ $n -ge 80 ]; do sleep 0.25; n=$((n+1)); done
for c in wf57-up wf57-srv wf57-box; do docker logs $c 2>&1 | sed "s/^/$c: /" | tail -5; done
