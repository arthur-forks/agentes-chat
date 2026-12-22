#!/bin/sh
# Throwaway: the PostgreSQL 18 servers and the poolers of these probes, in the image and with the settings the product's
# compose file uses. One data volume per server, so a server can be started again with another lock room on the same data.
#   ./up.sh start  <super|managed> [max_locks_per_transaction]   a new, empty server (64 is PostgreSQL's default)
#   ./up.sh again  <super|managed> <max_locks_per_transaction>   the same data, the setting changed
#   ./up.sh pooler <bouncer|pgdog>                               the pooler's container
#   ./up.sh down                                                 everything made here is removed
# CONTAINER_PREFIX names what is made (default appdb2-). PG_LIMITS holds docker run flags (memory, cpus) for a small
# machine; empty, the servers have no limits, as in the compose file. PG_MORE holds more postgres settings.
set -eu
IMG=pgvector/pgvector@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11
PGDOG=ghcr.io/pgdogdev/pgdog@sha256:09ca303e578b8cf281f6d45fc3acadd37f501ea6bd7112d7a292fa6b6d64a995
PW=made-up-password
P=${CONTAINER_PREFIX:-appdb2-}
net() { docker network inspect "${P}net" >/dev/null 2>&1 || docker network create "${P}net" >/dev/null; }
ready() { # over TCP and twice: on first start the image's init server comes and goes
  n=0
  while [ $n -lt 2 ]; do
    if docker exec "$1" pg_isready -h 127.0.0.1 -q 2>/dev/null; then n=$((n + 1)); else n=0; fi
    [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ] || { docker logs --tail 20 "$1"; exit 1; }
    sleep 0.7
  done
}
run() { # kind, locks
  case "$1" in super) port=55472 env="-e POSTGRES_USER=agentes -e POSTGRES_DB=agentes" ;; managed) port=55473 env="" ;; *) exit 2 ;; esac
  # the compose file's command, archiving off as it is by default
  # shellcheck disable=SC2086
  docker run -d --name "${P}pg-$1" --network "${P}net" --shm-size 1g ${PG_LIMITS:-} $env -e POSTGRES_PASSWORD=$PW \
    -v "${P}data-$1:/var/lib/postgresql" -p "127.0.0.1:$port:5432" "$IMG" \
    postgres -c archive_mode=off -c archive_library=basic_archive -c basic_archive.archive_directory=/tmp -c archive_timeout=60 \
    -c "max_locks_per_transaction=$2" ${PG_MORE:-} >/dev/null
  ready "${P}pg-$1"
}
case "$1" in
  start)
    net
    docker image inspect "$IMG" >/dev/null 2>&1 || docker pull -q "$IMG" >/dev/null
    docker rm -f -v "${P}pg-$2" >/dev/null 2>&1 || true
    docker volume rm "${P}data-$2" >/dev/null 2>&1 || true
    # PG_TMPFS=6g keeps the data in memory: only the product's suite asks for it, which makes thousands of databases
    [ -z "${PG_TMPFS:-}" ] || docker volume create --opt type=tmpfs --opt device=tmpfs --opt "o=size=$PG_TMPFS" "${P}data-$2" >/dev/null
    run "$2" "${3:-64}"
    [ "$2" = super ] || docker exec "${P}pg-$2" psql -U postgres -qc "create role agentes_srv login createrole password '$PW'" -c "create database agentes owner agentes_srv" ;;
  again)
    docker stop -t 60 "${P}pg-$2" >/dev/null
    docker rm "${P}pg-$2" >/dev/null
    run "$2" "$3" ;;
  pooler)
    net
    docker rm -f -v "${P}$2" >/dev/null 2>&1 || true
    case "$2" in
      bouncer) # PgBouncer from PostgreSQL's own package source, in a container of the same image
        docker run -d --init --name "${P}bouncer" --network "${P}net" -p 127.0.0.1:55474:6432 --entrypoint sleep "$IMG" infinity >/dev/null
        docker exec "${P}bouncer" sh -c 'apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends pgbouncer >/dev/null 2>&1; pgbouncer --version | head -1' ;;
      pgdog)
        docker run -d --init --name "${P}pgdog" --network "${P}net" -p 127.0.0.1:55475:6432 --entrypoint sleep "$PGDOG" infinity >/dev/null
        docker exec "${P}pgdog" pgdog --version ;;
    esac ;;
  down)
    docker ps -aq --filter "name=^${P}" | xargs -r docker rm -f -v >/dev/null 2>&1 || true
    docker volume ls -q | grep "^${P}" | xargs -r docker volume rm >/dev/null 2>&1 || true
    docker network rm "${P}net" >/dev/null 2>&1 || true ;;
esac
