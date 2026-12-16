#!/bin/sh
# run.sh <label> <script.ts> [args...]   Runs one measurement under runc in the product's image with the App
# sandbox's settings, held to 4 CPUs twice over: a quota of 4 and the four idlest cores (CORES=none drops the pinning
# and leaves the quota alone). The output goes to out/<label>.txt, headed by the machine's load before the run.
here=$(cd "$(dirname "$0")" && pwd); label=$1; script=$2; shift 2
mkdir -p "$here/out"; o="$here/out/$label.txt"
cores=${CORES:-$("$here/cores.sh" 3 2>"$o.head")}; [ -f "$o.head" ] || : > "$o.head"
pin="--cpuset-cpus $cores"; [ "$cores" = none ] && pin=""
{ cat "$o.head"; echo "# docker run --cpus 4 $pin --memory ${MEM:-5g} $DOCKER_FLAGS: $script $*"; } > "$o"; rm -f "$o.head"
timeout "${LIMIT:-1500}" docker run --rm --name "${PREFIX:-cpu-rules}-$label" --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=512m --memory "${MEM:-5g}" --memory-swap "${MEM:-5g}" --cpus 4 $pin $DOCKER_FLAGS \
  -v "$here":/bench:ro -v "$here/deps":/deps:ro -e QUICK \
  --entrypoint bun "${IMAGE:-ghcr.io/agentes-chat/agentes:latest}" "/bench/$script" "$@" >> "$o" 2>&1
code=$?; echo "[exit $code]" >> "$o"
docker rm -f "${PREFIX:-cpu-rules}-$label" >/dev/null 2>&1
echo "# after: uptime:$(uptime)" >> "$o"
exit $code
