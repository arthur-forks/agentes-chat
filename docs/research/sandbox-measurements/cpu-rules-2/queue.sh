#!/bin/sh
# queue.sh   Reads "label cpus script args" lines and runs them one after another, since groups skew each other. Before
# each it waits (30 minutes at most) until everything else on the machine leaves the CPUs the group is to have.
busy() { a=$(awk '/^cpu /{print $2+$3+$4+$7+$8}' /proc/stat); sleep 4; b=$(awk '/^cpu /{print $2+$3+$4+$7+$8}' /proc/stat); echo $(( (b - a) / 40 )); }
here=$(cd "$(dirname "$0")" && pwd); all=$(nproc)
while read -r label cpus rest; do
  n=0; while [ $(( $(busy) * 10 )) -gt $(( (all - cpus - 1) * 100 )) ] && [ $n -lt 360 ]; do n=$((n + 1)); done
  echo "$(date +%T) $label, waited $((n * 4)) s"; "$here/run.sh" "$label" "$cpus" $rest </dev/null || echo "$label failed"
done; echo "$(date +%T) done"
