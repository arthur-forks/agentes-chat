# The outbound message relay, with workerd and the supervisor in between

A throwaway measurement. Workspace apps are code that runs in a confined workerd process (the App sandbox) with no
internet socket. The design under test lets that code open a WebSocket to an outside service all the same: the socket
reaches the server through the supervisor over a Unix socket, and the server dials the checked address with Bun's own
`WebSocket` after the outbound guard (`packages/engine/src/net-guard.ts`), passing whole messages both ways under three
caps. An earlier measurement (`../outbound-guard`) tried the server's half alone. This one puts every piece in the
path: app code in a confined workerd, a supervisor, the relay, and made-up services on a network that leads nowhere.
Nothing here is product code, and nothing was sent to a real service.

State: done on x86_64, on a machine shared with other measurements and unrelated services (12 CPUs, load average
about 5 when it started), so the times are not a quiet machine's. Memory stayed far under the 3 GB this was allowed
(the relay's highest was 386 MB), so nothing was scaled down.

## The word on each starting number

**One message at most 8 MiB: keep it.** Exactly 8 MiB passes both ways and one byte more closes the socket with 1009.
Two things about how it is enforced are not what the design says:

- From the app, Bun refuses the message itself (`maxPayloadLength`) before taking it in, at no memory cost, but with
  its own reason: code reads 1009 **"Received too big message"**, not `message_too_big`. The listed word costs
  memory: the relay must let Bun take more than 8 MiB and check for itself (85 MB to 194 MB for one 40 MiB message).
  Document Bun's reason, or accept that cost up to a second, larger limit.
- From the service, Bun's client has no limit to set. It takes a whole message of up to 128 MiB before the relay can
  refuse it: 85 MB to 226 MB for 64 MiB, to 294 MB for 100 MiB, to 386 MB for 128 MiB, each on one socket. Past
  128 MiB Bun's client closes by itself, and then the app reads 1006, not 1009, and the service reads 1009, not 1001.
  So 8 MiB is the rule code sees, and about 300 MB is what one socket of a hostile service can cost the server for a
  moment.

**Stop reading from the service at 2 MiB waiting for the app, start again at 512 KiB: keep both.** With a slow app
nothing was dropped and nothing closed. The most that ever waited was the 2 MiB plus one message (2.3 to 2.9 MiB with
1 MiB messages, 7.9 to 8.5 MiB with 8 MiB ones), which stays under the 16 MiB past which Bun drops what a socket is
sent. The relay's memory rose 16 to 23 MB over its 84 MB (47 to 49 MB with 8 MiB messages). The service saw only
its own socket full.

**Close as too slow at 16 MiB waiting for the service: it works as written, but hold the app back instead.** As
written, an app that pushes 100 MiB at a slow service reads 1013 `too_slow` about 0.1 s later, after the relay took
17 MiB and 55 MB of memory. It does not close an app that is merely bursty toward a fast service (96 MiB in 8 MiB
messages at once: no close, 8.3 MiB waiting at most). The design chose closing because "the app cannot be told to
wait". That is no longer so: Bun 1.4.4's server socket has `pause()` and `resume()`. Held at the same 2 MiB and
512 KiB, all 100 MiB arrived, the relay never held more than 2.9 MiB (17 MB of memory) and the waiting sat in the
app's own process, where the supervisor's memory watch counted it. Holding needs two things closing does not, both
measured below: someone must tell the relay when an app's process dies, and "too slow" becomes a rule of time, not of
bytes. If the app is not held, 16 MiB is a fine number.

**Can the supervisor hold the app back instead of the socket being closed? Yes.** Either the relay stops reading the
app's side and a supervisor that passes bytes carries that to the app with no code of its own, or the supervisor stops
reading the app by itself. Both were tried. The bytes then wait inside workerd, in the app's process: its memory grew
82 to 89 MB for 100 MiB sent at once, and an app that never stopped was killed by the memory watch at 403 MiB of a
400 MiB cap, 2.5 s in. All app code can tell is `bufferedAmount`, a number that stays up and then falls. `send()`
never waits and never throws, and there is no event. An app that sends only while `bufferedAmount` is under 1 MiB
kept its memory flat.

## What changes in the design as chosen

1. The app can be told to wait (above). Closing at 16 MiB is a choice, no longer a necessity.
2. While the relay holds the app back it is not reading the app's side, so it does not hear that side go away. A
   killed app process was noticed 1.5 s later with a service reading 2 MiB a second, and 16 s and 36 s later with one
   ten times slower (5 ms when not held). The supervisor knows at once; it has to tell the server. A call that ends is
   not affected: that is the server's own order, and held or not the app read its close in 1 to 2 ms.
3. A listed close code can be lost. When messages still wait for an app that is busy, Bun's `close()` at once left the
   app with 1006 and without the waiting messages in 4 of 6 tries (app busy 2.5 s) and 6 of 6 (busy 6 s). When the
   relay first waited until nothing was queued for the app, up to 10 s, the app read the listed code and every message
   in 12 of 12.
4. The service's 1001 goes out behind whatever is queued toward it. It arrives if that queue empties within the
   grace (0.9 s in one run). At `too_slow`, and at a closing in the middle of a message to a slow service, it does
   not: the service's side is cut when the grace ends and the service reads no close frame at all.
5. In workerd an `error` event ("Network connection lost.") follows the `close` event at most closings the server or
   the service starts. Code must not treat an error after a close as a second failure.
6. The app's oversize message is refused with Bun's reason, and the service's oversize message is taken whole first
   (above).
7. A redirect cannot name where it pointed. Bun's client says only "Expected 101 status code: 307". Naming the place
   needs a request of the guard's own before or after, or the word alone.
8. The refusal's body is readable only through `fetch` with an `Upgrade` header, and only if the supervisor passes
   bytes. `new WebSocket` shows the status number in an error message and no body. A supervisor that opens its own
   Bun socket to the server loses the body, because Bun's client shows only the status.
9. Opened through `fetch`, `ws.protocol` is empty: the chosen sub-protocol is in the response's
   `sec-websocket-protocol` header. `new WebSocket` can send no headers, so a ticket can ride only in the address.
10. Bun's client refuses a service that answers with no sub-protocol when some were offered ("Missing client
    protocol"). Such a service cannot be opened with sub-protocols offered.
11. Closings and refusals with no row yet: a call that ended and a generation that was retired (this harness sent the
    app 1001 with `call_ended` and `generation_retired`, and answered the next dial 401 with the same word), and a
    service that failed the handshake (TLS, a certificate it refused, an answer other than 101; here 502
    `service_failed`). The status numbers for the listed words are this harness's own choice too.

## How to run it

```sh
(cd deps && bun install --ignore-scripts)        # workerd 1.20261209.1; nothing of it runs at install
mkdir -p bin && gcc -static -O2 -o bin/cage-x86_64 c/cage.c   # the confinement launcher (needs a static libc)
./run.sh                                         # about 19 minutes; removes its containers at the end
ONLY=toservice,held ./run.sh                     # parts: path,toapp,toservice,big,call,codes,refused,handshake,cert,many,burst,held
```

`out/x86_64.txt` is the whole run reported here. `out/x86_64-burst.txt` and `out/x86_64-held.txt` are two parts added
after it and run on their own. `out/machine.txt` says where. Certificates and keys are made by the image's own
`openssl` at the first run into `certs/`, which is not committed.

Three containers of the product's image (Bun 1.4.4), on two Docker networks marked internal:

- `wf57-up`, the outside services (`service.ts`), at `44.57.57.10`, an address the guard counts as public, under
  made-up names ending in `.relay.example`: an echo, a sink, a flood of numbered messages, a reader written by hand
  that reads slowly and records the close frame it gets, a compressing service, and one that demands a client
  certificate.
- `wf57-srv`, the server's side (`server.ts`): the relay, with the repository's own `net-guard.ts` deciding the
  address. `measure.ts` runs beside it as a process of its own, so the relay's memory is the relay's alone.
- `wf57-box`, the App sandbox (`supervisor.ts`): a supervisor and three workerd processes, each started through the
  confinement launcher of the earlier confinement measurement (`c/cage.c`: Landlock and the strict seccomp filter),
  each with one external service, a Unix socket, as its only way out. This container is on the inner network only.

The three apps run the same code (`app.js`) and differ in what stands between them and the relay:

| App | The supervisor | The relay |
| --- | --- | --- |
| "bytes" | joins the app's Unix socket connection to a TCP connection to the server and copies bytes, stopping its reads on one side when it cannot write on the other | as written: Bun refuses over 8 MiB, Bun's 16 MiB limit on a socket's queue |
| "messages" | is a WebSocket server to the app and opens a Bun `WebSocket` to the server, with the same 2 MiB and 512 KiB rule each way | the same |
| "variant" | bytes | Bun takes up to 64 MiB, the relay checks 8 MiB itself, no limit on a socket's queue |

Memory is each process's resident size read from `/proc` every 10 ms. Before anything: relay 89 MB, supervisor 31 MB,
each workerd 57 MB, workerd up in 31 to 35 ms.

## 1. The path

It works. App code in a confined workerd opened sockets with `new WebSocket` and with `fetch` and an `Upgrade` header;
the server dialed the address the guard returned, with the `Host` header and the name in TLS (`tls.servername`).

- 2,000 echoes one after another: 0.12 to 0.14 ms each, the same through either supervisor and either way of opening.
- The earlier traffic (225 s: 40 s of messages with one of 8 MiB, 150 s of silence, 30 s of messages), on three
  sockets at once (bytes with `new WebSocket`, bytes with `fetch`, messages): each got 78 of 78 back whole (8.9 MB),
  none unexpected, none missing, still open after the silence. Echo time: median 1 ms (workerd's clock moves in whole
  milliseconds), slowest 171 to 314 ms, the 8 MiB message.
- The relay: 88 MB before, 161 MB in the middle of the silence, 206 MB at most, 84 MB after; 1.75 s of CPU for the
  three sockets. The supervisor: 40 MB, 99 MB at most, 40 MB after.
- The 8 MiB message filled the relay's queue each way for a moment (7.9 MiB for the app, 7.0 to 7.7 MiB for the
  service) and stopped the reading from the service once per socket.
