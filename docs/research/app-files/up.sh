#!/bin/sh
# up.sh   Builds the launcher, fetches workerd, makes the stand-in's certificate and starts the containers, all named
# appfiles-*, on a network with no way out. down.sh removes them. Every image is named by its digest.
#   server    the product's image, with box/server.ts        sandbox  the same image, with box/sup.ts, set up as the App
#   bucket    MinIO                                            sandbox's container is to be (ADR 0402)
#   service   Python, the outside service                    pg       PostgreSQL 18, the compose file's
set -e
here=$(cd "$(dirname "$0")" && pwd); cd "$here"; . ./images.sh; P=${PRE:-appfiles}; ONLY=${ONLY:-server sandbox bucket service pg}
mkdir -p bin certs work out
[ -x bin/cage ] || docker run -q --rm --name $P-cc -v "$here/c":/c:ro -v "$here/bin":/o "$DEBIAN" sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends gcc libc6-dev >/dev/null 2>&1; gcc -static -O2 -s -o /o/cage /c/launcher.c'
[ -d deps/node_modules/@cloudflare ] || docker run -q --rm --name $P-deps -v "$here/deps":/w -w /w --user "$(id -u):$(id -g)" -e HOME=/tmp --entrypoint bun "$IMAGE" install --ignore-scripts >/dev/null
[ -f certs/service.crt ] || ./certs.sh
docker network create --internal $P-net >/dev/null
safe="--network $P-net --cap-drop ALL --security-opt no-new-privileges"
for n in $ONLY; do case $n in
  bucket) docker volume create $P-bucket >/dev/null; docker run -q -d --name $P-bucket --network $P-net --network-alias bucket --memory ${MEM_BUCKET:-2g} -v $P-bucket:/data -v "$here":/bench:ro -e MINIO_ROOT_USER=appfiles -e MINIO_ROOT_PASSWORD=appfiles-local-only --entrypoint sh "$MINIO" /bench/box/loop.sh bucket minio server /data >/dev/null ;;
  service) docker run -q -d --name $P-service $safe --cap-add NET_BIND_SERVICE --network-alias service.test --memory 512m -v "$here":/bench:ro -v "$here/certs":/certs:ro "$PYTHON" python3 -u /bench/box/service.py >/dev/null ;;
  pg) docker run -q -d --name $P-pg --network $P-net --network-alias pg --memory 2g -e POSTGRES_PASSWORD=local-only "$POSTGRES" >/dev/null ;;
  server) if [ -n "$FILES_XFS" ]; then ./xfs.sh $P-files; else docker volume create $P-files >/dev/null; fi; docker run -q --rm --name $P-own --user 0 --entrypoint chown -v $P-files:/data "$IMAGE" 1000:1000 /data
    docker run -q -d --name $P-server $safe --network-alias server --memory ${MEM_SERVER:-3g} --read-only --tmpfs /tmp:size=64m -v $P-files:/data -v "$here":/bench:ro -v "$here/certs/ca.crt":/ca.crt:ro -e NODE_EXTRA_CA_CERTS=/ca.crt --entrypoint sh "$IMAGE" /bench/box/loop.sh server bun /bench/box/server.ts >/dev/null ;;
  sandbox) docker run -q -d --name $P-sandbox $safe --network-alias sandbox --memory ${MEM_SANDBOX:-3g} --read-only --tmpfs /tmp:exec,size=128m -v "$here":/bench:ro -v "$here/deps":/deps:ro --entrypoint sh "$IMAGE" /bench/box/loop.sh sup bun /bench/box/sup.ts >/dev/null ;;
esac; done
