#!/bin/sh
# run.sh <script.ts> [docker flags...]   One script in the product's image, in a container set up as the App sandbox's
# is to be: a plain user, no capability, no new privileges, a read-only root, no network, Docker's own seccomp profile.
here=$(cd "$(dirname "$0")" && pwd); script=$1; shift
exec docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=2g --memory "${MEM:-8g}" --memory-swap "${MEM:-8g}" --cpus 4 \
  -v "$here":/arm64:ro -v "$here/../confinement":/bench:ro -v "$here/../confinement/deps":/deps:ro -e REPS -e STEP -e TRIES -e FLOOR_ONLY "$@" \
  --entrypoint bun "${IMAGE:-ghcr.io/agentes-chat/agentes:latest}" "/arm64/$script"