- Each closed with code's own `close(1000, "done")`, which the service read as sent.

## 2. The cap toward the app: a fast service, a slow app

The service sends numbered messages as fast as its socket takes them. The app burns CPU on each (10 million turns of
a loop, about 0.13 s). The relay calls `pause()` on Bun's client when more than 2 MiB waits for the app and
`resume()` when 512 KiB or less does, looking every 10 ms.

| Traffic | Arrived | Pauses | Most waiting for the app | After a pause | Relay memory | The service saw |
| --- | --- | --- | --- | --- | --- | --- |
| control: 100 x 1 MiB, the app reads at once | 100 in order, 0.2 s | 0 | 0.9 MiB | | 84 to 103 MB | |
| 100 x 1 MiB, bytes | 100 in order, 13.4 s | 32 (11.8 s) | 2.3 MiB | nothing more | 84 to 100 MB | no close; its socket full for 10.4 s |
| 100 x 1 MiB, messages | 100 in order, 14.9 s | 29 (12.0 s) | 2.9 MiB | nothing more | 84 to 102 MB | no close; full for 11.2 s |
| 1,600 x 64 KiB | 1,600 in order, 27.1 s | 36 (25.6 s) | 2.5 MiB | 0.4 MiB at most (122 messages over all pauses) | 85 to 101 MB | no close; full for 24.2 s |
| 12 x 8 MiB | 12 in order, 13.5 s | 11 (9.8 s) | 7.9 MiB | nothing more | 84 to 131 MB | no close |
| 12 x 8 MiB, variant | 12 in order, 3.1 s | 12 (2.4 s) | 8.5 MiB | nothing more | 85 to 133 MB | no close |
| 100 x 1 MiB, the app's process stopped (SIGSTOP) for 5 s | 100 in order, 5.2 s | 2 (5.0 s) | 2.9 MiB | nothing more | 85 to 107 MB | no close; full for 5.1 s |

