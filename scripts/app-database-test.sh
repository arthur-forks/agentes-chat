#!/usr/bin/env bash
# Apps' databases on a real PostgreSQL (ADR 0404): hostile statements with no list in front of them, limits of time and
# size, the standing check with changes planted, the pool beside busy apps, a pooler that keeps no session, a backup
# restored as the self-hosting guide says, without the server's secret and with changes planted in it too, and Durable
# executions (ADR 0405) under servers that end, several of them, a hold and a suspension (ADR 0414), and a burst, App
# webhooks (ADR 0406) called at once, schedules (ADR 0406) taken by two servers, Listeners (ADR 0407) under servers that end,
# are lost or stand still, what an app is told of its accounts (ADR 0408) by two servers and a file that fills them,
# what changed in an app's places (ADR 0409), an app's posts and the answers under them on two servers, its files
# deleted, restored and written at once (ADR 0415), a large app deleted beside another (ADR 0414), and work for an
# agent given twice, begun by two servers and paid from one share (ADR 0409), and tests of a Version, on data of their
# own, that two servers begin and end (ADR 0412).
# Starts docker-compose.yml's PostgreSQL, a PgBouncer and the restores' servers in containers that go once they stop, on
# ports Docker picks. After `bun install`.
# What follows goes to `bun test` (`-t "a pooler"`).
set -euo pipefail
cd "$(dirname "$0")/.."

prefix=${APP_DATABASE_TEST_PREFIX:-agentes-app-database-$$}
image=$(sed -n 's/^ *image: \(pgvector\/pgvector:[^ ]*\).*/\1/p' docker-compose.yml | head -1)
password=stand-in-password

finish() {
  status=$?
  if [ $status -ne 0 ]; then docker logs --tail 40 "$prefix-pg" 2>&1 || true; fi
  docker stop --time 2 "$prefix-pg" "$prefix-pooler" "$prefix-servers" > /dev/null 2>&1 || true
}
trap finish EXIT

port_of() { docker port "$1" "$2" | sed -n 's/^127.0.0.1://p' | head -1; }

# The lock room is docker-compose.yml's. Its data is in memory, so its log is kept short: nothing here is kept. `small` is
# a tablespace one test makes in /small (999 is the image's own user), for a statement that fills the disk it works in.
# Until then, and after, PostgreSQL works beside its data.
docker run --rm --detach --name "$prefix-pg" --memory 1500m --memory-swap 1500m --cpus 2 --shm-size 256m \
  --tmpfs /var/lib/postgresql:size=900m --tmpfs /small:size=64m,uid=999,mode=700 \
  -e POSTGRES_USER=agentes -e POSTGRES_PASSWORD=$password -p 127.0.0.1::5432 \
  "$image" postgres -c max_locks_per_transaction=256 -c fsync=off -c max_wal_size=128MB -c temp_tablespaces=small > /dev/null
address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$prefix-pg")

# Where the restores start PostgreSQL servers of their own (packages/engine/test/app-database/servers.ts).
docker run --rm --detach --init --name "$prefix-servers" --memory 1500m --memory-swap 1500m --cpus 2 --shm-size 256m \
  --tmpfs /var/lib/postgresql:size=900m,uid=999 --entrypoint sleep "$image" infinity > /dev/null

# PgBouncer from PostgreSQL's own packages, which the image knows. It signs a client in, and on, by the secret
# PostgreSQL keeps.
docker run --rm --detach --init --name "$prefix-pooler" --memory 256m --memory-swap 256m \
  -p 127.0.0.1::6432 --entrypoint sleep "$image" infinity > /dev/null
docker exec "$prefix-pooler" sh -c '(apt-get update && apt-get install -y --no-install-recommends pgbouncer) > /tmp/apt 2>&1 || { cat /tmp/apt; exit 1; }'
docker exec --interactive --user postgres "$prefix-pooler" sh -c 'cat > /tmp/pgbouncer.ini' << INI
[databases]
transaction = host=$address dbname=owner_apps auth_user=agentes pool_mode=transaction
session = host=$address dbname=owner_apps auth_user=agentes pool_mode=session
small = host=$address dbname=owner_apps auth_user=agentes pool_mode=session pool_size=2
[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /tmp/users
default_pool_size = 20
INI
echo "\"agentes\" \"$password\"" | docker exec --interactive --user postgres "$prefix-pooler" sh -c 'cat > /tmp/users'

# Twice: the image's first server is the one that sets it up, and it goes away.
for _ in 1 2; do
  for _ in $(seq 60); do
    if docker exec --user postgres "$prefix-pg" pg_isready -h 127.0.0.1 -q; then break; fi
    sleep 0.5
  done
  sleep 1
done
docker exec --detach --user postgres "$prefix-pooler" pgbouncer /tmp/pgbouncer.ini

APP_DATABASE_TEST_URL="postgres://agentes:$password@127.0.0.1:$(port_of "$prefix-pg" 5432)/agentes" \
  APP_DATABASE_TEST_POOLER="postgres://127.0.0.1:$(port_of "$prefix-pooler" 6432)" \
  APP_DATABASE_TEST_CONTAINER="$prefix-servers" \
  bun test ./packages/engine/test/app-database/postgres.test.ts ./packages/engine/test/app-database/executions.test.ts \
  ./packages/engine/test/app-database/webhooks.test.ts ./packages/engine/test/app-database/schedules.test.ts \
  ./packages/engine/test/app-database/account-changes.test.ts ./packages/engine/test/app-database/accounts.test.ts \
  ./packages/engine/test/app-database/listeners.test.ts ./packages/engine/test/app-database/places.test.ts \
  ./packages/engine/test/app-database/posts.test.ts ./packages/engine/test/app-database/files.test.ts \
  ./packages/engine/test/app-database/assignments.test.ts \
  ./packages/engine/test/app-database/version-tests.test.ts \
  ./packages/engine/test/app-database/restore.test.ts ./packages/engine/test/app-database/deletion.test.ts "$@"
