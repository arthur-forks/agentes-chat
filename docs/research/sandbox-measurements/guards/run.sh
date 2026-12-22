#!/bin/sh
# run.sh <memory> <script.ts> [name=value ...]   One script in the product's image, in a container set up as the App
# sandbox's is to be: a plain user, no capability, no new privileges, a read-only root, no network, no swap. LIMIT_MB
# tells the script its limit. RUNTIME=runsc runs it in gVisor; MORE holds more docker flags.
here=$(cd "$(dirname "$0")" && pwd); mem=$1; script=$2; shift 2
exec docker run --rm --name "${NAME:-guards-run}" ${RUNTIME:+--runtime=$RUNTIME} --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=2g --memory "${mem}m" --memory-swap "${mem}m" --cpus "${CPUS:-4}" --user 1000 -e LIMIT_MB="$mem" $MORE \
  -v "$here":/g:ro -v "$here/../cpu-rules-2":/cpu2:ro --entrypoint bun "${IMAGE:-ghcr.io/agentes-chat/agentes:latest}" "/g/$script" "$@"