Nothing was dropped in any row. After `pause()`, Bun's client hands over at most what it had already read: under
half a MiB. The service is told nothing: its own sends stop being taken (it held at most 1.9 MiB unsent itself, 4.4
to 8.0 MiB with 8 MiB messages). The supervisor stayed under 66 MB and the app's process under 172 MB.

## 3. The cap toward the service: a fast app, a slow service

The app calls `send()` for 100 messages of 1 MiB in one go. The service reads about 2 MiB a second.

| How | What the app read | The relay | The app's process | The service saw |
| --- | --- | --- | --- | --- |
| as written, bytes | 1013 `too_slow`, clean, after 94 ms | took 17 MiB; 16.0 MiB waiting at most; 84 to 139 MB | 133 to 202 MB | 8 whole messages, no close frame, its socket ended |
| as written, messages | 1013 `too_slow`, clean, after 121 ms, then an error event | took 17 MiB; 16.6 MiB; 84 to 139 MB | 101 to 189 MB | 9 whole messages, no close frame |
| held, bytes | no close; all sent in 45.6 s | 2.3 MiB waiting at most; stopped reading the app 49 times; 84 to 101 MB | 123 to 205 MB | 100 whole messages |
| held, messages | no close; 45.6 s | 2.8 MiB; 32 times; 84 to 101 MB | 104 to 193 MB | 100 whole messages |
| held, the app sends only while `bufferedAmount` is under 1 MiB | no close; by its own count all 100 MiB handed over in 19.3 s | had taken 72 MiB 2.5 s later; 2.9 MiB waiting at most; 84 to 102 MB | 123 to 123 MB | 68 whole messages by then |
| held, an app that never stops (10 MiB more each 100 ms), memory watch at 400 MiB | killed at 403 MiB, 2.5 s in | 2.8 MiB; no growth | 123 to 422 MB | 14 whole messages |
| the supervisor alone stops reading the app for 3 s (relay as written), 12 MiB sent meanwhile | no close; all 12 arrived | 1.3 MiB | 58 to 78 MB | 12 whole messages |

