# A WhatsApp Web client inside the App sandbox

Throwaway code for the planning of workspace apps. Nothing here is product code and this branch is never merged. The
question: does an unofficial WhatsApp library (zapo-js 1.12.2) work end to end inside the App sandbox, one workerd
process with no network, closed by Landlock and a seccomp filter, whose only way out is a Unix socket to the server?

**State: prepared and tested offline. The pairing with a real phone has not been walked yet**, so nothing below says
that a message crossed. Nothing has been sent to WhatsApp.

## What is here

- `standin.ts`: a stand-in for the server's side. It takes everything the app sends out from the app's Unix socket
  and passes it on only to approved hosts that resolve to a public address (the product's own check,
  `packages/engine/src/net-guard.ts`), never following a redirect; keeps the library's state in a SQLite file, one
  call over the socket per store method; starts the app's process (a container with no network, workerd under
  `c/cage.c`, the launcher of the confinement measurements); serves `page.html` on 127.0.0.1 for the person with the
  phone; and samples the process's memory and CPU from outside each second.
- `worker/`: the app's side. `worker.ts` is the Listener, one call that never ends and holds the client; `wa.ts` the
  app's code around the library; `store.ts` the state store as calls to the server's side; `shim.ts` what had to be
  changed for workerd; `codec.ts` how a store call's values cross the socket.
- `plumb-test.sh`, `offline-test.sh`: checks that leave this computer for nothing but two refused names' lookups.
- `pair.sh`: the live run. Nothing reaches WhatsApp until the person presses Connect on the page.

Kept out of every file: phone numbers, account ids, names and the text of messages. The library's mailbox stores
(messages, threads, contacts) are off, as they are by default, so no conversation is kept anywhere.

## Found so far, offline

- **It loads and runs confined.** The 5.7 MB bundle starts under the tightest rules of the confinement measurements
  (execute on workerd and the system's libraries only, no `/proc`, every socket family but Unix refused). With the
  library loaded, not connected, the process holds 120 to 121 MB RSS, 64 MB of it its own, for 88 minutes without
  moving, and uses 0.7 ms of CPU per 10 s (`out/idle-unpaired/summary.txt`). A bare process is 54 MB.
- **Shims needed: two.** `promisify(generateKeyPair)` fails in workerd's `node:crypto` (known from the load test).
  New: workerd says it is Node (`process.versions.node`), so from the second login on, when the library has a routing
  cookie to send, it calls `new WebSocket(url, { headers })`, which workerd's WebSocket does not take. The shim opens
  that socket with `fetch` and an `Upgrade` header; frames and the cookie cross (`out/offline/offline-test.txt`).
  The build also sets `import.meta.url`, which workerd lacks.
- **The store works as calls over the socket.** Creating credentials is 12 store calls. One store method takes a
  function (the pre-key generator): it is answered in turns, so keys are made inside the sandbox and only stored
  outside. A real app would write these methods as statements on its App database: 8 stores, about 60 methods.
- **The guard holds.** With no host approved the library's two dials (`web.whatsapp.com` on 443 and 5222, opened at
  once, first to open wins) are refused with 403 and it retries every 2 s. `node:https`, which the library uses for
  all media, goes out through the same socket.
- **The Listener outlives the call that started it.** The caller's side gave up after 360 s of silence (its own idle
  limit); the Listener went on with its control channel open.
- **Reconnecting is partly the app's.** The library reconnects a dropped socket by itself, but after a close it
  reports, connecting again is left to the app (`wa.ts` does it with a growing wait).

## Still to do, with a person and a phone

Pair by QR code or by the 8-character code; receive and send a text and a picture; stop the process, start it and
see it connect without pairing; memory and CPU during the history sync and while media passes; every host and port
dialled; what a picture sent with no thumbnail tooling looks like; unlink and delete the kept state.
