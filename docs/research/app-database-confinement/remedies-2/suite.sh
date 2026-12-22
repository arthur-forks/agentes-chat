#!/bin/bash
# Throwaway: the product's own tests, those that open a database, on a real PostgreSQL 18 whose user can only create
# roles and databases, with the schema public open to everyone (as today) or closed. Nothing in the product changes:
# TEST_DATABASE_URL is its own way to run on a server (ADR 0003), and gives every test a database of its own.
# CREATE DATABASE copies template1, its grants included. So template1 gets the product's migrations once, then the
# schema public is closed there or left open, and every test's database starts that way.
#   PRODUCT_DIR=<checkout, installed> ./suite.sh <open|closed> <shard> <of>   → out/suite-<open|closed>-<shard>.txt
#   … ./suite.sh <open|closed> again-<shard> <of>   the files that failed in one arm or the other, each alone
set -uo pipefail
cd "$(dirname "$0")"
how=$1 shard=$2 of=$3
export CONTAINER_PREFIX="${CONTAINER_PREFIX:-appdb2-}" KIND=managed PG_PORT=55473
# Not the compose file's settings: many databases at once need more connections, and nothing here is kept on a crash.
export PG_TMPFS="${PG_TMPFS:-6g}" PG_MORE="-c max_connections=400 -c fsync=off -c full_page_writes=off -c synchronous_commit=off -c log_statement=ddl"
out=$PWD/out/suite-$how-$shard.txt
mkdir -p out
here=$PWD
trap '"$here/up.sh" down' EXIT INT TERM
exec > >(tee "$out") 2>&1
./up.sh start managed 256 || exit 1
sql() { docker exec -i "${CONTAINER_PREFIX}pg-managed" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d "$1" -tAc "$2"; }
sql postgres "alter role agentes_srv createdb" && sql postgres "alter database template1 owner to agentes_srv" && sql template1 "create extension vector" || exit 1
PRODUCT_DIR=$PRODUCT_DIR bun suite-template.ts "$how" || exit 1
export TEST_DATABASE_URL="postgres://agentes_srv:made-up-password@127.0.0.1:$PG_PORT/postgres"
cd "$PRODUCT_DIR" || exit 1
echo "the product's commit | $(git rev-parse HEAD)"
# Every test file that opens a database, by the helpers that make one; the shard takes every <of>th.
mapfile -t files < <(grep -rlE "createTestDatabase|/fixtures|/harness|-fixtures\"|db/testing|TEST_DATABASE_URL" packages/engine/test packages/db/test packages/adapters/test packages/live/test apps/server/test --include='*.test.ts' | sort | awk -v s="$shard" -v n="$of" 'NR % n == s % n')
# "again-<shard>": the files of suite-again.txt (each failed in one arm or the other of the first run), each alone.
if [ "${shard#again-}" != "$shard" ]; then
  mapfile -t files < <(awk -v s="${shard#again-}" -v n="$of" 'NR % n == s % n' "$here/suite-again.txt")
fi
[ -z "${ONLY_FILES:-}" ] || read -ra files <<< "$ONLY_FILES"
echo "files | ${#files[@]}"
log=$(mktemp)
if [ "${shard#again-}" != "$shard" ]; then
  failed=("${files[@]}")
else
  bun test --parallel="${WORKERS:-4}" "${files[@]}" > "$log" 2>&1
  echo "exit | $?"
  grep -E '^ *[0-9]+ (pass|fail|skip|error)|^Ran ' "$log"
  # A file that failed runs again alone, so a slow machine or a neighbour is not taken for a finding.
  mapfile -t failed < <(awk '/^[^ ]+\.test\.ts:$/{f=$0; sub(/^::group::/, "", f); sub(/:$/, "", f)} /^\(fail\)/{print f}' "$log" | sort -u)
fi
echo "files with a failure | ${#failed[@]}"
for f in "${failed[@]}"; do
  one=$(mktemp)
  timeout 900 bun test "./$f" > "$one" 2>&1
  echo "again, alone | $f | exit $? | $(grep -E '^ *[0-9]+ (pass|fail)' "$one" | tr -s ' \n' ' ')"
  grep -E '^\(fail\)' "$one" | sed "s#^#  $f | #; s/ \[[0-9.]*m\?s\]//"
  cp "$one" "$out.$(tr / _ <<< "$f").log"
done
echo "databases the tests made | $(docker logs "${CONTAINER_PREFIX}pg-managed" 2>&1 | grep -c 'create database agenteschat_test_')"
echo "refusals for want of rights in PostgreSQL's log | $(docker logs "${CONTAINER_PREFIX}pg-managed" 2>&1 | grep -ci 'permission denied')"
docker logs "${CONTAINER_PREFIX}pg-managed" 2>&1 | grep -i 'permission denied' | sed 's/^[^A-Z]*//; s/[0-9]\{3,\}/N/g' | sort | uniq -c | sort -rn | head -20
tail -c 3000000 "$log" | gzip > "$out.full.log.gz"
echo done
