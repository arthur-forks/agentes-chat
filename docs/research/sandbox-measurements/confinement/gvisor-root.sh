#!/bin/sh
# gvisor-root.sh <script.ts>   As gvisor.sh, but the driver stays root with its capabilities inside the sandbox.
here=$(cd "$(dirname "$0")" && pwd); script=$1; shift
exec taskset -c 0-3 "$RUNSC" --rootless --network=none "$@" do -quiet -root "$ROOTFS" -volume "$here":/bench -volume "$here/deps":/deps -- \
  /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp UID_PROFILE="${UID_PROFILE:-seccomp}" /usr/local/bin/bun /bench/$script
