#!/bin/sh
# Throwaway: every probe from nothing, on PostgreSQL 18 in throwaway containers and on PGlite, then the containers removed.
# Needs Docker and Bun, and `bun install` run once in this folder. Outputs go to out/.
set -u
cd "$(dirname "$0")"
IMG=pgvector/pgvector@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11 # the image the product's compose file pins
cleanup() { docker rm -f -v appdb-pg appdb-pg2 appdb-pg3 >/dev/null 2>&1; }
trap cleanup EXIT INT TERM
cleanup
up() { # name port memory swap cpus
  docker run -d --rm --name "$1" --memory "$3" --memory-swap "$4" --cpus "$5" --shm-size 256m -e POSTGRES_PASSWORD=probe -p "127.0.0.1:$2:5432" "$IMG" >/dev/null
  until docker exec "$1" pg_isready -h 127.0.0.1 -q 2>/dev/null; do sleep 0.5; done
}
up appdb-pg 55440 3g 6g 4   # every probe
up appdb-pg2 55441 2g 4g 2  # the empty server a dump is restored into
up appdb-pg3 55442 2g 2g 4  # no swap: the one statement that is pushed past the memory
mkdir -p out
for e in pg pglite; do
  for p in 01-provision 02-allow 03-escapes 06-receipt 05-dump; do
    echo "== $p $e"
    timeout 1200 bun "$p.ts" "$e" > "out/$p-$e.txt" 2>&1 || echo "   exit $?"
  done
done
echo "== 04-take pg"
timeout 1500 bun 04-take.ts > out/04-take-pg.txt 2>&1 || echo "   exit $?"
echo "== 04-take oom"
PG_PORT=55442 PG_CONTAINER=appdb-pg3 PG_MEMORY="2 GB, no swap" timeout 300 bun 04-take.ts oom > out/04-take-pg-oom.txt 2>&1 || echo "   exit $?"
docker logs appdb-pg3 2>&1 | grep -E "terminated by signal|all server processes|ready to accept" | tail -4 >> out/04-take-pg-oom.txt
