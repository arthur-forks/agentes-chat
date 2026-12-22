#!/bin/bash
# builds.sh <label> <rounds> <the folder build of the branch research/app-sandbox-build> <a folder with the lockfile>
# Reads cases from standard input, "<memory MB> <name=value ...>". The mirror is the only thing that reaches the npm
# registry; the sandbox's network is internal and holds the mirror alone (as ../build/run.sh). FILES=/disk/b is a folder
# on the machine's disk, /tmp/b is the container's tmpfs.
here=$(cd "$(dirname "$0")" && pwd); label=$1; rounds=$2; build=$(cd "$3" && pwd); lock=$(cd "$4" && pwd); o="$here/out/$label.txt"; mkdir -p "$here/out"
NET=${NET:-172.31.250}; IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; mapfile -t cases; disk=$(mktemp -d); chmod 777 "$disk"
clean() { docker rm -f guards-mirror guards-run >/dev/null 2>&1; docker network rm guards-int >/dev/null 2>&1; }
trap 'clean; docker run --rm --name guards-setup --user 1000 -v "$disk":/d --entrypoint sh "$IMAGE" -c "rm -rf /d/*"; rmdir "$disk"' EXIT INT TERM; clean
docker network create --internal --subnet "$NET.0/24" guards-int >/dev/null || exit 1
docker run -d --name guards-mirror --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=64m --memory 1g -v "$build":/bench:ro --entrypoint bun "$IMAGE" /bench/mirror.ts >/dev/null || exit 1
docker network connect --ip "$NET.2" guards-int guards-mirror || exit 1; sleep 2
{ uname -sr; lscpu | grep -E 'Model name|^CPU\(s\)'; echo "$(date -u +%FT%TZ)"; } > "$o"
one() { mem=$1; shift; timeout 150 docker run --rm --name guards-run --network guards-int --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=3g,uid=1000 \
  --memory "${mem}m" --memory-swap "${mem}m" --cpus "${CPUS:-4}" --user 1000 -e LIMIT_MB="$mem" -e MIRROR="$NET.2" -v "$disk":/disk -v "$here":/g:ro -v "$build":/build:ro -v "$lock":/lock:ro --entrypoint bun "$IMAGE" /g/g3-builds.ts "$@"; }
one 3000 files=/disk/b round=0 > /tmp/guards-one.txt 2>&1; { echo "CASE the mirror's first, not counted"; tail -c 1500 /tmp/guards-one.txt | sed 's/^RAW/WARMUP/'; } >> "$o"
for r in $(seq "$rounds"); do for c in "${cases[@]}"; do
  one $c round="$r" > /tmp/guards-one.txt 2>&1; code=$?; { echo "CASE round=$r $c"; grep -v '^DONE' /tmp/guards-one.txt | cut -c1-3000; echo "EXIT $code"; } >> "$o"
  if ! grep -q '^RAW' /tmp/guards-one.txt; then echo "ENDED {\"round\":$r,\"code\":$code,\"case\":\"$c\"}" >> "$o"; [ $code = 137 ] || echo "HARNESS a case gave no result (exit $code): $c" >> "$o"; docker rm -f guards-run >/dev/null 2>&1; fi
done; done; echo "FINISHED $label" >> "$o"
