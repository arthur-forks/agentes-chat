#!/bin/sh
# build.sh <the build folder of the branch research/app-sandbox-build>   Its measurement as it stands, on this machine,
# with this folder's launcher: an install that may reach one TCP port, and every other stage with no network.
set -e
here=$(cd "$(dirname "$0")" && pwd); build=$1; arch=$(uname -m); out=$here/out/$arch; mkdir -p "$out" "$build/bin"
{
  echo "## What the image carries for this architecture"
  docker pull -q "$IMAGE" >/dev/null; docker image inspect "$IMAGE" --format 'the image: {{.Architecture}}, {{.Size}} bytes'
  docker run --rm --network none --entrypoint sh "$IMAGE" -c '
    cd /app/node_modules/.bun; ls | grep -E "^(@typescript|typescript@|@types.(react|node)@|csstype@|undici-types@)"
    for d in @typescript*/node_modules/@typescript/typescript-linux-*; do echo "$d: $(du -sm "$d" | cut -f1) MB, $("$d/lib/tsc" --version)"; done
    ls -d workerd@* @cloudflare+workerd* 2>/dev/null || echo "no workerd in the image"; command -v gcc cc clang tcc || echo "no compiler for C in the image"'
} 2>&1 | tee "$out/image.txt"
docker run --rm -v "$here/c":/c:ro -v "$build/c":/old:ro -v "$build/bin":/o debian:trixie-slim sh -c "apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends gcc libc6-dev >/dev/null 2>&1
  gcc -static -O2 -s -o /o/cage-$arch /c/launcher.c && gcc -static -O2 -s -o /o/peak-$arch /old/peak.c"
docker run --rm -v "$build/deps":/w -w /w --user "$(id -u):$(id -g)" -e HOME=/tmp --entrypoint bun "$IMAGE" install >/dev/null
cd "$build" && ./run.sh 2>&1 | tee "$out/build.txt"
