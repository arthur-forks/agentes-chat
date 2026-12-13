#!/bin/sh
# offline-test.sh   The real bundle (the library included) with no host approved: checks the shim's WebSocket, the
# store calls and that connecting creates credentials and is then refused. Nothing reaches WhatsApp.
cd "$(dirname "$0")" || exit 1
bun build.ts || exit 1
bun -e 'let cookie = "none"; Bun.serve({ hostname: "127.0.0.1", port: 4831, fetch(req, s) { const p = new URL(req.url).pathname; if (p === "/ws") { cookie = req.headers.get("cookie") ?? "none"; if (s.upgrade(req)) return; } if (p === "/last-cookie") return new Response(cookie); return new Response("echo"); }, websocket: { message(ws, m) { ws.send(m); } } }); await Bun.sleep(60000)' &
echo=$!
rm -f state/wa.sqlite*
ALLOW= TEST_HOSTS=127.0.0.1:4831 PORT=4832 NAME=app-sandbox-plumb timeout 40 bun standin.ts > out/offline-stdout.txt 2>&1 &
until curl -sf http://127.0.0.1:4832/state 2>/dev/null | grep -q '"process":"running"'; do sleep 0.5; done; sleep 1
echo "selftest: $(curl -s -X POST http://127.0.0.1:4832/do/raw -H 'content-type: application/json' -d '{"name":"selftest","args":{"host":"127.0.0.1:4831"}}')"
echo "connect: $(curl -s -X POST http://127.0.0.1:4832/do/connect -H 'content-type: application/json' -d '{}')"
sleep 6
echo "stats: $(curl -s -X POST http://127.0.0.1:4832/do/stats -H 'content-type: application/json' -d '{}')"
curl -s http://127.0.0.1:4832/state | bun -e 'const s = await Bun.stdin.json(); console.log(JSON.stringify({ dialled: s.dialled, store: s.store, sample: s.sample, db: s.dbBytes }, null, 1))'
curl -s -X POST http://127.0.0.1:4832/do/finish -H 'content-type: application/json' -d '{}' >/dev/null
kill $echo 2>/dev/null; wait; docker rm -f app-sandbox-plumb >/dev/null 2>&1
cat out/events.log
