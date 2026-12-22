#!/bin/sh
# lay.sh   What the platform lays down once: the authoring package, the kit's types, zod, React's and Node's types.
here=$(cd "$(dirname "$0")" && pwd); D=$here/deps/node_modules; L=${1:-$here/work/lay}
rm -rf "$L"; mkdir -p "$L/node_modules/@types"
cp -R "$here/platform/@agenteschat" "$L/node_modules/"
for p in zod csstype undici-types @types/react @types/node; do cp -RL "$D/$p" "$L/node_modules/$p"; done
