#!/bin/sh
# repro-test.sh   Runs worker/repro.ts once in Bun and once in workerd (product image, no network) and prints where
# the two answers differ. Nothing leaves this computer.
cd "$(dirname "$0")" || exit 1
DEPS=$(cd deps && pwd -P); IMAGE=${IMAGE:-ghcr.io/agentes-chat/agentes:latest}
mkdir -p out/repro p/repro worker/out/repro
bun build worker/repro.ts --outfile worker/out/repro/app.js --target browser --format esm --conditions import --define 'import.meta.url="file:///app/worker.js"' --external 'node:*' --external '@zapo-js/*' --external https-proxy-agent --external ws --external pino --external pino-pretty >/dev/null || exit 1
bun -e 'const m = await import("./worker/out/repro/app.js"); process.stdout.write(await (await m.default.fetch(new Request("http://x/run"))).text()); process.exit(0)' > out/repro/bun.txt 2>&1
cp worker/out/repro/app.js p/repro/app.js
cat > p/repro/config.capnp <<'CAPNP'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app) ],
  sockets = [ (name = "http", address = "unix:/p/repro/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=512"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01" );
CAPNP
rm -f p/repro/app.sock; docker rm -f app-sandbox-repro >/dev/null 2>&1
docker run -d --name app-sandbox-repro --network none --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=64m --memory 1g --user "$(id -u):$(id -g)" -v "$PWD/p:/p" -v "$DEPS:/deps:ro" --entrypoint /deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd "$IMAGE" serve /p/repro/config.capnp >/dev/null
n=0; until [ -S p/repro/app.sock ] || [ $n -ge 40 ]; do sleep 0.25; n=$((n+1)); done
(cd p/repro && curl -s -m 120 --unix-socket app.sock http://app/run) > out/repro/workerd.txt 2>&1
docker rm -f app-sandbox-repro >/dev/null 2>&1; rm -f p/repro/app.sock
echo "== in Bun"; cat out/repro/bun.txt; echo "== in workerd"; cat out/repro/workerd.txt
echo "== where they differ (times left out)"; diff out/repro/bun.txt out/repro/workerd.txt | sed 's/ in [0-9]* ms//' | sort -u | grep '^[<>]' | sed 's/^</bun:    /; s/^>/workerd:/' | awk '{k=$0; sub(/^[a-z]*: */,"",k); c[k]++; l[NR]=$0; key[NR]=k} END{for(i=1;i<=NR;i++) if(c[key[i]]<2) print l[i]}'
