#!/bin/sh
# Throwaway: the two throwaway PostgreSQL 18 servers, in the image the product's compose file pins.
#   <prefix>pg-super    as the compose file makes it: POSTGRES_USER is the server's user, a superuser that owns the database
#   <prefix>pg-managed  a database someone else runs: the image's superuser is used once, to make a user that can only
#                       create roles and the database it owns
#   <prefix>bouncer     a pooler, for r04-pooler.ts
# Usage: ./up.sh [super|managed|bouncer]...   ./up.sh down   (CONTAINER_PREFIX sets the prefix)
set -u
IMG=pgvector/pgvector@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11
PW=made-up-password
P=${CONTAINER_PREFIX:-appdb-remedy-} # every container and network made here is named with this in front
down() { docker rm -f -v ${P}pg-super ${P}pg-managed ${P}pg-restore ${P}bouncer >/dev/null 2>&1; docker network rm ${P}net >/dev/null 2>&1; docker volume ls -q | grep "^${P}" | xargs -r docker volume rm >/dev/null 2>&1; true; }
wait_ready() { until docker exec "$1" pg_isready -h 127.0.0.1 -q 2>/dev/null; do sleep 0.5; done; sleep 1; until docker exec "$1" pg_isready -h 127.0.0.1 -q 2>/dev/null; do sleep 0.5; done; }
[ "${1:-}" = down ] && { down; exit 0; }
docker network inspect ${P}net >/dev/null 2>&1 || docker network create ${P}net >/dev/null
for kind in "${@:-super managed}"; do
  case "$kind" in
    super)
      docker rm -f -v ${P}pg-super >/dev/null 2>&1
      docker run -d --name ${P}pg-super --network ${P}net --memory 2g --memory-swap 3g --cpus 4 --shm-size 1g \
        -e POSTGRES_USER=agentes -e POSTGRES_PASSWORD=$PW -e POSTGRES_DB=agentes -p 127.0.0.1:55462:5432 "$IMG" >/dev/null
      wait_ready ${P}pg-super ;;
    bouncer)
      # A pooler for r04-pooler.ts: PgBouncer from PostgreSQL's own package source, installed in a container of the same image.
      docker rm -f -v ${P}bouncer >/dev/null 2>&1
      docker run -d --init --name ${P}bouncer --network ${P}net --memory 512m --cpus 2 -p 127.0.0.1:55464:6432 --entrypoint sleep "$IMG" infinity >/dev/null
      docker exec ${P}bouncer sh -c 'apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends pgbouncer >/dev/null 2>&1; pgbouncer --version | head -1' ;;
    managed)
      docker rm -f -v ${P}pg-managed >/dev/null 2>&1
      docker run -d --name ${P}pg-managed --network ${P}net --memory 2g --memory-swap 3g --cpus 4 --shm-size 1g \
        -e POSTGRES_PASSWORD=$PW -p 127.0.0.1:55463:5432 "$IMG" >/dev/null
      wait_ready ${P}pg-managed
      docker exec ${P}pg-managed psql -U postgres -qc "create role agentes_srv login createrole password '$PW'" -c "create database agentes owner agentes_srv" ;;
  esac
done
