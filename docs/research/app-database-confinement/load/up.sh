#!/bin/sh
# Throwaway: one PostgreSQL 18, in the image and with the settings the product's compose file uses, and the lock room the
# decisions chose (256). The server's user is a superuser, as on the Docker install.
#   ./up.sh start    a new, empty server on port $PG_PORT      ./up.sh down    everything made here is removed
# CONTAINER_PREFIX names what is made (default appload-). PG_LIMITS holds docker run flags (memory, cpus) for a small
# machine; empty, the server has no limits, as in the compose file.
set -eu
IMG=pgvector/pgvector@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11
P=${CONTAINER_PREFIX:-appload-}
case "$1" in
  start)
    docker image inspect "$IMG" >/dev/null 2>&1 || docker pull -q "$IMG" >/dev/null
    docker rm -f -v "${P}pg-super" >/dev/null 2>&1 || true
    docker volume rm "${P}data" >/dev/null 2>&1 || true
    # shellcheck disable=SC2086
    docker run -d --name "${P}pg-super" --shm-size 1g ${PG_LIMITS:-} -e POSTGRES_USER=agentes -e POSTGRES_DB=agentes \
      -e POSTGRES_PASSWORD=made-up-password -v "${P}data:/var/lib/postgresql" -p "127.0.0.1:${PG_PORT:?}:5432" "$IMG" \
      postgres -c archive_mode=off -c archive_library=basic_archive -c basic_archive.archive_directory=/tmp \
      -c archive_timeout=60 -c max_locks_per_transaction=256 >/dev/null
    n=0 # over TCP and twice: on first start the image's init server comes and goes
    while [ $n -lt 2 ]; do
      if docker exec "${P}pg-super" pg_isready -h 127.0.0.1 -q 2>/dev/null; then n=$((n + 1)); else n=0; fi
      [ "$(docker inspect -f '{{.State.Running}}' "${P}pg-super")" = true ] || { docker logs --tail 20 "${P}pg-super"; exit 1; }
      sleep 0.7
    done ;;
  down)
    docker ps -aq --filter "name=^${P}" | xargs -r docker rm -f -v >/dev/null 2>&1 || true
    docker volume ls -q | grep "^${P}" | xargs -r docker volume rm >/dev/null 2>&1 || true ;;
esac
