#!/bin/sh
# Throwaway: one probe on one kind of server, from nothing, and everything it made removed, also when it fails.
#   ./run.sh <probe> <super|managed> [parts]   ./run.sh d1-delete managed 2,3   → out/d1-delete-2,3-managed.txt
# A probe has parts that do not depend on each other; without the third word all of them run.
# A probe says "done" as its last line. Without it, or with a status other than 0, this script fails, so a run in which
# a probe broke is not green. A finding never makes a probe fail: only something the probe did not expect does.
# Needs Docker, Bun and `./setup.sh` once. LOCKS is the server's max_locks_per_transaction at the start (default 64).
set -u
cd "$(dirname "$0")"
probe=$1 kind=$2
export KIND=$kind CONTAINER_PREFIX="${CONTAINER_PREFIX:-appdb2-}"
if [ "$kind" = super ]; then PG_PORT=55472; else PG_PORT=55473; fi
export PG_PORT PART="${3:-}"
trap './up.sh down' EXIT INT TERM
mkdir -p out
out=out/$probe${3:+-$3}-$kind.txt
{
  ./up.sh start "$kind" "${LOCKS:-64}" && timeout "${PROBE_TIMEOUT:-5400}" bun "$probe.ts"
  echo "exit $?"
} 2>&1 | tee "$out"
[ "$(tail -2 "$out" | tr '\n' ' ')" = "done exit 0 " ] || { echo "FAILED: $probe on $kind"; exit 1; }