**As written** the socket closes when more than 16 MiB waits. After the close, `send()` throws `TypeError: Can't call
WebSocket send() after close().` The relay sends the service `close(1001)`, which waits behind the 16 MiB; the
service's side was cut when the 1 s of grace ended and the service read no close frame.

A burst toward a service that is not slow does not trip the rule (`out/x86_64-burst.txt`): 2, 3 and 12 messages of
8 MiB at once and 100 of 1 MiB at once all passed with no close, through either supervisor, with 7.9 to 8.3 MiB
waiting at most.

**Held instead** the relay calls `pause()` on the app's side of Bun's server socket past 2 MiB waiting for the
service and `resume()` at 512 KiB. The bytes supervisor needs nothing for this: it cannot write on to the server, so
it stops reading the app. The messages supervisor applies the same rule with the same calls. What code can read
while it waits is `bufferedAmount`: 100 MiB at 0.06 s, 90 at 0.6 s, 81 at 3.6 s, 73 at 6.6 s, and so down. In the
row where the supervisor alone stopped reading it stayed at 12.0 MiB for the 3 s and was 0 half a second after.
Nothing else tells code: no event, no error, `send()` returns at once.

`bufferedAmount` counts what workerd still holds. In the row of the app that waits on it, the app read 0 when the
relay had taken 72 of the 100 MiB: the rest was on the way, in no process's memory that this harness reads. The
likely place is the kernel's socket buffers of the three connections in the path; that was not traced.

What holding costs, measured (`out/x86_64-held.txt`):

| While the relay was not reading the app's side | It heard the app's side close | The service's side closed |
| --- | --- | --- |
| control, not held: the app's process is killed | 5 ms after | 1.0 s after (the grace; data was queued) |
| the app's process is killed, service reading 2 MiB a second | 1.5 s after | 2.5 s after |
| the same, service ten times slower, bytes | 36 s after | 37 s after |
| the same, messages | 16 s after | 17 s after |
| the call ends, service reading 2 MiB a second | 1 ms after: the app read 1001 `call_ended`, clean, 2 ms after | 0.9 s after, with a close frame 1001 |
| the call ends, service ten times slower (bytes, messages) | 0 to 1 ms after; the app read it 1 ms after | cut at 1.0 s, the grace |

A paused socket is not read, so its end is not seen until the queue toward the service falls to 512 KiB and reading
starts again. Two rules follow for holding: the supervisor reports an app's process that ended (it knows at once),
and a hold has a time limit after which the socket closes as too slow, since a service that reads nothing would hold
for ever. No number for that limit comes out of this measurement.

## 4. One message over 8 MiB, each way

