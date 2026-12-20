#!/bin/sh
# run.sh   One whole measurement: the three sides up, measure.ts beside the relay, everything removed at the end.
# ONLY=ways,frames,cert,traffic,slow,report,closings,restart,mirror picks parts; KEEP=1 leaves the containers up.
here=$(cd "$(dirname "$0")" && pwd)
[ -n "$KEEP" ] || trap '"$here/down.sh"' EXIT INT TERM
"$here/up.sh" || exit 1
docker exec -e ONLY -e ACTIVE1 -e IDLE -e ACTIVE2 -e REPS -e WAYS -e SLOW wf67-srv "${BUN:-bun}" /bench/measure.ts
