#!/bin/sh
# setup.sh   Builds the launcher and the helpers on this machine's own architecture and fetches workerd.
# The launcher is compiled in a container of the Debian release the product's image is made from (trixie), because the
# image itself has no compiler, and linked static, so it runs in the image as it is.
set -e
here=$(cd "$(dirname "$0")" && pwd); arch=$(uname -m); bin=$here/../confinement/bin; mkdir -p "$bin"
t0=$(date +%s)
docker run --rm -v "$here/c":/c:ro -v "$here/../confinement/c":/old:ro -v "$bin":/bin-out debian:trixie-slim sh -c "
  apt-get update -qq >/dev/null && apt-get install -y -qq --no-install-recommends gcc libc6-dev >/dev/null 2>&1; gcc --version | head -1
  s=\$(date +%s%N); gcc -static -O2 -s -Wall -o /bin-out/cage-$arch /c/launcher.c; echo \"the launcher: compiled in \$(( (\$(date +%s%N) - s) / 1000000 )) ms, \$(stat -c %s /bin-out/cage-$arch) bytes\"
  gcc -static -O2 -s -o /bin-out/extra-$arch /c/extra.c; gcc -static -O2 -s -o /bin-out/attack-$arch /old/attack.c 2>/dev/null"
echo "built in $(($(date +%s) - t0)) s, the compiler's own download included"
docker run --rm -v "$here/../confinement/deps":/w -w /w --user "$(id -u):$(id -g)" -e HOME=/tmp --entrypoint bun "${IMAGE:-oven/bun:1.4.4}" install 2>&1 | tail -4
ls "$here/../confinement/deps/node_modules/@cloudflare"; ls -la "$bin"