| Message | Code in workerd read | The service read | Relay memory |
| --- | --- | --- | --- |
| out, exactly 8 MiB | the echo, whole | | 84 to 135 MB |
| out, 8 MiB and one byte (bytes or text), relay as written | 1009 "Received too big message", clean | 1001, no reason | 84 to 85 MB |
| out, 40 MiB, relay as written | the same | 1001, no reason | did not move |
| out, 8 MiB and one byte, variant (the relay's own check) | 1009 "message_too_big", clean, then an error event | 1001, no reason | 85 to 102 MB |
| out, 40 MiB, variant | the same | 1001, no reason | 85 to 194 MB |
| in, exactly 8 MiB | the message, whole | | 85 to 110 MB |
| in, 8 MiB and one byte | 1009 "message_too_big", clean, then an error event | 1001, no reason | 85 to 117 MB |
| in, 64 MiB / 100 MiB / 128 MiB | the same | 1001, no reason | 85 to 226 / 294 / 386 MB |
| in, 128 MiB and one byte, and 256 MiB | 1006, not clean | 1009, no reason (from Bun's client) | did not move |

Out, as written, the relay's own log reads the closing as 1006 with Bun's reason: Bun closed, the relay did not.
The rows are the same through either supervisor, except that the messages supervisor adds the error event at Bun's own
refusal.

## 5. Closing by the call

Each socket carried a ticket (a header with `fetch`, a part of the address with `new WebSocket`) or a generation.
The order to end went to the relay, which closed the service's side with 1001 and the app's with 1001 and a word.

| When the order came | The app read | Both sides closed for the relay | The service saw |
| --- | --- | --- | --- |
| during traffic (an echo every 20 ms): a call ended, ticket in a header or in the address; a generation retired; either supervisor | 1001 `call_ended` or `generation_retired`, clean, 0 to 1 ms after | 0 ms | 1001, no reason, 0 to 1 ms after |
| an 8 MiB message on its way to a slow service (5.3 MiB still waiting), 1 s of grace | 1001 `call_ended`, clean, 0 ms after | app 0 ms; service cut at 1,000 ms | no close frame; its socket ended 1,780 ms after, 5.5 MiB read |
| the same, no grace | 1 ms after | app 0 ms; service cut at 1 ms | no close frame; ended 744 ms after, 2.2 MiB read |
| the same, messages supervisor, 1 s of grace | 1 ms after | service cut at 1,000 ms | a close frame 1001; ended 1,505 ms after |
| an 8 MiB message waiting for an app that holds its thread (1.4 MiB still waiting) | **1006**, not clean, 1,577 ms after, and no message | 0 ms | 1001, 1 ms after |
| 1 MiB messages waiting for such an app | **1006** after 5 of the 6 messages the relay had taken (3 of 5 with no grace; 8 of 10 through the messages supervisor, 9.0 s after) | 0 to 5 ms | 1001, 0 to 1 ms after |

The same call's next dial was refused: 401 `{"error":"call_ended"}` or `generation_retired`.

So the server's side is closed at once every time, and the service's as soon as its queue allows or the grace ends.
What is not sure is what the app reads when messages still wait for it. Six tries of each:

| The app holds its thread for | Bun's `close()` at once | The relay first waits, up to 10 s, until nothing is queued for the app | The same wait, 1 s at most |
| --- | --- | --- | --- |
| about 2.5 s | the listed code 2 times, 1006 4 times; all messages 2 times | the listed code 6 times; all messages 6 times | 5 times; 5 times |
| about 6 s | the listed code 0 times, 1006 6 times; messages lost each time | 6 times; 6 times | 1 time; 1 time |

An earlier run of ten at 2.5 s read the listed code all ten times with `close()` at once, so this comes and goes. Why
Bun's server socket gives up a close that has data queued ahead of it was not traced.

## 6. What code reads, and what the service reads

The server's own closings, each the same through `new WebSocket`, through `fetch`, and through either supervisor:

| The server closes with | Code in workerd gets | The outside service gets |
| --- | --- | --- |
| 4403 `host_removed` | `close`: code 4403, reason "host_removed", `wasClean` true; then `error`: "Uncaught Error: Network connection lost." | 1001, no reason |
| 4403 `account_removed` | code 4403, reason "account_removed", clean; then the error event | 1001, no reason |
| 1012 `restarting` | code 1012, reason "restarting", clean; then the error event | 1001, no reason |
| 1009 `message_too_big` (the relay's own check) | code 1009, reason "message_too_big", clean; then the error event | 1001, no reason |
| 1009, the app's own message, refused by Bun | code 1009, reason "Received too big message", clean | 1001, no reason |
| 1013 `too_slow` | code 1013, reason "too_slow", clean (the error event in some runs) | no close frame, cut after the grace; 1001 with no reason when ordered by hand with nothing queued |
| 1001 `call_ended`, 1001 `generation_retired` (this harness's choice) | code 1001 and the word, clean | 1001, no reason |
| nothing: both sides cut, as a server that died leaves them | code 1006, reason "WebSocket disconnected without sending Close frame.", `wasClean` false, no error event | 1006: no close frame |

Passing through:

- **The service's own code and reason**: 1000, 1001, 1002, 1003, 1007 to 1014, 3000, 4100 and 4999, each with a
  reason, were read by code unchanged, through either supervisor. A reason of 123 bytes and one with accents arrived
  whole. The `close` event is followed by the same error event.
- **The service closes with no code**: code reads 1005 with the bytes supervisor and 1000 with the messages one (the
  relay read 1005 and passed `close(1005)`, which Bun accepts).
- **A cut**: the service ends the connection with no close frame and code reads 1006, "WebSocket disconnected without
  sending Close frame.", not clean, with `new WebSocket` and with `fetch`.
- **Code's own `close(code, reason)`**: 1000 to 1003, 1007 to 1014, 3000, 4222 and 4999 with a reason reached the
  service unchanged, as did a reason of 123 bytes. Bare `close()` reads back as 1005 in the app and reaches the
  service as 1005; `close(1000)` as 1000 with no reason. No error event follows code's own close.
- **What workerd itself refuses**: `close(1005)`, `close(999)` and `close(5000)` throw `InvalidAccessError: Invalid
  WebSocket close code`, and a reason of 124 bytes throws `SyntaxError`.
- **The app's process killed**: the relay read 1006 from the app's side 5 ms after the kill and sent `close(1001)`;
  the service read 1001 with no reason 5 to 6 ms after. A new process was up in 31 ms (540 ms once).

## 7. A refused opening

The relay answers the handshake request with a status and a JSON body, `{"error": "<word>"}`.

| Refused because | Status and word here | `fetch` with `Upgrade`, bytes supervisor | `new WebSocket` |
| --- | --- | --- | --- |
| the host is not approved | 403 `host_not_approved` | status 403, the body | an error event, then close 1006 |
| the guard refuses the address (a local name) | 403 `host_not_approved`, detail "blocked" | status and body | the same |
| `ws://`, not `wss://` | 403 `host_not_approved`, detail "not over TLS" | status and body | the same |
| the account needs reconnecting | 409 `account_needs_reconnect` | status and body | the same |
| too many sockets | 429 `too_many_sockets` | status and body | the same |
| the app is paused | 423 `app_paused` | status and body | the same |
| the service answered with a redirect | 502 `service_redirected`, status 307, no place | status and body | the same |
| the service answered 401 | 502 `service_failed`, status 401 | status and body | the same |

With `new WebSocket` code gets an `error` event whose message is "Uncaught TypeError: Failed to establish the
WebSocket connection: expected server to reply with HTTP status code 101 (switching protocols), but received 403
instead." and a `close` event with 1006, "Failed to establish websocket connection". The status number is in the text
and the body is nowhere. With `fetch` the response is an ordinary one: `response.status`, and the body as JSON
(`application/json;charset=utf-8`).

Through the messages supervisor the status arrives and the word does not: the supervisor's own Bun socket to the
server fails with "Expected 101 status code: 403" and nothing else, so it has no body to hand on.

The redirect: Bun's client reports "Expected 101 status code: 307" and not the `Location`. It did not follow it; the
service it pointed to was never reached.

## 8. The handshake

- **Headers.** With `fetch`, the app's `authorization`, `cookie`, `origin`, `user-agent` and a header of its own
  reached the service, the stand-in in `authorization` swapped for the real value by the relay, with `host:
  chat.relay.example:5222`. `new WebSocket` in workerd takes no headers; the service saw `host` and the
  sub-protocols only.
- **Sub-protocols.** Two offered went out as `sec-websocket-protocol: v1.chat, v2.chat` and the service's choice came
  back. With `new WebSocket(address, [...])` code reads it in `ws.protocol`. With `fetch`, `ws.protocol` is "" and
  the choice is the response's `sec-websocket-protocol` header. A service on `Bun.serve` that names none in its
  answer still answers the first one offered. A service written by hand that answers with none makes Bun's client
  fail ("Missing client protocol"), and one that picks what was not offered too ("Mismatch client protocol"): 502
  `service_failed` here.
- **Compression toward the service.** By default Bun's client offers `sec-websocket-extensions: permessage-deflate;
  client_max_window_bits`. With `perMessageDeflate: false` it sends no such header, to a service that compresses and
  to one that does not. With a compressing service the default settles "permessage-deflate;
  server_no_context_takeover; client_no_context_takeover". 22 s of the traffic with the 8 MiB message came back whole
  (26 of 26) with compression on and with it off.
- **Compression toward the app.** workerd offers the relay `permessage-deflate` on `new WebSocket` (not with
  `fetch`). The relay's `Bun.serve` did not take it; code reads no extension.

## 9. A client certificate

The service is a WebSocket echo over TLS that requires a certificate from a made-up authority. `openssl s_client`
with no certificate confirms it asks ("Acceptable client certificate CA names") and refuses ("tlsv13 alert
certificate required").

| The relay dials with | Result |
| --- | --- |
| `tls: { cert, key }` as PEM, the certificate followed by its issuing authority's | opened; a message echoed; the service read the made-up company's name and "issued by Measurement Issuing CA"; 26 of 26 of the 22 s traffic with the 8 MiB message |
| no certificate | 502 `service_failed`: "TLS handshake failed: ... TLSV1_ALERT_CERTIFICATE_REQUIRED" |
| a certificate from an authority the service does not know | 502 `service_failed`: "Connection ended" |
| the same account, the app opening with `new WebSocket` | opened; a message echoed |
| a host with no certificate account | opened, with no certificate sent |

The certificate rides in the same `tls` option as the name: `new WebSocket("wss://<address>:<port>/...", { headers:
{ Host }, tls: { servername, cert, key } })`. The service's TLS is Bun's `node:tls`, so apart from the `openssl`
check the referee is Bun on both ends.

## 10. Many silent sockets

One call opens them all, holds them 30 s in silence, then sends a message on each.

| Sockets | Opened in | Alive after 30 s, and carried a message | Relay memory | Each, relay | Each, supervisor | Each, app's process |
| --- | --- | --- | --- | --- | --- | --- |
| 100, bytes | 160 ms | 100 | 81 to 82 MB | 8 KiB | none that shows | 73 KiB |
| 500, bytes | 585 ms | 500 | 81 to 89 MB | 15 KiB | 12 KiB | 60 KiB |
| 100, messages | 149 ms | 100 | 82 to 82 MB | 5 KiB | 9 KiB | 71 KiB |
| 500, messages | 553 ms | 500 | 81 to 89 MB | 16 KiB | 8 KiB | 59 KiB |

About 16 KiB a socket in the server, 3 to 4 MB of it kept after 500 closed. The relay's CPU over 10 s of silence was 49 to
53 ms with the sockets and 91 ms with none, most of it this harness reading its own memory every 10 ms: silent
sockets cost no CPU that shows. The service's process went from 48 to 51 MB for 500. A relayed socket is two open
files in the server; a Bun process in the image may hold 524,288.

## What was not measured

- arm64, and any kernel but Linux 7.3.7. One machine, shared, load average about 5.
- A real outside service, the real internet, IPv6. The service is always a stand-in on the same machine, so no time
  here includes a network.
- The time limit a hold needs before it closes as too slow, and what real services need of it.
- Why Bun's server socket loses a close that has messages queued ahead of it, and how long it waits before it does.
- A service that closes while the relay is not reading it (the mirror of the dead app above).
- More than 500 sockets, many busy sockets at once, and the sum of several large messages arriving on many sockets
  together. Pings and keep-alive on silence longer than 150 s.
- A certificate service that is not Bun's own TLS, beyond the `openssl` check. A `.pfx` on a WebSocket (the earlier
  measurement opened those for plain calls).
- workerd's own limits (it takes messages of up to 32 MiB by its documentation), since the relay's 8 MiB is below
  them.
- The product's server. The relay here is 180 lines with handles to turn; the outbound guard is the only product
  code in the path.
