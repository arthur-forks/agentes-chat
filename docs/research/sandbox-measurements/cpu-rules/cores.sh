#!/bin/sh
# cores.sh [seconds]   Prints the machine's load and the four idlest logical CPUs, one from each of the four idlest
# physical cores, over the last few seconds. Its last line is the list for --cpuset-cpus.
s=${1:-3}
snap() { awk '/^cpu[0-9]/ { t = 0; for (i = 2; i <= 9; i++) t += $i; print substr($1, 4), t, $5 + $6 }' /proc/stat; }
a=$(snap); sleep "$s"; b=$(snap)
echo "# $(date -u +%FT%TZ) uptime:$(uptime)" >&2
printf '%s\n%s\n' "$a" "$b" | awk '
  { if ($1 in t0) { busy[$1] = 100 * (1 - ($3 - i0[$1]) / ($2 - t0[$1])) } else { t0[$1] = $2; i0[$1] = $3 } }
  END {
    for (c in busy) { getline core < ("/sys/devices/system/cpu/cpu" c "/topology/core_id"); of[c] = core; sum[core] += busy[c]; if (!(core in best) || busy[c] < busy[best[core]]) best[core] = c }
    line = "# busy % by logical CPU:"; for (c = 0; c in busy; c++) line = line sprintf(" %d=%.0f", c, busy[c]); print line > "/dev/stderr"
    n = 0; while (n < 4) { pick = ""; for (core in sum) if (!(core in used) && (pick == "" || sum[core] < sum[pick])) pick = core; used[pick] = 1; list = list (n ? "," : "") best[pick]; n++ }
    print "# chosen: " list > "/dev/stderr"; print list
  }'
