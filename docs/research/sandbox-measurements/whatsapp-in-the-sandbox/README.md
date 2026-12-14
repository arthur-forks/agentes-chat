# A WhatsApp Web client inside the App sandbox

Throwaway code for the planning of workspace apps. Nothing here is product code and this branch is never merged. The
question: does an unofficial WhatsApp library (zapo-js 1.12.2) work end to end inside the App sandbox, one workerd
process with no network, closed by Landlock and a seccomp filter, whose only way out is a Unix socket to the server?

**State: walked twice with a person and a phone.** Pairing, texts both ways, a picture sent, a history sync, a
restart with no new pairing and the unlinking all worked from inside the confined process, after three shims. Not
walked, and left so by the person: receiving a picture, and a long idle while connected.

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
- `repro-test.sh` with `worker/repro.ts`: three of the library's routines on made-up data, run in Bun and in workerd,
  and where the two answers differ.
- `pair.sh`: the live run. Nothing reaches WhatsApp until the person presses Connect on the page.

Kept out of every file: phone numbers, account ids, names and the text of messages. The library's mailbox stores
(messages, threads, contacts) are off, as they are by default, so no conversation is kept anywhere.

## What the two walks showed

Records: `out/first-walk/`, `out/second-walk/` (`events.log`, `samples.csv`, `results.json`). The device was unlinked
and the kept state deleted at the end of each.

- **Pairing works confined.** A QR code arrives 1.2 s after Connect; once the phone scans it the library closes its
  socket, opens a new one and reports the link open as a new login 1.2 s later. The 8-character code was not tried.
- **Texts cross both ways.** Received in the account's own chat; sent and accepted in 0.5 to 1.6 s.
- **A picture was sent with no thumbnail tooling.** 193 kB, one `POST` to `media-bsb1-1.cdn.whatsapp.net` (a
  regional name the server hands out, so the approved list needs `*.cdn.whatsapp.net`), accepted in 1.3 s on the
  first attempt. The library made no thumbnail and no dimensions and did not complain. On the phone it opens
  whole, 1,280 by 960 as sent (the person sent back what the phone showed and called it good); how its preview
  looked in the chat before opening was not reported.
- **The history sync works, streamed.** 5,658 messages in four batches (one of 4,926 messages, a 779 kB download),
  about 1.2 MB over HTTPS and 0.6 MB over the socket. With the mailbox stores off nothing of it is kept.
- **A killed process comes back with no pairing.** With credentials in the store, the link is open again 0.3 to
  0.7 s after the new process starts (four restarts over the two walks). From this second login on the library sends
  its routing cookie, the case the WebSocket shim is for.
- **Unlinking works.** The server answers the logout with "device removed", the library clears its stores (one
  `clear` per store) and reports the link closed as logged out.
- **Hosts dialled:** `web.whatsapp.com:443` and `web.whatsapp.com:5222` (WebSocket, both opened at once, the first
  to open wins: 443 in seven connections of eight), `mmg.whatsapp.net:443` (`GET`, app state and history),
  `media-bsb1-1.cdn.whatsapp.net:443` (`POST`, the upload). Nothing was refused.
- **Memory and CPU** (the process seen from outside, `samples.csv`):

  | Moment | RSS | Its own | CPU |
  | --- | --- | --- | --- |
  | Loaded, not connected | 120 to 121 MB | 62 to 64 MB | 0.7 ms per 10 s |
  | Pairing | 126 to 132 MB | 60 to 66 MB | 70 ms in all |
  | History sync, 5,658 messages in 27 s | up to 160 MB | up to 93 MB | 1.2 s in all; the 4,926-message batch 0.32 s and no growth |
  | A 193 kB picture sent | +0.8 MB | +0.7 MB | 10 to 20 ms |
  | After a restart, connected, idle for 26 s | 134 MB | 68 MB | about 4 ms per 10 s |

  The last line is too short a sample to be a figure for a connected idle Listener.
- **The store, as calls over the socket:** 97 calls and 0.96 MB in the second walk, 0.35 s in all on the server's
  side. The large ones: the first login's pre-keys (812 keys, one call that takes a function, 149 kB back, 224 ms),
  the app state's collections (156 kB in one call) and a batch of privacy tokens (52 kB).

## Shims needed: three

1. `promisify(generateKeyPair)` fails in workerd's `node:crypto` (known from the load test).
2. workerd says it is Node (`process.versions.node`), so from the second login on, when the library has a routing
   cookie to send, it calls `new WebSocket(url, { headers })`, which workerd's WebSocket does not take. The shim
   opens that socket with `fetch` and an `Upgrade` header; frames and the cookie cross.
3. **`buffer.utf8Write(text, offset)` with no length throws in workerd 1.20261209.1 whenever the offset is past 0**
   (it checks the whole buffer's length where Node takes what is left). protobufjs writes every string of 40
   characters or more this way, so no message with a longer text, address or path could be encoded. Nothing said so
   at load: in the first walk two short texts crossed, while the history sync failed and two received messages
   could not be kept, as warnings with the reason left out of the record. `repro-test.sh` shows the call alone and
   the library's history routine in both runtimes (`out/repro/`); the shim passes the length Node would use, and the
   second walk's history sync and 67-character texts went through.

The build also sets `import.meta.url`, which workerd lacks.

## Other things found

- **It loads and runs confined.** The 5.7 MB bundle starts in about 0.36 s under the tightest rules of the
  confinement measurements (execute on workerd and the system's libraries only, no `/proc`, every socket family but
  Unix refused). Loaded and not connected it sat for 88 minutes without moving
  (`out/idle-unpaired/summary.txt`). A bare process is 54 MB.
- **One store method takes a function** (the pre-key generator): it is answered in turns, so keys are made inside
  the sandbox and only stored outside. A real app would write these methods as statements on its App database: 8
  stores, about 60 methods, 39 of them used in a walk.
- **The guard holds.** With no host approved the library's two dials are refused with 403 and it retries every 2 s.
  `node:https`, which the library uses for all media, goes out through the same socket.
- **The Listener outlives the call that started it.** The caller's side gave up after 360 s of silence (its own idle
  limit); the Listener went on with its control channel open.
- **A socket belongs to the call that opened it.** Another call that uses the Listener's WebSocket gets "Cannot
  perform I/O on behalf of a different request"; a message handed over in memory to the Listener's own call goes
  out (`worker/cross.ts`, `out/cross-call/result.txt`).
- **Reconnecting is partly the app's.** The library reconnects a dropped socket by itself, but after a close it
  reports, connecting again is left to the app (`wa.ts` does it with a growing wait).
- **One warning stays, in both walks and on the same collection:** "snapshot LT-hash verification failed, continuing
  with partial state" for one app-state collection of five, then "remove index mac not found". The hash routine
  gives the same answer in Bun and workerd on made-up data, and the other four collections verify, so this is the
  library or the account's own snapshot, not the sandbox. Not followed further.

## Not walked

- Receiving a picture. Its download is the same `GET` to `mmg.whatsapp.net` and the same decryption the history
  sync used, but no received picture went through `downloadBytes`.
- A long idle while connected, and whether a history sync cut by a restart is sent again (in the second walk the
  restart came at progress 4 of the recent history, and no batch followed in the 30 s before the unlinking).
- Pairing by the 8-character code. Video, audio and documents. Groups.
