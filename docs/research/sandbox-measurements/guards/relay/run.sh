#!/bin/bash
# run.sh <the folder outbound-relay-amended>   Builds the changed copy in relay/work, brings its three containers up,
# measures, and removes them.
here=$(cd "$(dirname "$0")" && pwd); work=$here/work; rm -rf "$work"; mkdir -p "$work/bin" "$work/certs"
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; export IMAGE
src=$(cd "$1" && pwd); docker run --rm --name guards-setup --user "$(id -u):$(id -g)" --network none -v "$src":/from:ro -v "$here":/r --entrypoint bun "$IMAGE" /r/make.ts /from /r/work || exit 1
chmod 777 "$work/certs"; cp "$here/../bin/cage" "$work/bin/cage-x86_64"; cp "$here/measure.ts" "$work/guards-measure.ts";
mkdir -p "$work/deps"; cp -r "$here/../deps/node_modules" "$work/deps/node_modules"
trap '"$work/down.sh"' EXIT INT TERM
SRV_MEM=${SRV_MEM:-5g} BOX_MEM=${BOX_MEM:-4g} GUARD=$here/../../../../../packages/engine/src/net-guard.ts "$work/up.sh" || exit 1
docker exec -e CASES -e ROUNDS -e SCALE guards-srv bun /bench/guards-measure.ts; code=$?
docker exec guards-srv sh -c 'cat /tmp/relay-ends 2>/dev/null'; exit $code
