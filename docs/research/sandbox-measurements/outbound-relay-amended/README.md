# The outbound message relay as amended: a bound on a service's message, the stopped read's limit, the supervisor's report

A throwaway measurement. Workspace apps are code in a confined workerd process (the App sandbox) with no internet
socket. To reach an outside service over a WebSocket, the socket goes through the supervisor, which copies bytes, to
the server, and the server dials the address the outbound guard (`packages/engine/src/net-guard.ts`) checked and
passes whole messages both ways. An earlier measurement (`../outbound-relay`) tried that path and the design was
amended after it. This one tries the amended design on the five points nothing had measured:

1. a bound on one message from the service: the server must refuse a message over 8 MiB without taking in more than
   16 MiB of it;
2. the time limit on a stopped read: reading the app stops when 2 MiB waits for the service and starts again at
   512 KiB, and a read stopped for 60 s without starting again closes the socket with 1013 `too_slow`;
3. the supervisor's report: it tells the server when an app's process ends, and the server closes that process's
   sockets;
4. closings that wait: at a closing of its own the server stops both directions, delivers what already waits for the
   app for up to 10 s, and then closes with the listed code;
5. a service that closes while the relay is not reading it.

Nothing here is product code, and nothing was sent to a real service. Every outside service is a stand-in on a Docker
network that leads nowhere.

State: done on x86_64, Bun 1.4.4 (the product's image) and, for point 1, Bun 1.5.0 as well. The machine was shared
with other measurements running at the same time (12 CPUs, load average 5 to 22 while this ran), so the times are
not a quiet machine's. Memory was capped at 1 GB for the relay, 1.5 GB for the sandbox and 2 GB for a process alone
against the hostile service, and the heavy parts ran one at a time.

## The word on each point

**1. A bound on a service's message: the requirement stands, and it can be met two ways. What the design says of
Bun's client is true of one of its three clients only.** Bun's native WebSocket client already has a limit on one
message, checked when a frame's header arrives and summed across fragments. The global `WebSocket` never sets it
(it stays at 128 MiB); Bun's built-in `ws` module sets it from `maxPayload`. So:

- Bun's global `WebSocket`, as the relay uses today, in 1.4.4 and in 1.5.0: no option. One frame of 128 MiB costs
  270 MB; fragments that never end are never refused and 179 to 203 MB stays held; fifty such sockets killed a
  relay capped at 1 GB in under a second and a process capped at 2 GB in 2 to 4 s. It does not meet the requirement.
- Bun's `ws` module with `maxPayload: 8 MiB`, no frame code of ours: a frame over the limit is refused in 0.06 s
  at under 2 MB; fifty at once cost 8 to 9 MB in all. Through the whole path the relay's memory did not move (96 MB
  before, 96 MB at most) and the app read 1009 `message_too_big`.
- A socket of the relay's own (`ownsocket.ts`, 206 lines, `Bun.connect` with TLS and frames read header by header):
  the same, refused in 0.06 s at under 1 MB with nothing of the message read, fifty for 6 to 8 MB, the relay's
  memory 90 MB before and after.

Either of the last two meets the requirement, in both Bun versions, with a client certificate working, the name in
TLS checked, and the earlier 225 s of traffic back whole (78 of 78 messages). What neither can refuse is a message
inside the limit that is not finished: a service can make the relay hold up to 8 MiB a socket for as long as it
likes, 14 to 18 MB of memory each (0.43 to 0.56 GB for fifty). That is the worst one socket can cost under either
way, and it has no time limit in the design.

**2. The stopped read's 60 s: it stands with a change.** As written it does not close the service the question
named, one reading 160 KiB a second while 8 MiB messages are sent: the longest stop was 52 to 53 s, so 7 to 8 s to
spare, and by arithmetic the worst case is 61 s. It does close a service reading 100 KiB a second (82 to 87 s in,
with one of three messages delivered) and one that stops reading for 75 s (61 s in). Both were still honest. The
change that kept the number: count the 60 s against progress, not against the stop. Closing after 60 s in which the
service took less than 512 KiB let 100 and 64 KiB a second through with 8 MiB messages, and still closed a service
reading 4 KiB a second (84 s in) and the one that stopped for 75 s. Without that change the number that passes
8 MiB messages at 100 KiB a second is 90 s or more (the stop measured 87 s), so 120 s.

**3. The supervisor's report: it stands as written.** With the report the relay dropped the dead app's side 10 to
36 ms after the kill and the service's side 1.0 s after (the grace), whatever the service's speed. Without it the
same took 5.7 and 10.2 s with a service reading 2 MiB a second and 31 and 35 s with one reading 200 KiB a second.
Another app's socket on the same relay stayed open, and a new process was up in about 30 ms.

