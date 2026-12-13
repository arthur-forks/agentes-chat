#!/bin/sh
# plumb-test.sh   Checks the stand-in's plumbing with a worker that holds no library: nothing leaves this computer
# but two refused calls' DNS lookups.
cd "$(dirname "$0")" || exit 1
bun build worker/plumb.ts --outfile worker/out/worker.js --target browser --format esm --external 'node:*' >/dev/null || exit 1
bun -e 'Bun.serve({ hostname: "127.0.0.1", port: 4831, fetch(req, s) { if (new URL(req.url).pathname === "/ws") { if (s.upgrade(req)) return; } return req.text().then((t) => new Response("echo:" + t)); }, websocket: { message(ws, m) { ws.send(m); } } }); await Bun.sleep(25000)' &
echo=$!
TEST_HOSTS=127.0.0.1:4831 LISTENER_QS='?t=127.0.0.1:4831' PORT=4832 NAME=app-sandbox-plumb timeout 20 bun standin.ts
kill $echo 2>/dev/null; docker rm -f app-sandbox-plumb >/dev/null 2>&1
sed 's/","/"\n   "/g' out/events.log
