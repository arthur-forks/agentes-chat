#!/bin/sh
# run.sh   The whole measurement, in the product's image. Only the first step has a network.
#   ONLY=parts,names,apps,cost,gaps,callers,dates,call picks sections; SKIP_INSTALL=1 reuses the packages already in work/.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; NODE_IMAGE=${NODE_IMAGE:-node:24-slim}
WORK=${WORK:-$here/work}; P=${PREFIX:-preset-build}; mkdir -p "$WORK"
clean() { docker rm -f $P-install $P-standin $P-sandbox $P-node >/dev/null 2>&1; }
clean; trap clean EXIT INT TERM
box="--cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=2g,uid=$(id -u),gid=$(id -g) --user $(id -u):$(id -g) -e HOME=/tmp -v $here:/bench:ro -v $WORK:/work"
# 1. the packages: the one step that reaches a registry, with no lifecycle script run
[ -n "$SKIP_INSTALL" ] || docker run --rm --name $P-install $box --memory 2g --entrypoint bun "$IMAGE" /bench/driver.ts install || exit 1
# 2. the stand-in for every outside server, with no network but its own loopback
docker run -d --name $P-standin --network none $box --memory 512m --entrypoint bun "$IMAGE" /bench/standin.ts >/dev/null || exit 1
# 3. the builds and the workerd runs, sharing the stand-in's loopback and nothing else
docker run --rm --name $P-sandbox --network container:$P-standin $box --memory ${MEM:-3g} --memory-swap ${MEM:-3g} --cpus ${CPUS:-4} -e ONLY -e REPS --entrypoint bun "$IMAGE" /bench/driver.ts measure || exit 1
# 4. the same bundles in Node
docker run --rm --name $P-node --network container:$P-standin $box --memory 1g --entrypoint node "$NODE_IMAGE" /bench/node-run.mjs || exit 1
# 5. the answers side by side
docker run --rm --name $P-sandbox --network none $box --memory 512m -e ONLY --entrypoint bun "$IMAGE" /bench/driver.ts report