**4. Closings that wait: it stands with two changes and one thing to say out loud.** After the stop nothing more
crossed, in either direction, in every try. An app that empties its queue within the 10 s read the listed code and
every message the relay had taken: 4403, 1012, 1013 and 1009 from the service, 6 of 6 each, on both ways. What does
not hold as written:

- The app's own message over the limit is not a closing that waits. Bun refuses it and ends that socket at once.
  With nothing waiting the app read 1009 with Bun's own words; with messages waiting for it the app read 1006 and
  lost them (2 of 12 tries, 5 and 7 messages). Code cannot be promised the 1009 there.
- A restart whose shutdown time is shorter than the wait: the process is gone with the queue unsent, and the app read
  1006, not 1012, and lost 0.5 to 3 MiB (5 of 5 tries each at 5 s and 2 s). Cutting the wait to end before the shutdown
  changes nothing for that app. The wait and its grace need 11 s inside the server's shutdown; the product's own
  times (20 s for runs, 40 s for the container) leave room, Docker's default of 10 s does not.
- To say out loud: an app that does not come back within the 10 s and the 1 s of grace reads 1006, not the listed
  code, and loses what was left (6 of 6 tries with an app busy for 20 s).

**5. A service that closes while it is not being read: it stands as written, with nothing to add.** Unlike the dead
app, nothing is missed: the service's last messages and its close frame wait in order in the connection, and the
relay reads them when it reads again. All 40 messages and 1000 "bye" reached the app in every try where the service
waited for its answer. The cost is time, which is the app's: the relay heard the close 1.1 to 1.6 s after with a
slow app and 7.7 to 7.8 s after with an app stopped for 6 s, and the service waited that long for its answering
close frame. A service that gives up and cuts first loses whatever it had not yet sent, and the app then reads 1006
where the service meant 1000.

## What one socket of a hostile service can cost the server

| The way toward the service | One socket, at worst | Fifty at once |
| --- | --- | --- |
| Bun's global `WebSocket` (today) | 270 MB for one 128 MiB frame; 179 to 203 MB held by fragments that never finish | the relay (1 GB) and a process alone (2 GB) were killed |
| Bun's `ws` module, `maxPayload` 8 MiB | 15 to 18 MB: an unfinished message of up to 8 MiB, held as long as the service keeps silent | 0.43 to 0.46 GB held; over the limit: 8 to 9 MB |
| the relay's own socket | 15 to 18 MB, the same unfinished message | 0.50 to 0.56 GB held; over the limit: 6 to 8 MB |

A socket that only waits costs nothing like this: the earlier measurement put a silent socket at about 16 KiB in
the server.

## How to run it

```sh
(cd deps && bun install --ignore-scripts)        # workerd 1.20261209.1; nothing of it runs at install
mkdir -p bin && gcc -static -O2 -o bin/cage-x86_64 c/cage.c   # the confinement launcher (needs a static libc)
./run.sh                                         # every part, about an hour; removes its containers at the end
ONLY=report,mirror ./run.sh                      # parts: ways,frames,cert,traffic,slow,report,closings,restart,mirror
WAYS=own ONLY=closings ./run.sh                  # one way toward the service: own, ws, global
./up.sh services && ./direct.sh; ./down.sh       # the three ways alone against the hostile service (point 1)
BUN=/bun-newest/bun-linux-x64/bun ./direct.sh    # the same under a Bun unpacked into bun-newest/ (1.5.0 here)
```

