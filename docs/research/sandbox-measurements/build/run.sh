#!/bin/sh
# run.sh [ONLY=net,small,...]   One build measurement, in the product's image.
# Two containers stand for the two sides: "appbuild-mirror" is the server's side, the only thing that reaches the npm
# registry; "appbuild-sandbox" is the App sandbox, on a network that reaches the mirror and nothing else.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; DEPS=${DEPS:-$here/deps}
clean() { docker rm -f appbuild-mirror appbuild-sandbox >/dev/null 2>&1; docker network rm appbuild-int >/dev/null 2>&1; }
clean; trap clean EXIT INT TERM
docker network create --internal --subnet 172.31.250.0/24 appbuild-int >/dev/null || exit 1
docker run -d --name appbuild-mirror --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=64m --memory 1g \
  -v "$here":/bench:ro -e REGISTRY --entrypoint bun "$IMAGE" /bench/mirror.ts >/dev/null || exit 1
docker network connect --ip 172.31.250.2 appbuild-int appbuild-mirror || exit 1
n=0; until docker logs appbuild-mirror 2>&1 | grep -q "mirror of" || [ $n -ge 40 ]; do sleep 0.25; n=$((n+1)); done
docker run --rm --name appbuild-sandbox --network appbuild-int --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec,size=3g,uid=1000,gid=1000 --memory ${MEM:-3g} --memory-swap ${MEM:-3g} --cpus ${CPUS:-4} \
  -v "$here":/bench:ro -v "$DEPS":/deps:ro -e ONLY -e CAGE_REPORT -e SHOW_LOCK -e SHOW_FAIL -e NO_REQUIRE_BRIDGE --entrypoint bun "$IMAGE" /bench/driver.ts
