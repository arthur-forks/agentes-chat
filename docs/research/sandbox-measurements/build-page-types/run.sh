#!/bin/sh
# run.sh <part>...   Runs parts of the measurement in the product's image, with no network. Parts are the apps driver.ts
# knows (machine small hundred limit limit-files lib limit-lib sweep sweep-data form-written form-plain form-builder), `zod`, and `words` (all that is not a timing).
#   ./run.sh setup   builds the launcher and installs the pinned packages, scripts off (the only step with a network)
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; P=ptypes-$$; me=$(id -u):$(id -g)
mkdir -p "$here/bin" "$here/out" "$here/work/lib-app"
box="--rm --cap-drop ALL --security-opt no-new-privileges --read-only --user $me -e HOME=/tmp"
trap 'docker rm -f $P >/dev/null 2>&1' EXIT INT TERM
if [ "$1" = setup ]; then
  for c in cage peak; do ${CC:-gcc} -static -O2 -o "$here/bin/$c" "$here/../build/c/$c.c" || exit 1; done
  cp "$here/../build-preset/apps/huge/package.json" "$here/../build-preset/apps/huge/bun.lock" "$here/work/lib-app/"
  for d in deps work/lib-app; do docker run $box --name $P --tmpfs /tmp:exec,size=1500m -v "$here/$d:/p" -w /p --entrypoint bun "$IMAGE" install --ignore-scripts --frozen-lockfile --no-progress || exit 1; done
  exit 0
fi
code=0
for part in "$@"; do
  script="/bench/driver.ts $part ${REPS:-7}"; [ "$part" = zod ] && script=/bench/zod/run.ts
  bin=bun; [ "$part" = words ] && { bin=sh; script=/bench/words.sh; }
  docker run $box --name $P --network none --tmpfs /tmp:exec,size=${TMP:-2g},uid=$(id -u),gid=$(id -g) --memory ${MEM:-6g} --memory-swap ${MEM:-6g} --cpus ${CPUS:-4} \
    -v "$here:/bench:ro" -v "$here/deps:/bench/deps:ro" -v "$here/deps:/deps:ro" -v "$here/work/lib-app:/lib-app:ro" -v "$here/out:/out" -e LAY=/tmp/b -e JOBS=${JOBS:-4} -e MIB=${MIB:-16} -e STARTS=${STARTS:-21} --entrypoint $bin "$IMAGE" $script || { code=1; echo "PART FAILED: $part"; }
done
exit $code