The raw output is in `out/`: one file per part (`x86_64-<part>.txt`), since the parts were run one at a time and not
as one `./run.sh`; the closings ran one way at a time, and `x86_64-slow-more.txt` holds two batches added to the slow
part after its first run (`SLOW=edge,progress`). Beside them `direct-bun-<version>.txt`, `paused.txt` (`paused.ts`,
run in the relay's container) and `machine.txt`. The image here was a local build of the product's
(`IMAGE=agentes:fork-local`), with Bun 1.4.4 in it. Certificates and keys are made by the image's own `openssl` at
the first run into `certs/`, which is not committed; nor are `bin/`, `bun-newest/` and `deps/node_modules/`. Bun
1.5.0 was the newest release when this ran; its `bun-linux-x64.zip` was checked against the release's
`SHASUMS256.txt`.

Three containers of the product's image, on two Docker networks marked internal:

- `wf67-up`, the outside services (`service.ts`), at `44.67.67.10`, an address the guard counts as public, under
  made-up names ending in `.relay.example`: an echo and a flood on Bun's own server; and, written by hand over TLS
  so that they can do what a library would not, a reader that takes bytes at a set rate and can stop for a while, a
  service that demands a client certificate, a hostile service, and a "closer" in a process of its own that sends
  its messages and then closes one of five ways.
- `wf67-srv`, the server's side (`server.ts`): the relay as amended, with the repository's own `net-guard.ts`
  deciding the address, on three ports that differ only in the client toward the service (`ups.ts`): Bun's global
  `WebSocket`, Bun's `ws` module, and `ownsocket.ts`. It runs in a loop, so a restart or a kill brings a new one.
  `measure.ts` runs beside it as a process of its own, so the relay's memory is the relay's alone.
- `wf67-box`, the App sandbox (`supervisor.ts`): a supervisor that copies bytes and four workerd processes, each
  started through the confinement launcher of the earlier confinement measurement (`c/cage.c`: Landlock and the
  strict seccomp filter) with a Unix socket as its only way out. The supervisor posts a report to the relay when a
  workerd process ends, with the ports that process's connections came from.

Memory is a process's resident size and its peak, read from `/proc`. "MiB" counts bytes of messages; "MB" is memory.

## 1. A bound on a service's message

### What Bun has

Read from Bun's source at the tags `bun-v1.4.4` and `bun-v1.5.0` (github.com/oven-sh/bun):

- The native client keeps `max_payload_length` in its options ("Max size of one message in bytes, after reassembly
  and decompression. 0 = no limit", default `128 * 1024 * 1024`) and checks it in `validate_payload_length`, whose
  comment reads "Reject an invalid payload length as soon as it's known, before the masking key and payload arrive".
  The check adds what is already buffered of a fragmented message. 1.4.4: `src/http_jsc/websocket_client.rs`; 1.5.0:
  `src/runtime/webcore/websocket/websocket_client.rs`.
- The global `WebSocket` constructor never fills that field. In 1.4.4 the only reader of an option for it is
  `convertConnectedOptionsForWs` in `src/jsc/bindings/webcore/JSWebSocket.cpp`, which serves the `ws` module; in
  1.5.0 the constructor's options take `ConnectedOptions::default()` (`options.rs`) and only `for_ws.rs` takes
  `max_payload`. Bun's documentation lists `headers`, `protocols`, `tls`, `proxy` and `perMessageDeflate` for the
  constructor, and no limit.
- The built-in `ws` module (`src/js/thirdparty/ws.ts`, "ported from ws 8.22.0 ... Framing ... is native") passes
  its `maxPayload` option, 100 MiB by default, to that same native client.

So a change upstream for the global `WebSocket` would be small: read one more option in the constructor and put it
in a field that exists, in front of a check that exists. Until then the limit is reachable today through
`import WebSocket from "ws"` with `maxPayload`, which in Bun is Bun's own code and not the npm package.

### The three ways alone, one process each (`direct.sh`)

One process, nothing but the client, against the hostile service. "Cost" is the peak of resident memory over the
process before the socket opened (28 to 31 MB). Bun 1.4.4 first, 1.5.0 after the slash where it differs.
`out/direct-bun-1.4.4.txt` and `out/direct-bun-1.5.0.txt` hold every row.

| What the hostile service sends | Bun's global `WebSocket` | Bun's `ws` module, `maxPayload` 8 MiB | the relay's own socket |
| --- | --- | --- | --- |
| one frame of exactly 8 MiB | handed up whole; 25.6 / 24.8 MB | whole; 24.1 / 24.0 MB | whole; 18.8 / 17.1 MB |
| one frame of 8 MiB and one byte | taken whole, then the caller refuses; 25.3 / 24.2 MB | refused in 54 ms; 1.0 / 1.5 MB | refused in 53 ms with nothing of it read; 0.5 / 0.3 MB |
| one frame that says 128 MiB | taken whole in 0.4 / 0.3 s; 270 MB | refused in 54 ms; 1.5 / 1.6 MB | refused in 53 / 60 ms; 0.5 / 0.3 MB |
| one frame that says 2^53 - 1 bytes | Bun cuts by itself (1006) | refused; 1.6 MB | refused; 0.5 MB |
| 64 KiB fragments that never end | never refused; 179 / 203 MB held when all 128 MiB were in | refused in 0.08 s, 8 MiB in; 18.0 / 17.5 MB | refused in 0.07 s after 8.1 / 8.2 MiB were read; 17.8 / 14.7 MB |
| a frame of 8 MiB less its last byte, then silence | held; 17.3 / 17.0 MB | held; 15.4 / 16.7 MB | held; 17.4 / 17.8 MB |
| the same in fragments | held; 17.2 / 15.8 MB | held; 17.2 / 16.0 MB | held; 17.5 / 17.0 MB |
| 160,000 pings of 125 bytes | all answered; 4.3 MB; 1.1 / 1.4 s of CPU | all answered; 13.8 / 16.0 MB; 1.1 / 1.4 s | all answered; 32.4 / 30.2 MB; 2.2 / 2.5 s |
| fifty frames of 8 MiB and one byte | all taken; 489 / 486 MB | all refused within 0.7 / 0.6 s; 7.6 / 8.4 MB | all refused within 0.3 s; 6.2 / 7.1 MB |
| fifty frames that say 128 MiB | **killed by the 2 GB cap** in 4 / 3 s | all refused within 3.6 / 1.1 s; 7.7 / 8.8 MB | all refused within 0.3 s; 6.2 / 8.2 MB |
| fifty of fragments that never end | **killed by the 2 GB cap** in 4 / 2 s | all refused within 8.9 / 3.1 s; 232 / 300 MB | all refused within 1.3 / 1.4 s; 300 / 444 MB |
| fifty of 8 MiB less a byte, held 10 s | 430 / 441 MB | 434 / 442 MB | 498 / 561 MB |

Where a message was refused the service read close frame 1009. The other protocol errors (a reserved bit, a masked
frame, a ping of 126 bytes, a close frame of one byte, a continuation of nothing, a text that is not UTF-8) ended
all three ways with 1002 or 1007 at the service, in about 54 ms and under 1 MB.

### Through the whole path (`out/x86_64-ways.txt`)

App code in workerd, the supervisor, the relay capped at 1 GB, the service. The relay's memory is before, then its
peak.

| What the service sends | Bun's global `WebSocket` | Bun's `ws` module | the relay's own socket |
| --- | --- | --- | --- |
| a message of exactly 8 MiB | whole; 96 to 127 MB | whole; 95 to 128 MB | whole; 88 to 116 MB |
| 8 MiB and one byte | 1009 `message_too_big`, checked after it all arrived; 96 to 128 MB | 1009 `message_too_big`; 96 to 96 MB | 1009 `message_too_big`; 90 to 90 MB |
| 64 MiB | 1009; 96 to 264 MB | 1009; 96 to 96 MB | 1009; 90 to 90 MB |
| hostile: one frame that says 128 MiB | 1009 after taking all 128 MiB; 96 to 364 MB | 1009 in 0.1 s; 96 to 96 MB | 1009 in 0.1 s; 90 to 90 MB, 0.0 MiB read |
| hostile: 64 KiB fragments that never end | never refused, still open after 20 s; 96 to 326 MB | 1009 in 0.1 s; 96 to 112 MB | 1009 in 0.2 s; 90 to 106 MB, 8.1 MiB read |
| hostile: 8 MiB less its last byte, then silence | held; 95 to 111 MB | held; 96 to 112 MB | held; 91 to 105 MB |
| fifty frames of 8 MiB and one byte | 50 x 1009; 95 to 609 MB | 50 x 1009; 95 to 97 MB | 50 x 1009; 90 to 90 MB |
| fifty of 8 MiB less a byte, held 10 s | 95 to 517 MB | 96 to 552 MB, 517 MB while held | 90 to 612 MB, 514 MB while held |
| fifty of fragments that never end | **the relay was killed** 0.9 s in | 50 x 1009; 96 to 330 MB | 50 x 1009; 94 to 461 MB |
| fifty frames that say 128 MiB | **the relay was killed** 0.8 s in | 50 x 1009; 93 to 95 MB | 50 x 1009; 90 to 93 MB |

When the relay was killed, every socket on it ended: the fifty apps read 1006, and so would every other workspace's.
With either bounded way the service read close frame 1009 and the app read 1009 `message_too_big`, clean, followed
by an `error` event. With the global client the service read 1001, since the relay closed after the fact.

### What the frame code covers (`out/x86_64-frames.txt`, and the `polite` rows of `direct.sh`)

`ownsocket.ts` is 206 lines (186 without comments and blank lines; they are long lines, 16 kB in all). It does the
opening handshake by hand and RFC 6455 framing for a client. Each of these was tried, alone and through the whole
path, and the `ws` module gave the same answer in every row:

| Tried | The relay's own socket |
| --- | --- |
| TLS to the checked address with the service's name | the service saw the name in TLS and `Host`; a name not on its certificate fails as `tls` |
| no compression | no extension is offered; an extension answered all the same fails as `protocol` |
| a wrong `Sec-WebSocket-Accept`; a status other than 101; a redirect; no answer in 8 s | `protocol`; `status` with the number; `redirected` with the number; `no_answer` |
| sub-protocols | the service's choice comes back; none answered when some were offered, or one not offered, fails as `protocol` |
| a text in three fragments with a ping in the middle | joined; the ping answered with one pong; the app got the text |
| text, 70,000 bytes, 8 MiB and an empty message echoed | back whole; what it sends is masked with four fresh random bytes a frame |
| 160,000 pings in a row | all answered; 30 to 32 MB and 2.2 to 2.5 s of CPU, against 14 to 16 MB and 1.1 to 1.4 s for the `ws` module |
| the close handshake, started by either side | code and reason cross both ways; clean |
| a reserved bit, a masked frame, a ping of 126 bytes, a close frame of one byte, a continuation of nothing | refused with 1002; the app's side is cut (1006) |
| a text that is not UTF-8 | refused with 1007 |
| a frame over the limit, in one piece or in fragments | refused with 1009 at the header |

What it does not cover: compression (never offered, so never needed); a proxy; HTTP/2; an interim `1xx` answer
before the 101; cookies and redirects (a redirect is a refusal by design); pings of its own on a silent socket; an
address written as IPv6 (untried); a time limit on a message that never finishes. Masking an 8 MiB message took 11
to 39 ms of the relay's thread on this loaded machine, against 3 to 11 ms for Bun's clients to send the same. A
fragmented message is joined at its end, so for a moment it is held twice (15 to 18 MB for 8 MiB). It is also code
that reads hostile bytes, which is the kind that needs its own tests and its own reviews for as long as it lives.

Where the `ws` module differs from it, all measured:

- After it refuses a message it goes on reading and throwing away what the service sends until the connection is
  cut. Fifty sockets declaring 128 MiB cost 6 to 9 MB of memory either way, but under the `ws` module the services
  had written 1.1 to 2.1 GiB to them before the end, the last refusal came 1.1 to 3.6 s in and the thread spent 0.6
  to 1.5 s of CPU; under the own socket 0.14 to 0.17 GiB, 0.3 s and 0.06 s. A relay on the `ws` module should cut a
  refused socket at once and not after the grace.
- Its stop is not exact on a socket read alone: in `paused.ts`, asked to stop after the first message, it handed
  over all 40 messages (10 MiB) within 0.5 s in 7 of 10 rows, since its read had already taken them. In the relay,
  which stops when 2 MiB waits for the app, it held like the others: 2.0 to 2.8 MiB waiting at most with an app
  stopped for 4 s, nothing dropped.
- Why a handshake failed comes as an error's text, which the relay has to sort into `tls`, `status`, `protocol` and
  `no_answer` by its words (`sortOut` in `ups.ts`). The own socket knows which it was.

### A client certificate, and the earlier traffic (`out/x86_64-cert.txt`, `out/x86_64-traffic.txt`)

The same on all three ways. With the account's certificate the service read its subject and issuer and a message
echoed. With none, or with one from an authority the service does not know, the opening failed with 502
`handshake_failed` (`tls` or `no_answer`, as the service's refusal reached the client). 22 s of traffic over the
certificate service, with its 8 MiB message: 26 of 26 back whole.

The earlier traffic, 225 s on four sockets at once (40 s of messages with one of 8 MiB, 150 s of silence, 30 s of
messages): 78 of 78 back whole on each, none unexpected, none missing, still open after the silence, echo time
1 ms at the median. The relay: 90 MB before, 157 MB in the silence, 228 MB at most, 91 MB after.

## 2. The stopped read's time limit (`out/x86_64-slow.txt`, `out/x86_64-slow-more.txt`)

An app sends at once; the service takes bytes at a set rate. A stop begins when more than 2 MiB waits for the
service and ends when 512 KiB does. With no limit set, on the relay's own socket:

| The app sends, the service reads | The longest stop | Stopped in all | All arrived in |
| --- | --- | --- | --- |
| 3 messages of 8 MiB, 1 MiB a second | 8.2 s | 21.0 s | 24.1 s |
| 3 of 8 MiB, 320 KiB a second | 25.8 s | 67.4 s | 76.8 s |
| 3 of 8 MiB, 160 KiB a second | 51.7 s | 133.1 s | 152.8 s |
| 3 of 8 MiB, 100 KiB a second | 86.9 s | 179.9 s | 241.5 s |
| 24 of 1 MiB, 160 KiB a second | 19.4 s | 127.3 s | 152.4 s |
| 12 of 1 MiB, 64 KiB a second | 46.8 s | 122.7 s | 190.4 s |
| 200 of 64 KiB, 64 KiB a second | 34.2 s | 132.8 s | 197.5 s |
| 40 of 1 MiB, 2 MiB a second, and the service stops for 45 s after 4 MiB | 45.5 s | 46.9 s | 47.1 s |
| the same, stopping for 75 s | 75.8 s | 76.9 s | 77.2 s |

A stop lasts what waits, less 512 KiB, divided by the service's speed. What waits is at most 2 MiB and one message
(8.1 to 9.9 MiB seen with 8 MiB messages, 2.5 to 3.0 MiB with messages of 1 MiB or less), less whatever the two
computers' network buffers have taken (2 to 10 MiB here, on one machine). So under 60 s a service must take, at
worst, 9.5 MiB in a minute when 8 MiB messages are sent (162 KiB a second), 2.5 MiB when they are 1 MiB (43 KiB a
second), and 1.5 MiB when they are small (26 KiB a second).

With the 60 s as written, both bounded ways:

| | The relay's own socket | Bun's `ws` module |
| --- | --- | --- |
| 3 of 8 MiB, 160 KiB a second | not closed; longest stop 51.6 s | not closed; 52.6 s |
| one of 8 MiB behind 24 to 72 messages of 64 KiB, 160 KiB a second (4 sockets) | not closed; 8.0 to 26.1 s | |
| 3 of 8 MiB, 100 KiB a second | closed 81.6 s in, 1 of 3 delivered | closed 86.6 s in, 1 of 3 |
| 24 of 1 MiB at 160 KiB a second; 12 of 1 MiB at 64 KiB a second | not closed; 19.3 s and 47.7 s | |
| the service stops for 45 s | not closed; 45.1 s | |
| the service stops for 75 s | closed 61.2 s in, 4 of 40 delivered | closed 61.7 s in, 4 of 40 |

At each close the app read 1013 `too_slow`, clean. The service read no close frame: the 1001 was behind megabytes it
had not taken, and the cut came after the 1 s of grace, as the design says it would.

The other rule, 60 s in which the service took less than 512 KiB of what waits (`tooSlowRule=progress` in
`server.ts`), on the relay's own socket unless said:

| | |
| --- | --- |
| 2 messages of 8 MiB, 100 KiB a second | not closed; all in 159 s; longest stop 81.9 s (`ws` module: 69.2 s) |
| 1 of 8 MiB, 64 KiB a second | not closed; all in 126 s; one stop of 78.6 s |
| 1 of 8 MiB, 16 KiB a second | not closed in the 172 s it was watched, still going |
| 1 of 8 MiB, 4 KiB a second | closed 84.1 s in |
| the service stops for 75 s | closed 61.5 s in |

Its floor is 512 KiB a minute, 8.5 KiB a second. A service slower than that, or silent for a minute while megabytes
wait, is closed under either rule; no number can tell a service that pauses for 75 s from one that is gone except a
number above 75. While a read is stopped the relay holds the 2 MiB and one message and the rest waits in the app's
own process, so a longer limit costs the server little: the batches of six to nine stopped sockets peaked the
relay at 216 to 261 MB.

## 3. The supervisor's report (`out/x86_64-report.txt`)

An app sends 100 MiB at a slow service, so the relay is not reading the app's side, and the app's process is killed.
Times are after the kill.

| | The supervisor saw it end | The relay's side of the app closed | The service's side closed |
| --- | --- | --- | --- |
| no report, the service reading 2 MiB a second | 10 to 13 ms | 5.7 s (own socket), 10.2 s (`ws` module) | 1 s after that |
| no report, 200 KiB a second | 10 to 12 ms | 31.4 s, 35.3 s | 1 s after that |
| with the report, 2 MiB a second | 10 to 12 ms | 11 to 12 ms | 1.01 s |
| with the report, 200 KiB a second | 11 ms | 11 ms | 1.01 s |
| with the report, a service that reads nothing | 9 to 13 ms | 10 to 14 ms | 1.01 s |
| with the report, the process killed by the memory watch at 400 MiB (own socket only) | 36 ms | 36 ms | 1.04 s |

One run on each of the two bounded ways. (An earlier run of the same rows, not kept because one of its lines was
worded wrongly, gave 3.5 and 2.4 s, and 23.5 and 31.7 s, without the report.) Without the report the relay learns of
the death only when it reads the app's side again, which is when the service has taken what waited. With it the
relay had the report in the same millisecond the supervisor saw the process end, dropped the app's side and sent it
nothing, and gave the service 1001 behind what waited, the grace, and a cut. No service read that 1001 in these
rows: more than a second's worth waited ahead of it. The own socket's cut reached the service as a reset at once;
the `ws` module's had not reached a slow service 0.4 s later.

A quiet socket of another app's process on the same relay stayed open through each kill until its own code closed
it. A new process was up in 26 to 52 ms and its first socket echoed. The supervisor here names the dead process's
sockets by the ports its connections came from; the product will name them its own way.

## 4. Closings that wait (`out/x86_64-closings-own.txt`, `-ws.txt`, `out/x86_64-restart.txt`)

### Nothing more crosses after the stop

| | The relay's own socket | Bun's `ws` module |
| --- | --- | --- |
| a fast service toward a slow app, then 4403 `host_removed` | 345 taken, 345 delivered in order, then 4403 in 0.39 s; 0 more reached the relay; the service read 1001 in 1 ms | 358 taken, 358 delivered, 4403 in 0.33 s; 0 more; 1001 in 1 ms |
| a fast app toward a slow service, then 4403 | the app read 4403 at once; 0 more from the app; the service ended with 3 whole messages and a cut 1.0 s after | the same; the service had not read as far as the end 2.5 s after |

In all the tries below, too, the counts of what arrived after the stop stayed at zero.

### What the app reads, with messages waiting for it

The service pours 40 messages of 1 MiB and the app's code holds its thread, so the relay takes about 6 and stops
reading the service. Then the closing. 6 tries a row, each way; "all" means every message the relay had taken.

| The closing | App busy about 2.5 s | App busy about 6 s |
| --- | --- | --- |
| a removed host, 4403 `host_removed` | 4403 and all, 12 of 12; read 1.6 to 2.5 s after the order | 4403 and all, 12 of 12; 4.8 to 6.9 s after |
| a restart ordered by hand, 1012 `restarting` | 1012 and all, 12 of 12 | 1012 and all, 12 of 12 |
| too slow ordered by hand, 1013 `too_slow` | 1013 and all, 12 of 12 | 1013 and all, 12 of 12 |
| a call that ended, 1001 `call_ended`, which does not wait | 1001 and all 7 times; 1006 with 2 to 3 messages lost 5 times | 1006 with 1 to 3 messages lost, 12 of 12 |

| With a slow app (about 0.1 s a message) | The relay's own socket | Bun's `ws` module |
| --- | --- | --- |
| a message over the limit from the service, behind others | 1009 and all, 6 of 6; 0.3 to 2.0 MiB waited and took 0.1 to 0.3 s | 1009 and all, 6 of 6; 0.1 to 2.8 MiB, 0.1 to 0.3 s |
| the app's own message over the limit, which Bun refuses | 1009 "Received too big message" 4 times; 1006 with 5 and 7 messages lost twice | 1009 "Received too big message" 6 times |
| an app busy for about 20 s, a removed host | 1006 with 1 to 3 messages lost, 3 of 3; the wait ran its 10 s with 0.9 to 3.0 MiB left | the same, 3 of 3 |

The rule under all of it, which the earlier measurement met and this one leans on: Bun's server socket loses a close
that has messages queued ahead of it. So the wait is what makes the code arrive, and where there is no wait, or the
wait runs out, the app reads 1006. The two cases where that matters to what code is promised are the ones named at
the top: the app's own message over the limit (Bun closes there, not the relay, and the relay's side of it reads
1006 with Bun's words as its reason), and an app that stays busy past the wait.

### A restart for real

SIGTERM to the relay, which closes every socket with 1012 and is gone when its sockets are closed or its shutdown
time is over. 3 tries on the own socket, 2 on the `ws` module, a row.

| Shutdown time | The wait | App busy | What the app read |
| --- | --- | --- | --- |
| 15 s | 10 s | about 6 s | 1012 and all, 5 of 5; the relay was gone 4.1 to 5.3 s after the signal |
| 5 s | cut to 4.5 s | about 2.5 s | 1012 and all, 5 of 5; gone 1.6 to 1.8 s after |
| 5 s | cut to 4.5 s | about 6 s | 1006 with 0.7 to 2.9 MiB lost, 5 of 5; gone 4.5 s after |
| 5 s | left at 10 s | about 6 s | 1012 and all 4 times (the app came back 4.7 to 4.9 s after); 1006 once, when the process ended first |
| 2 s | cut to 1.5 s | about 2.5 s | 1006 with 0.5 to 3.0 MiB lost, 5 of 5 |

A new relay was up after each and a new socket through it echoed. Cutting the wait buys an orderly exit and nothing
for the app; leaving it at 10 s let one more app through in the last half second.

## 5. A service that closes while the relay is not reading it (`out/x86_64-mirror.txt`, `out/paused.txt`)

The service sends 40 messages of 256 KiB to a slow app, so about 2 MiB waits for the app and the relay has stopped
reading the service with 21 to 31 of the 40 taken (all 40 in one row). Then, a second in, the service acts. One run
on each bounded way, the `ws` module first where the two differ; times are after the service acted.

| The service | The relay heard it | The app got | The app read |
| --- | --- | --- | --- |
| sends a close frame (1000 "bye") and waits | 1.1 to 1.6 s | 40 of 40 | 1000 "bye", clean; the service had its answer when the relay heard |
| ends the connection with no close frame | 1.2 to 1.4 s | 40 of 40 | 1006 |
| is killed | 1.5 s | 40 of 40 | 1006 |
| drops the connection (a reset) | 1 ms (`ws` module), 0.3 s (own socket) | 34 and 33 of 40 | 1006 |
| a close frame, with the app's process stopped for 6 s | 7.7 to 7.8 s | 40 of 40 | 1000 "bye", clean |
| the same, and the service ends the connection 2 s after, having had no answer | 6.8 s, 6.3 s | 40 and 35 of 40 | 1000 "bye" and 1006 |
| the same, and the service drops the connection 2 s after | 2.0 s, 5.4 s | 32 and 23 of 40 | 1006 |

Everything came in order every time. The relay hears a service's close when it reads again and not before, so the
service waits for its answer as long as the app is slow. What gets lost is lost on the service's side or on the
wire: a service that ends its connection while its own messages are still unsent throws them away with its close
frame, and a reset also throws away what had arrived and was not yet read. `paused.ts` shows the same on a socket
alone under both Bun versions: stopped for 3 s, the own socket got 40 of 40 and the close when the service waited or
only ended its side, 19 to 22 of 40 when it gave up after 2 s, and 2 to 5 when it reset.

Whether the relay lets the app's queue empty before it passes a service's close on made no difference where it was
tried (6 messages of 1 MiB and a close frame at once, to an app busy for 2.5 s: 1000 and all, 6 of 6, each way,
with the wait and without). The relay only reads the close once the queue is down to 512 KiB, and by then it had
drained.

There is no limit of its own on this side: an app that is alive and never reads keeps the socket, 2 MiB at the
relay and the service's unanswered close, until its call ends.

## What contradicts the design as written

1. "Today Bun's client takes up to 128 MiB first": the global `WebSocket` does. Bun's `ws` module bounds a message
   at the frame's header with an option, on the same native client.
2. "From the app: Bun refuses it ... Code is promised the 1009": only when nothing waits for the app. Bun ends the
   socket at once, so a message over the limit from the app is not among the closings that wait, and with messages
   queued for it the app read 1006 and lost them.
3. "delivers what already waits for the app for up to 10 s, and then closes with the listed code": the listed code
   arrives only if the app comes back within the 10 s and the grace. After that it is 1006.
4. "a restart (within the server's own shutdown time)": the words hold; what they need is 11 s inside that time.
5. "A read stopped for 60 s without starting again": it closes services that are slow and still taking bytes
   (100 KiB a second with 8 MiB messages), and passes the 160 KiB a second case with 7 to 8 s to spare.

## What was not measured

- arm64, and any kernel but Linux 7.3.7. One machine, shared, loaded.
- A real outside service and a real network. Services were stand-ins on the same machine, where network buffers of
  2 to 10 MiB count as bytes the service took; over a real network the stops of point 2 would differ by that much.
- IPv6, a proxy, and a service that speaks HTTP/2.
- Bun's global `WebSocket` with a limit, since it has no option for one; the change upstream was read, not built.
- Bun 1.5.0 through the whole path. Alone, each of the three ways gave 1.4.4's answers under it.
- A time limit on a message that never finishes, and a cap on sockets to one host, which are what would bound the
  14 to 18 MB a socket that either way leaves.
- More than fifty hostile sockets, and hostile sockets together with honest traffic on the same relay.
- How many messages Bun's server socket loses behind a close in general; only that the wait avoids it.
- Why the app's busy loop ran six times faster in one workerd process than in another. The loop is timed in the app
  before each use, and each row says how long the queue really took.
- The product's server. The relay here is 230 lines with handles to turn; the outbound guard is the only product
  code in the path.
