#!/bin/sh
# run.sh <memory MB> <script.ts> [name=value ...]   One script in the product's image, in a container set up as the App
# sandbox's is to be: a plain user, no capability, no new privileges, a read-only root, no network, no swap (../guards/run.sh).
here=$(cd "$(dirname "$0")" && pwd); mem=$1; script=$2; shift 2
exec docker run --rm --name "${NAME:-together-run}" --network "${NETWORK:-none}" --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=2g,uid=1000 --memory "${mem}m" --memory-swap "${mem}m" --cpus "${CPUS:-4}" --user 1000 -e LIMIT_MB="$mem" $MORE \
  -v "$here":/t:ro -v "$here/../guards":/g:ro --entrypoint bun "${IMAGE:-ghcr.io/agentes-chat/agentes:latest}" "/t/$script" "$@"
