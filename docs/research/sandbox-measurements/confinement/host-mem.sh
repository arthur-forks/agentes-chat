#!/bin/sh
# host-mem.sh   What the gVisor sandbox started by gvisor.sh costs the host: PSS of every process under the runsc command.
top=$(pgrep -f "runsc.* do -quiet" | head -1); [ -z "$top" ] && { echo "no runsc running"; exit 1; }
all="$top"; frontier="$top"
while [ -n "$frontier" ]; do next=""; for p in $frontier; do c=$(pgrep -P "$p" | tr '\n' ' '); next="$next $c"; done; frontier=$(echo $next); all="$all $frontier"; done
# the sandbox re-parents itself, so also take every process whose command names this sandbox's root folder
root=$(tr '\0' ' ' < /proc/$top/cmdline | grep -o 'runsc-do[0-9]*' | head -1)
[ -n "$root" ] && all="$all $(pgrep -f "$root" | tr '\n' ' ')"
all=$(echo $all | tr ' ' '\n' | sort -un)
n=0; pss=0; rss=0; for p in $all; do [ -r /proc/$p/smaps_rollup ] || continue; a=$(awk '/^Pss:/ {print $2}' /proc/$p/smaps_rollup); r=$(awk '/^Rss:/ {print $2}' /proc/$p/smaps_rollup); pss=$((pss + ${a:-0})); rss=$((rss + ${r:-0})); n=$((n + 1)); done
echo "$n host processes, PSS $((pss / 1024)) MB, RSS $((rss / 1024)) MB"
