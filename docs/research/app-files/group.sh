#!/bin/bash
# group.sh <name> <containers> <command...>   One group on GitHub's machine: starts its containers, runs the command as
# root (reading another user's memory needs it), keeps its output in out/<name>.txt with how it ended, and removes
# everything. It ends as the command did, so a group that failed fails its job.
cd "$(dirname "$0")"; name=$1; only=$2; shift 2; . ./images.sh; export PYTHON; case $name in *-xfs) export FILES_XFS=1;; esac; mkdir -p out; o=out/$name.txt
{ echo "# $(date -u +%FT%TZ) $(uname -srm), $(nproc) CPUs, $(lscpu | sed -n 's/^Model name: *//p'), $(free -g | awk '/Mem/{print $2}') GB, $(df -BG --output=avail,fstype . | tail -1 | xargs) free"; echo "# $*"; } > "$o"
./down.sh; ONLY="$only" ./up.sh >> "$o" 2>&1; code=$?
if [ $code = 0 ]; then sudo -E env PATH="$PATH" "$@" 2>&1 | tee -a "$o"; code=${PIPESTATUS[0]}; fi
[ $code = 0 ] || for n in $only; do echo "--- the last of $n"; docker logs --tail 25 "appfiles-$n" 2>&1 | cut -c1-400; done >> "$o"
echo "[exit $code]" >> "$o"; ./down.sh; exit $code
