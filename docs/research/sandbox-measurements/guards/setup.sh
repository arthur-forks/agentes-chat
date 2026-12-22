#!/bin/sh
# setup.sh   Builds the launcher (../arm64/c/launcher.c, and a second one whose filter asks the kernel to log what it
# refuses), fetches workerd and the two libraries with install scripts off, and bundles the three apps.
set -e
here=$(cd "$(dirname "$0")" && pwd); cd "$here"; mkdir -p bin bundles
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}
src=../arm64/c/launcher.c
[ "$(grep -c 'SECCOMP_SET_MODE_FILTER, 0, &prog' $src)" = 1 ]   # the one line the logging launcher changes
sed 's/SECCOMP_SET_MODE_FILTER, 0, &prog/SECCOMP_SET_MODE_FILTER, 2, \&prog/' $src > bin/launcher-log.c   # 2: SECCOMP_FILTER_FLAG_LOG
gcc -static -O2 -s -o bin/cage $src
gcc -static -O2 -s -o bin/cage-log bin/launcher-log.c
gcc -static -O2 -s -o bin/extra ../arm64/c/extra.c
bun="docker run --rm --name guards-setup --user $(id -u):$(id -g) -e HOME=/tmp --entrypoint bun"
$bun -v "$here/deps":/w -w /w "$IMAGE" install --ignore-scripts --frozen-lockfile 2>&1 | tail -4
$bun --network none -v "$here":/g -w /g "$IMAGE" /g/apps/bundle.ts
ls -la bin bundles
