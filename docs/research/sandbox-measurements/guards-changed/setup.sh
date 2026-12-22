#!/bin/sh
# setup.sh   What the first run made (../guards-together/setup.sh): the launcher, workerd and the libraries with install scripts
# off, the bundles bare, wa and g12, each also in plain ASCII. The files this run took over unchanged are copied in beside them.
set -e
here=$(cd "$(dirname "$0")" && pwd); cd "$here"; mkdir -p bin bundles; before=../guards-together
cp "$before/gate.ts" "$before/stages.ts" .; cp "$before/apps/bundle.ts" apps/; mkdir -p deps; cp "$before"/deps/package.json "$before"/deps/bun.lock deps/
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; P=${PREFIX:-together}
${CC:-gcc} -static -O2 -s -o bin/cage ../arm64/c/launcher.c
bun="docker run --rm --name $P-setup --cap-drop ALL --security-opt no-new-privileges --user $(id -u):$(id -g) -e HOME=/tmp --entrypoint bun"
$bun -v "$here/deps":/w -w /w "$IMAGE" install --ignore-scripts --frozen-lockfile > bin/install.txt 2>&1 || { cat bin/install.txt; exit 1; }
$bun --network none -v "$here":/t -v "$here/../guards":/g:ro -w /t "$IMAGE" /t/apps/bundle.ts 12 | tee bundles/sizes.txt
grep -q 'BUNDLE g12-ascii' bundles/sizes.txt
