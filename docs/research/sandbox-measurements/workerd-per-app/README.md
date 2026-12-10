# One workerd process per app, under the kernel's confinement

A follow-up to `../../sandbox-measurements.md`. That file measured the candidates one by one. This one measures the shape
that was chosen from them: one workerd process per app, closed from outside by Landlock, a seccomp filter and resource
limits, talking only over Unix sockets. It also loads one real library that holds a connection open (zapo-js, a
WhatsApp Web client) inside that shape.

Dates: 2026-12-10. workerd 1.20261209.1 (`workerd 2026-12-09`), Bun 1.4.4, zapo-js 1.12.2.

## How it was run

The same image and container settings as the first file, with no network at all:

```sh
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
  --tmpfs /tmp:exec --memory 3g --memory-swap 3g --cpus 4 -v $PWD:/bench:ro \
  --entrypoint bun ghcr.io/agentes-chat/agentes:latest /bench/probe.ts
```

The driver script plays the server: it listens on a Unix socket for what the app sends out, starts workerd, and calls
the app over a second Unix socket. Each workerd process holds one worker and names the driver's socket as its
`globalOutbound`.

The confinement around each workerd process:

```sh
setpriv --landlock-access fs \
  --landlock-rule path-beneath:execute,read-file,read-dir:/usr \
  --landlock-rule path-beneath:execute,read-file,read-dir:/lib \
  --landlock-rule path-beneath:execute,read-file,read-dir:/lib64 \
  --landlock-rule path-beneath:execute,read-file,read-dir:/bench \
  --landlock-rule path-beneath:read-file,read-dir:/proc \
  --landlock-rule path-beneath:read-file:/dev/urandom \
  --landlock-rule path-beneath:read-file,read-dir:/etc/ssl \
  --landlock-rule path-beneath:read-file,read-dir,make-sock,remove-file:/tmp/p \
  --seccomp-filter /tmp/no-inet.bpf \
  workerd serve /tmp/p/config.capnp
```

`no-inet.bpf` is the ten-instruction filter of the first file: `socket(AF_INET | AF_INET6)` answers `EPERM`.

## Results

| Question | Result |
| --- | --- |
| Does workerd start under Landlock? | Not with the Bun rule set: it needs `/dev/urandom` (else "open("/dev/urandom"): Permission denied") and the certificate folder (else "No CA certificates were loaded from the system"). With both readable it starts. |
| Start to first answer | 44–61 ms with nothing applied, 48–55 ms under Landlock, 41–49 ms under Landlock and the socket filter. |
| Idle memory, one process | 53 MB RSS, 52 MB PSS, the same with and without confinement. |
| Outbound `fetch` | Arrives on the driver's Unix socket with its URL, method, headers (`authorization` included) and body. The scheme comes in the header named by `forwardedProtoHeader`. A request to `169.254.169.254` arrives there too. With `http = (style = proxy)` Bun's HTTP server answered 400; `style = host` works. |
| Raw TCP (`connect()` from `cloudflare:sockets`) | Refused: "proxy request failed, cannot connect to the specified address". |
| Globals that exist in the isolate | `Function`, `eval`, `navigator`, `process`, `caches` of the names looked for. No `require`, `Bun`, `Deno` or `fs`. |
| An endless loop | The caller gave up at 250 ms; `SIGKILL` took 10 ms; a new process answered 61 ms after its start. |
| `prlimit --cpu=2` | Ends a looping process at 2.0 s. |
| Heap bomb, no limit | Held 180 M array slots, peak RSS 755 MB, process alive. |
| Heap bomb, `v8Flags = ["--max-old-space-size=128"]` | The process ends at about 130 MB of heap. |
| Typed-array bomb, with or without the heap flag | Held 1,024 MB, peak RSS 1,082 MB: the heap flag does not count typed arrays. |
| `prlimit --data=1 GB` | Typed-array bomb: `RangeError: Array buffer allocation failed` at 400 MB, process alive and answering. Heap bomb: the process ends at about 370 MB. |
| `prlimit --data=0.5 GB` | workerd does not start: "Failed to reserve virtual memory for CodeRange". |
| `prlimit --as` | 2 GB: abort in the allocator. 8 GB: "Failed to reserve virtual memory for process-wide V8 pointer compression cage". 64 GB: starts. An address-space limit is of no use here. |
| Giving up one call | A call that makes one outbound request every 100 ms was given up by its caller at 350 ms: 3 of its 30 requests reached the driver, then none. A second call in the same process ran to its end, 30 of 30. |
| An outbound WebSocket | `new WebSocket("wss://…")` reached the driver's Unix socket as an upgrade request; frames went both ways; pushes arrived every 500 ms for the 3.2 s the call lived; the app's close arrived with code 1000. |
| A WebSocket whose call is given up | Not seen closing at the driver within 0.6 s. Not followed further. |

The run with no `globalOutbound` proves nothing about the socket filter, because the container had no network anyway.

## zapo-js inside it

zapo-js is a TypeScript client for WhatsApp Web's protocol (MIT, "Node.js >= 20.9.0", no mandatory runtime
dependency). What it imports: `node:crypto`, `util`, `fs`, `stream`, `zlib`, `fs/promises`, `path`, `os`,
`stream/promises`, `events`, `net`, `module`, `https`, `http`, and the global `WebSocket`.

| Step | Result |
| --- | --- |
| Bundle with `Bun.build` | 5.6 MB. `target: "node"` puts `createRequire(import.meta.url)` at the top, which fails in workerd, where `import.meta.url` is undefined. `target: "browser"` with `node:*` external works. |
| Load | Fails the same way inside the library, which calls `createRequire(import.meta.url)` for an optional native backend. Defining `import.meta.url` as a fixed `file:` address at build time fixes it. |
| `createStore`, `new WaClient` | Work. |
| `connect()`, first try | Rejected: `promisify(generateKeyPair)("x25519")` fails in workerd's `node:crypto` ("The "callback" argument must be of type function"). |
| With a three-line shim (`shim.ts`) | Credentials are created, `wss://web.whatsapp.com/ws/chat` and the same host on port 5222 are dialled through the driver's socket, and one 43-byte frame is sent. The driver does not answer, so `connect()` ends with "comms connection timeout after 4000ms". |

Nothing was sent to WhatsApp. The rest of the handshake, pairing, message encryption, media and memory use were not
tried.

## Files

`probe.ts` (the table above; `out-1.txt`, and `out-2.txt` for the outbound rows after the change of request style),
`probe3.ts` with `app2.js` (`out-3.txt`), `probe4.ts` with `app3.js` (`out-4.txt`), `probe5.ts` with `zapo/`
(`out-5.txt`). `app.js` is `../workerd/app.js` in this folder's parent.
