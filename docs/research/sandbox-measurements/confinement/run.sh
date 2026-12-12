#!/bin/sh
# run.sh <script.ts> [docker flags...]   Runs one measurement in the product's image with the App sandbox's settings.
here=$(cd "$(dirname "$0")" && pwd); script=$1; shift
exec docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=2g --memory ${MEM:-3g} --memory-swap ${MEM:-3g} --cpus ${CPUS:-4} \
  -v "$here":/bench:ro -v "$here/deps":/deps:ro \
  -e PROFILE -e PROFILES -e VICTIM -e N -e HOLD -e DETAIL -e CAGE_REPORT -e GATE_PROFILE -e UID_PROFILE "$@" \
  --entrypoint bun ${IMAGE:-ghcr.io/agentes-chat/agentes:latest} /bench/$script
