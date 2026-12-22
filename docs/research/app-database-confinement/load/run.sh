#!/bin/sh
# Throwaway: one group of one probe, from nothing, and everything it made removed, also when it fails.
#   ./run.sh <probe> <group>     ./run.sh p1-burst drain-50ms   → out/p1-burst-drain-50ms.txt and .jsonl
# A probe says "done" as its last line, and only after it checked that every case it was to run gave its result. Without
# it, or with a status other than 0, this script fails: a run in which a group broke is not green. A finding never makes
# a probe fail. Needs Docker, Bun, `./setup.sh` once and, for p1 and p2, PRODUCT_DIR: a checkout of the product at the
# workflow's commit, installed, with product.patch applied.
set -u
cd "$(dirname "$0")"
export KIND=super CONTAINER_PREFIX="${CONTAINER_PREFIX:-appload-}" PG_PORT="${PG_PORT:-55492}" GROUP="$2"
trap './up.sh down' EXIT INT TERM
mkdir -p out
out=out/$1-$2
rm -f "$out.txt" "$out.jsonl"
export JSONL="$out.jsonl"
{
  ./up.sh start && timeout "${PROBE_TIMEOUT:-20000}" bun "$1.ts"
  echo "exit $?"
} 2>&1 | tee "$out.txt"
[ "$(tail -2 "$out.txt" | tr '\n' ' ')" = "done exit 0 " ] || { echo "FAILED: $1 $2"; exit 1; }
[ -s "$out.jsonl" ] || { echo "FAILED: $1 $2 left no results"; exit 1; }
