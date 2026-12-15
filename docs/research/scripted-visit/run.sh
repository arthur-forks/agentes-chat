#!/bin/sh
# Throwaway: the whole scripted-Visit trial from nothing. Not product code.
#   REPO=<a checkout with this folder at apps/server/trial and its dependencies installed> OUT=<folder> ./run.sh
# It builds a throwaway image (Debian 13, Google Chrome, the NSS tools, Bun), starts two containers (one with Google
# Chrome, one where it is hidden so the runner downloads its pinned Chrome for Testing), runs every probe as a plain
# user and as an agent's own OS user, and removes the containers (and the image, unless KEEP_IMAGE=1).
set -u
REPO=${REPO:?a checkout}; OUT=${OUT:?where the outputs go}
IMG=visit-trial:throwaway
cleanup() { docker rm -f visit-trial visit-trial-cft >/dev/null 2>&1; [ "${KEEP_IMAGE:-0}" = 1 ] || docker rmi $IMG >/dev/null 2>&1; }
trap cleanup EXIT INT TERM
docker rm -f visit-trial visit-trial-cft >/dev/null 2>&1
docker image inspect $IMG >/dev/null 2>&1 || docker build -q -t $IMG "$REPO/apps/server/trial" >/dev/null
mkdir -p "$OUT"
up() { # name, extra docker flags
  name=$1; shift
  # seccomp off: Chrome's own sandbox needs user namespaces, which Docker's default profile refuses a plain user.
  docker run -d --name "$name" --security-opt seccomp=unconfined --shm-size 1g --add-host site.test:127.0.0.1 --add-host other.test:127.0.0.1 "$@" -v "$REPO:/repo:ro" $IMG sleep infinity >/dev/null
  docker exec "$name" /repo/apps/server/trial/certs.sh /tmp/certs
  docker exec -d "$name" sh -c 'cd /repo/apps/server/trial && exec bun site.ts /tmp/certs > /tmp/site.log 2>&1'
  until docker exec "$name" curl -s -o /dev/null http://site.test:8080/form; do sleep 0.5; done
}
up visit-trial
up visit-trial-cft --tmpfs /opt/google/chrome
probe() { # user, mode, probe
  echo "== $3 as $1 ($2)"
  docker exec visit-trial sh -c "umask 022; cd /repo/apps/server/trial && setpriv --reuid=$1 --regid=$1 --init-groups env HOME=/home/$1 USER=$1 MODE=$2 timeout 900 bun $3.ts 2>&1 | grep -v responseMode" > "$OUT/$3-$2.txt" || echo "   exit $?"
}
for p in 01-reads 02-delay 02-pacing 03-download; do
  probe visitor single $p
  probe ag-aaaa1111 system $p
done
echo "== 04-cert"
docker exec visit-trial /repo/apps/server/trial/04-cert.sh > "$OUT/04-cert.txt" 2>&1 || echo "   exit $?"
echo "== 05-routes, Google Chrome"
docker exec visit-trial /repo/apps/server/trial/05-routes.sh > "$OUT/05-routes-chrome.txt" 2>&1 || echo "   exit $?"
echo "== 05-routes, Chrome for Testing"
docker exec visit-trial-cft /repo/apps/server/trial/05-routes.sh > "$OUT/05-routes-chrome-for-testing.txt" 2>&1 || echo "   exit $?"
