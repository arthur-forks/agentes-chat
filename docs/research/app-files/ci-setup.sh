#!/bin/sh
# ci-setup.sh   On GitHub's machine: the product's image, and its Bun for the scripts that run outside the containers.
set -e; cd "$(dirname "$0")"; . ./images.sh; docker pull -q "$IMAGE" >/dev/null
docker create --name appfiles-look "$IMAGE" >/dev/null; mkdir -p "$HOME/.appfiles"; docker cp -L appfiles-look:"$(docker run --rm --entrypoint sh "$IMAGE" -c 'command -v bun')" "$HOME/.appfiles/bun"; docker rm appfiles-look >/dev/null; "$HOME/.appfiles/bun" --version; echo "$HOME/.appfiles" >> "$GITHUB_PATH"
