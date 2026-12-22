#!/bin/bash
# job.sh <name>   Runs one line of jobs.txt. Ends with an error when anything in it left no result.
set -eo pipefail; cd "$(dirname "$0")"; mkdir -p out
IFS='|' read -r name _ how what < <(grep "^$1 |" jobs.txt); read -r name <<< "$name"; read -r how mem longest <<< "$how"; f="out/$name.txt"
case $how in
  script) { uname -srm; lscpu | grep -E 'Model name|^CPU\(s\)'; echo "$what, 6000 MB, $(date -u +%FT%TZ)"; grep BUNDLE bundles/sizes.txt; } > "$f"
    # shellcheck disable=SC2086
    ./run.sh 6000 $what 2>&1 | tee -a "$f" | cut -c1-600; grep -q '^DONE$' "$f" ;;
  # a case file, its rounds, and what is added to each of its lines; a line may begin with a memory of its own
  cases|builds) [ "$how" = builds ] || unset BUILD; read -r file rounds more <<< "$what"; code=0
    grep -v '^#' "cases/$file.txt" | sed -E "/^[0-9]/!s/^/$mem /; s/\$/ $more/" | LONGEST=${longest:-150} ./cases.sh "$name" "${rounds:-5}" || code=$?; cut -c1-700 "$f"; exit $code ;;
  *) echo "no such job: $1"; exit 1 ;;
esac
