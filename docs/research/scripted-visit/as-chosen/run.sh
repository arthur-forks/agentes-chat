#!/bin/sh
# Throwaway: the Visit trial "as chosen" from nothing. Not product code.
#   REPO=<a checkout with its dependencies installed and this folder in it> ./run.sh [probe ...]
# Needs Docker and Bun on this machine. It makes the runner bundle and the installer's text from the checkout, builds
# a throwaway image with them (a Debian 13 computer set up by `install.sh --system`), makes an internal network (no
# way out), a volume of made-up certificates and the stand-in sites, then runs each probe on a computer started
# afresh, writes what it printed to out/, and removes every container, the network, the volume and the image
# (KEEP=1 keeps them for another run). Everything it makes is named <PREFIX>-* (PREFIX, by default visit-trial). OUTSIDE=1 also runs the one probe that
# needs a way out (10-disk-outside); without it that probe is skipped.
set -u
REPO=${REPO:?a checkout}
HERE=$(cd "$(dirname "$0")" && pwd)
IN=/repo/${HERE#"$REPO"/}
OUT=${OUT:-$HERE/out}
P=${PREFIX:-visit-trial}
IMG=$P-visit:throwaway
PROBES=${*:-"01-user 02-store 03-rule 04-own-browser 05-stall 06-download 07-http 08-list 09-verbs 10-disk 10-disk-outside 11-two"}
down() { docker rm -f $P-computer >/dev/null 2>&1; }
cleanup() {
  [ "${KEEP:-0}" = 1 ] && { down; return; }
  docker rm -f $P-computer $P-site $P-certs-make >/dev/null 2>&1
  docker network rm $P-net $P-out >/dev/null 2>&1
  docker volume rm $P-certs >/dev/null 2>&1
  docker rmi $IMG >/dev/null 2>&1
}
trap cleanup EXIT INT TERM
if ! docker image inspect $IMG >/dev/null 2>&1; then
  CTX=$(mktemp -d)
  (cd "$REPO" && bun build apps/server/runner/main.ts --target=node --banner '#!/usr/bin/env node' --outfile "$CTX/agentes-runner.mjs" >/dev/null) || exit 1
  (cd "$REPO/apps/server" && bun -e 'import { installScript } from "./runner/install-script"; console.log(installScript("http://127.0.0.1:8099"))' > "$CTX/install.sh") || exit 1
  PIN=$(cd "$REPO/apps/server" && bun -e 'import { CHROME_FOR_TESTING_SHA256 as s, CHROME_FOR_TESTING_VERSION as v } from "@agenteschat/adapters/machine-protocol"; console.log(v, s.linux64)')
  cp "$HERE/Dockerfile" "$CTX/"
  docker build -q -t $IMG --build-arg CFT_VERSION="${PIN% *}" --build-arg CFT_SHA256="${PIN#* }" "$CTX" >/dev/null || exit 1
  rm -rf "$CTX"
fi
docker network inspect $P-net >/dev/null 2>&1 || docker network create --internal --subnet 172.31.63.0/24 $P-net >/dev/null
docker volume inspect $P-certs >/dev/null 2>&1 || docker volume create $P-certs >/dev/null
if ! docker container inspect $P-site >/dev/null 2>&1; then
  docker run --rm --name $P-certs-make --network none -v $P-certs:/certs -v "$REPO:/repo:ro" --entrypoint sh $IMG "$IN/certs.sh" /certs || exit 1
  docker run -d --name $P-site --network $P-net --ip 172.31.63.10 --memory 600m -v $P-certs:/certs:ro -v "$REPO:/repo:ro" \
    --entrypoint /usr/local/bin/bun $IMG "$IN/site.ts" /certs >/dev/null || exit 1
fi
mkdir -p "$OUT"
for p in $PROBES; do
  echo "== $p"
  down
  REPO=$REPO PREFIX=$P "$HERE/up.sh" || exit 1
  # One probe lets Chrome reach the internet by itself, to see what it downloads on its own; it opens no page.
  # Only with OUTSIDE=1: a network with a way out, which becomes the computer's default route.
  if [ "$p" = 10-disk-outside ]; then
    [ "${OUTSIDE:-0}" = 1 ] || { echo "   skipped: it needs OUTSIDE=1 (Chrome's own background download, from its maker)"; down; continue; }
    docker network inspect $P-out >/dev/null 2>&1 || docker network create $P-out >/dev/null
    docker exec $P-computer ip route del default
    docker network connect $P-out $P-computer || exit 1
    docker exec $P-computer sh -c "ip route show default | grep -q ." || exit 1
  fi
  docker exec $P-computer sh -c "cd $IN && timeout ${LIMIT:-1500} /opt/agentes-runner/bin/bun $p.ts 2>&1 | grep -v responseMode" > "$OUT/$p.txt" || echo "   exit $?"
  tail -n 2 "$OUT/$p.txt"
done
down
