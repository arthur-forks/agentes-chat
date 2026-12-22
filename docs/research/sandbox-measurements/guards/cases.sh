#!/bin/bash
# cases.sh <label> <memory MB> <rounds> <script.ts> < cases   Each line of standard input is one case. A round runs every
# case once, each in a container of its own, so cases take turns. Beside each container the host reads the cgroup's own
# numbers, which is all there is when the whole container is ended. Output: out/<label>.txt
here=$(cd "$(dirname "$0")" && pwd); label=$1; mem=$2; rounds=$3; script=$4; o="$here/out/$label.txt"; mkdir -p "$here/out"
mapfile -t cases; { uname -sr; lscpu | grep -E 'Model name|^CPU\(s\)'; echo "$script, $mem MB, ${RUNTIME:-runc}, $(date -u +%FT%TZ)"; } > "$o"
for r in $(seq "$rounds"); do for c in "${cases[@]}"; do
  if [[ $c == *grow=cache* && -n $CI ]]; then sudo sh -c 'echo 3 > /proc/sys/vm/drop_caches'; fi
  timeout 90 "$here/run.sh" "$mem" "$script" round="$r" $c > /tmp/guards-one.txt 2>&1 & pid=$!
  [ -n "$CI" ] && python3 -I "$here/host.py" guards-run >> /tmp/guards-host.txt &
  wait $pid; code=$?; wait
  { echo "CASE round=$r $c"; grep -vE '^DONE$' /tmp/guards-one.txt | cut -c1-1500 | tail -8; cat /tmp/guards-host.txt 2>/dev/null; echo "EXIT $code"; } >> "$o"; rm -f /tmp/guards-host.txt
  if ! grep -q '^RAW' /tmp/guards-one.txt; then echo "ENDED {\"round\":$r,\"code\":$code,\"case\":\"$c\"}" >> "$o"; [ $code = 137 ] || echo "HARNESS a case gave no result (exit $code): $c" >> "$o"; docker rm -f guards-run >/dev/null 2>&1; fi
done; done
echo "FINISHED $label" >> "$o"
