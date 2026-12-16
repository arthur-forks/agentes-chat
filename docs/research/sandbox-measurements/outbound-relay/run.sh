#!/bin/sh
# run.sh   One whole measurement: the three sides up, measure.ts beside the relay, everything removed at the end.
# ONLY=path,toapp,toservice,big,call,codes,refused,handshake,cert,many,burst,held picks parts; KEEP=1 leaves the containers up.
here=$(cd "$(dirname "$0")" && pwd)
[ -n "$KEEP" ] || trap '"$here/down.sh"' EXIT INT TERM
"$here/up.sh" || exit 1
docker exec -e ONLY -e ACTIVE1 -e IDLE -e ACTIVE2 -e SPIN -e HOLD_SPIN wf57-srv bun /bench/measure.ts
