#!/bin/sh
# pair.sh   Builds the app's side and starts the stand-in with its page on http://127.0.0.1:4830/.
# Needs: bun, docker with the product's image, `deps/` installed (bun install --ignore-scripts), `bin/cage-<arch>`
# built from c/cage.c (static), and a JPEG at test.jpg to send. REPO is this repository's root.
cd "$(dirname "$0")" || exit 1
: "${REPO:=$(cd ../../../.. && pwd)}"; export REPO
[ -e node_modules ] || ln -s deps/node_modules node_modules
bun build.ts && exec bun standin.ts
