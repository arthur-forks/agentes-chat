#!/bin/sh
# ci.sh <label> [docker flags...]   Every measurement in turn, each one's output in out/<label>/.
cd "$(dirname "$0")" || exit 1
label=$1; shift; mkdir -p out/"$label"
for s in ${ONLY:-abi e9-minimal e1-attack e2-gate e3-hundred e4-memory e5-cpu e6-websocket e6b-more e7-thread e8-build}; do
  echo "== $s ($label)"
  MEM=${MEM:-10g} timeout 900 ./run.sh $s.ts "$@" > out/"$label"/$s.txt 2>&1; echo "[exit $?]" >> out/"$label"/$s.txt
  cut -c1-300 out/"$label"/$s.txt | tail -n 70
done
