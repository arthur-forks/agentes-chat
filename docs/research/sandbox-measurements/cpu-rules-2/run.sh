#!/bin/sh
# run.sh <label> <cpus> <script.ts> [args...]   One measurement: the App sandbox's container under a CPU quota with no
# pinned CPUs, and beside it a second container that stands in for the server and what apps reach (outside.ts). They
# share one volume of Unix sockets and have no network. Output: out/<label>.txt, headed by the machine's load.
here=$(cd "$(dirname "$0")" && pwd); label=$1; cpus=$2; script=$3; shift 3
IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; box=cpu2-box; far=cpu2-outside; vol=cpu2-sockets
clean() { docker rm -f $box $far >/dev/null 2>&1; docker volume rm $vol >/dev/null 2>&1; }
trap clean EXIT INT TERM; clean
mkdir -p "$here/out"; o="$here/out/$label.txt"
docker volume create --driver local --opt type=tmpfs --opt device=tmpfs --opt o=uid=1000,size=256m $vol >/dev/null
common="--rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=256m -v $vol:/s -v $here:/bench:ro -v $here/deps:/deps:ro --entrypoint bun"
{ echo "# $(date -u +%FT%TZ)$(uptime | sed 's/.*load/ load/')"; echo "# docker run --cpus $cpus --memory ${MEM:-4g}, no pinned CPUs: $script $*"; } > "$o"
docker run -d --name $far --cpus 1.5 --memory 768m $common "$IMAGE" /bench/outside.ts >/dev/null
sleep 1
timeout "${LIMIT:-3000}" docker run --name $box --cpus "$cpus" --memory "${MEM:-4g}" --memory-swap "${MEM:-4g}" -e RUNS -e HOWS -e HOW $common "$IMAGE" "/bench/$script" "$@" >> "$o" 2>&1
code=$?; docker logs $far 2>&1 | grep -v listening >> "$o"
echo "[exit $code]" >> "$o"; echo "# after:$(uptime | sed 's/.*load/ load/')" >> "$o"; exit $code
