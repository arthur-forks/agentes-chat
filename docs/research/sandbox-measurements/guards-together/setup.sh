#!/bin/sh
# setup.sh [sizes, as 12,16]   The launcher (../arm64/c/launcher.c), workerd and the two libraries with install scripts off, the bundles.
set -e
here=$(cd "$(dirname "$0")" && pwd); cd "$here"; mkdir -p bin bundles
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}
${CC:-gcc} -static -O2 -s -o bin/cage ../arm64/c/launcher.c
bun="docker run --rm --name together-setup --cap-drop ALL --security-opt no-new-privileges --user $(id -u):$(id -g) -e HOME=/tmp --entrypoint bun"
$bun -v "$here/deps":/w -w /w "$IMAGE" install --ignore-scripts --frozen-lockfile > bin/install.txt 2>&1 || { cat bin/install.txt; exit 1; }
$bun --network none -v "$here":/t -v "$here/../guards":/g:ro -w /t "$IMAGE" /t/apps/bundle.ts $1 | tee bundles/sizes.txt
grep -q 'BUNDLE google-ascii' bundles/sizes.txt
