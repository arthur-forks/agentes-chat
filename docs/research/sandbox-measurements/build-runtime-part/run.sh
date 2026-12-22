#!/bin/sh
# run.sh   The whole measurement. Only the installs have a network. SKIP_INSTALL=1 reuses the packages in work/.
#   ONLY=<regular expression on a result's name> runs a part; PHASES="measure node report load" picks phases.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; NODE_IMAGE=${NODE_IMAGE:-node:24-slim}
W=$here/work; P=rtpart; me=$(id -u):$(id -g); mkdir -p "$W/out" "$W/results"
clean() { docker rm -f $P-standin $P-box $P-node $P-install >/dev/null 2>&1; }
clean; trap clean EXIT INT TERM
box="--cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=700m,uid=$(id -u),gid=$(id -g) --user $me -e HOME=/tmp"
if [ -z "$SKIP_INSTALL" ]; then for d in deps/workerd deps/workerd-newest deps/preset apps/libs apps/huge; do
  mkdir -p "$W/$d"; from=$here/$d; [ $d = apps/huge ] && from=$here/../build-preset/apps/huge; cp "$from/package.json" "$from/bun.lock" "$W/$d/"
  docker run --rm --name $P-install $box --memory 800m --cpus 1 -v "$W/$d:/p" -w /p --entrypoint bun "$IMAGE" install --ignore-scripts --frozen-lockfile --no-progress || exit 1
done; fi
box="$box -v $here/..:/m:ro -v $W:/work"
docker run -d --name $P-standin --network none $box --memory 512m --cpus 1 --entrypoint bun "$IMAGE" /m/build-runtime-part/standin.ts >/dev/null || exit 1
for phase in ${PHASES:-measure node report load}; do case $phase in
  node) docker run --rm --name $P-node --network container:$P-standin $box --memory 1g --cpus 1 --entrypoint node "$NODE_IMAGE" /m/build-preset/node-run.mjs || exit 1 ;;
  *) docker run --rm --name $P-box --network container:$P-standin $box --memory ${MEM:-2500m} --memory-swap ${MEM:-2500m} --cpus 3 -e ONLY -e REPS --entrypoint bun "$IMAGE" /m/build-runtime-part/driver.ts $phase || exit 1 ;;
esac; done
