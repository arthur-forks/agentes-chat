#!/bin/sh
# gvisor.sh <script.ts>   Runs one measurement inside gVisor without root: `runsc do` over the image's own files.
# RUNSC is the release's runsc, ROOTFS a folder holding the image's files (docker export, without /app).
# No Docker here, so no memory or CPU limit from a cgroup: four cores are given with taskset, and the process is root
# inside the sandbox with every capability dropped, which for these tests stands in for the image's plain user.
here=$(cd "$(dirname "$0")" && pwd); script=$1; shift
exec taskset -c 0-3 "$RUNSC" --rootless --network=none "$@" do -quiet -root "$ROOTFS" -volume "$here":/bench -volume "$here/deps":/deps -- \
  /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp PROFILE="${PROFILE:-best}" PROFILES="${PROFILES:-none,seccomp,best}" VICTIM="${VICTIM:-best}" \
  GATE_PROFILE="${GATE_PROFILE:-seccomp}" N="${N:-100}" HOLD="${HOLD:-40000}" DETAIL="$DETAIL" \
  /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --no-new-privs /usr/local/bin/bun /bench/$script
