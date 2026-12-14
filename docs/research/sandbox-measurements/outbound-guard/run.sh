#!/bin/sh
# run.sh   One measurement, in the product's image. Two containers on a network that leads nowhere:
# "outguard-up" holds the made-up outside services at an address the guard counts as public; "outguard-srv" is the
# server's side, running the repository's own net-guard.ts. CERTS is the folder make-certs.sh filled.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}
CERTS=${CERTS:?the folder of made-up certificates}; GUARD=${GUARD:?the path of packages/engine/src/net-guard.ts}
clean() { docker rm -f outguard-up outguard-srv >/dev/null 2>&1; docker network rm outguard-int >/dev/null 2>&1; }
clean; trap clean EXIT INT TERM
docker network create --internal --subnet 44.55.66.0/24 outguard-int >/dev/null || exit 1
docker run -d --name outguard-up --network outguard-int --ip 44.55.66.10 --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp \
  --network-alias mtls.measure.example --network-alias chat.measure.example --network-alias elsewhere.measure.example \
  -v "$here":/bench:ro -v "$CERTS":/certs:ro --entrypoint sh "$IMAGE" /bench/upstream.sh >/dev/null || exit 1
n=0; until docker logs outguard-up 2>&1 | grep -q "upstream ready" || [ $n -ge 40 ]; do sleep 0.25; n=$((n+1)); done
docker run --rm --name outguard-srv --network outguard-int --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp \
  -v "$here":/bench:ro -v "$CERTS":/certs:ro -v "$GUARD":/app/packages/engine/src/net-guard.ts:ro \
  -e NODE_EXTRA_CA_CERTS=/certs/ca.pem -e ONLY -e SHOW_PAGE -e SKIP_LONG -e ACTIVE1 -e IDLE -e ACTIVE2 --entrypoint bun "$IMAGE" /bench/measure.ts
[ -n "$SHOW_UP" ] && { echo "--- upstream log"; docker logs outguard-up 2>&1 | tail -${SHOW_UP}; }
exit 0
