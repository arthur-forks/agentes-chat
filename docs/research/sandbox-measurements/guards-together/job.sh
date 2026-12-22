#!/bin/bash
# job.sh <name>   Runs one line of jobs.txt. Ends with an error when anything in it left no result.
set -eo pipefail; cd "$(dirname "$0")"; mkdir -p out
IFS='|' read -r name _ how what < <(grep "^$1 |" jobs.txt); read -r name <<< "$name"; read -r how mem <<< "$how"; read -r what rounds <<< "$what"; f="out/$name.txt"
case $how in
  script) { uname -srm; lscpu | grep -E 'Model name|^CPU\(s\)'; echo "$what $rounds, 6000 MB, $(date -u +%FT%TZ)"; grep BUNDLE bundles/sizes.txt; } > "$f"
    # shellcheck disable=SC2086
    ./run.sh 6000 $what $rounds 2>&1 | tee -a "$f" | cut -c1-600; grep -q '^DONE$' "$f" ;;
  cases|builds) [ "$how" = builds ] || unset BUILD; [ "$what" != all ] || export LONGEST=1900; code=0; sed "s/^/$mem /" "cases/$what.txt" | ./cases.sh "$name" "${rounds:-5}" || code=$?; cut -c1-900 "$f"; exit $code ;;
  *) echo "no such job: $1"; exit 1 ;;
esac
