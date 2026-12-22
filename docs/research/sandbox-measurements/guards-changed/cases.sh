#!/bin/bash
# cases.sh <label> <rounds> < cases   Each line of standard input is one case, "<memory MB> <script.ts> <name=value ...>".
# A round runs every case once, each in a container of its own, so cases take turns. Output: out/<label>.txt. Ends with an
# error when any case left no result.
# With BUILD=<the folder build of the branch research/app-sandbox-build> and LOCKS=<a folder with huge/ and small/, each a
# package.json and its lockfile> the container also gets a folder on the machine's disk and an internal network whose only
# other member is the mirror, the one thing that reaches the npm registry (as ../guards/builds.sh).
# After ../guards-together/cases.sh; new: a container that has said DONE is taken away at once.
here=$(cd "$(dirname "$0")" && pwd); label=$1; rounds=$2; o="$here/out/$label.txt"; mkdir -p "$here/out"; IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; export IMAGE
P=${PREFIX:-together}; NET=${NET:-172.31.251}; mapfile -t cases; tmp=$(mktemp -d); disk=""
clean() { docker rm -f "$P-mirror" "$P-run" >/dev/null 2>&1; docker network rm "$P-int" >/dev/null 2>&1; }
finish() { clean; if [ -n "$disk" ]; then docker run --rm --name "$P-setup" --user 1000 --network none -v "$disk":/d --entrypoint sh "$IMAGE" -c "rm -rf /d/*"; rmdir "$disk"; fi; rm -rf "$tmp"; }
trap finish EXIT; trap 'exit 1' INT TERM; clean
if [ -n "$BUILD" ]; then
  BUILD=$(cd "$BUILD" && pwd); LOCKS=$(cd "$LOCKS" && pwd); disk=$(mktemp -d); chmod 777 "$disk"
  docker network create --internal --subnet "$NET.0/24" "$P-int" >/dev/null || exit 1
  docker run -d --name "$P-mirror" --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=64m --memory 1g -v "$BUILD":/bench:ro --entrypoint bun "$IMAGE" /bench/mirror.ts >/dev/null || exit 1
  docker network connect --ip "$NET.2" "$P-int" "$P-mirror" || exit 1
  for _ in $(seq 60); do docker logs "$P-mirror" 2>&1 | grep -q "mirror of" && break; sleep 0.25; done
  export NETWORK="$P-int" MORE="-e MIRROR=$NET.2 -v $disk:/disk -v $BUILD:/build:ro -v $LOCKS:/lock:ro"
fi
{ uname -srm; lscpu | grep -E 'Model name|^CPU\(s\)'; echo "$label, $(date -u +%FT%TZ)"; } > "$o"
if [ -n "$BUILD" ]; then for a in huge small; do NAME="$P-run" timeout 150 "$here/run.sh" 3000 b-build.ts app=$a round=0 2>&1 | sed 's/^RAW/WARMUP/' | cut -c1-1500 >> "$o"; done; grep -c '^WARMUP.*"ok":1' "$o" | grep -qx 2 || { echo "HARNESS the mirror's first builds failed" >> "$o"; tail -5 "$o"; exit 1; }; fi
missing=0
for r in $(seq "$rounds"); do for c in "${cases[@]}"; do
  read -r mem script rest <<< "$c"; # shellcheck disable=SC2086
  NAME="$P-run" timeout "${LONGEST:-90}" "$here/run.sh" "$mem" "$script" round="$r" $rest > "$tmp/one" 2>&1 & pid=$!
  if [ -n "$CI" ]; then python3 -I "$here/../guards/host.py" "$P-run" > "$tmp/host" & fi
  while kill -0 $pid 2>/dev/null; do if grep -q '^DONE$' "$tmp/one"; then sleep 1; docker rm -f "$P-run" >/dev/null 2>&1; break; fi; sleep 0.5; done; wait $pid; code=$?; wait
  { echo "CASE round=$r $c"; grep -vE '^DONE$' "$tmp/one" | cut -c1-6000; cat "$tmp/host" 2>/dev/null; echo "EXIT $code"; } >> "$o"
  if ! grep -q '^RAW' "$tmp/one" || ! grep -q '^DONE$' "$tmp/one"; then missing=$((missing+1)); echo "ENDED {\"round\":$r,\"code\":$code,\"case\":\"$c\"}" >> "$o"; docker rm -f "$P-run" >/dev/null 2>&1; fi
done; done
echo "FINISHED $label, $((rounds * ${#cases[@]})) cases, $missing with no result" >> "$o"; tail -1 "$o"; [ "$missing" = 0 ]
