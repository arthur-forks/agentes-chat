#!/bin/sh
# direct.sh   The three ways against the hostile service, each row in a fresh process with a 2 GB cap, under one Bun.
# BUN=/bun-newest/bun-linux-x64/bun ./direct.sh runs the same rows under the Bun unpacked into bun-newest/.
# Needs the services up (./up.sh services). ROWS picks rows by a word in them.
here=$(cd "$(dirname "$0")" && pwd); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}; BUN=${BUN:-bun}
M=1048576
row() { case "$*" in *"$ROWS"*) ;; *) return ;; esac
  docker rm -f wf67-probe >/dev/null 2>&1; t0=$(date +%s)
  out=$(docker run --name wf67-probe --network wf67-out --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp \
    --memory 2g --memory-swap 2g -v "$here":/bench:ro -v "$here/certs":/certs:ro -v "$here/bun-newest":/bun-newest:ro \
    --entrypoint "$BUN" "$IMAGE" /bench/direct.ts "$@" 2>&1 | tail -1)
  killed=$(docker inspect wf67-probe --format '{{.State.OOMKilled}}, exit code {{.State.ExitCode}}' 2>/dev/null); docker rm -f wf67-probe >/dev/null 2>&1
  case "$out" in "{"*) echo "$out" ;; *) echo "{\"way\":\"$1\",\"attack\":\"$2\",\"bytes\":$3,\"sockets\":$4,\"noResult\":\"the process ended without a result after $(( $(date +%s) - t0 )) s; killed by its container's 2 GB memory cap: $killed\"}" ;; esac
}
for way in own ws global; do
  row $way polite 0 1
  row $way frame $((8*M)) 1 3                    # exactly the limit: handed up whole
  row $way frame $((8*M+1)) 1
  row $way frame $((128*M)) 1
  row $way frame 9007199254740991 1              # the largest length a frame can declare here
  row $way fragments $((128*M)) 1                # 64 KiB fragments that never end
  row $way partial $((8*M)) 1 6                  # a frame of the limit, all but its last byte, then silence: held 6 s
  row $way partial-fragments $((8*M)) 1 6
  row $way pings $((20*M)) 1 6                   # 160,000 pings of 125 bytes
  for a in rsv masked bigcontrol badclose badutf8 orphan deflate badaccept; do row $way $a 0 1; done
  row $way frame $((8*M+1)) 50
  row $way frame $((128*M)) 50
  row $way fragments $((128*M)) 50
  row $way partial $((8*M)) 50 10
done
