# Sandbox candidates, measured

What four ways of running agent-written TypeScript beside the server do when run. This measures; it decides nothing.
The reading that came before it is `docs/research/sandbox-runtimes.md`.

## How it was run

- One Linux x86_64 machine, 12 cores, kernel 7.3, Docker 29.9.
- Everything ran inside the product's own image (built `FROM oven/bun:1.4.4`, glibc 2.41, user `bun`, uid 1000) with
  the settings its compose file gives the server, plus no network and a memory limit:
  `--cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp --network none --memory 3g --cpus 4`,
  Docker's default seccomp profile.
- Versions: workerd 1.20261209.1 (`workerd 2026-12-09`), quickjs-emscripten 0.32.0 (QuickJS 2025-09-13 and
  quickjs-ng 0.12.1), Deno 2.9.9, Bun 1.4.4, esbuild 0.28.2, util-linux 2.41.5 (`setpriv`, `prlimit`).
- The test app is `app/app.ts`: 20 lines of TypeScript that check an input with zod 4.6.7 and answer.
- Scripts are beside this file (`bench-*.ts`, `probe-*`, `guests/`, `workerd/`), raw output in `out-*.txt`. Times are
  single runs or medians as said; they are one machine's numbers, good for orders of magnitude.

## Side by side

| | workerd, loaded worker | QuickJS in WebAssembly | Deno subprocess | Bun subprocess |
| --- | --- | --- | --- | --- |
| Start of the engine | 58 to 86 ms for the process (280 ms the very first time) | 43 to 121 ms for the first module, 23 to 56 ms for another | - | - |
| Start of one app's unit | 12 to 20 ms first request to a new loaded worker | 0.3 ms for a runtime and context | 34 ms start to exit | 8 ms start to exit |
| Load the test app (zod inside) | answered on first request, within the 12 to 20 ms | 97 to 167 ms to evaluate the 444 kB bundle | 56 ms bundled, 65 ms from the TypeScript | 65 ms bundled, 45 ms from the TypeScript |
| A call once loaded | 1.0 ms over HTTP | 0.1 ms | a new process each time unless kept alive | the same |
| Idle memory | 62 MB for the process, 1.9 MB per loaded worker (50 loaded: 157 MB) | 72 to 79 kB per runtime (500: 38 MB); 2.2 MB per separate module | 32 MB one process; 12 MB each of ten (shared pages split) | 15 MB one process; 3 MB each of ten |
| Runaway loop | stalls the whole process, every other worker included; nothing in workerd stops it | stopped by the interrupt handler on its deadline (51 ms for 50 ms) | runs until killed from outside; `ulimit -t 1` kills it | runs until killed; `prlimit --cpu=1` kills it at 1.1 s |
| Memory bomb | a filled JS heap aborts the whole process at about 1.4 GB | the memory limit did not hold: grew to the module's 2 GB | V8 heap flag stops a heap bomb (the process dies); typed arrays ignore it | `prlimit --as` makes both bombs throw `RangeError` and the process lives |
| Network | `globalOutbound` sees or refuses every `fetch` and `connect` | none exists unless the host writes it | refused by default | open; refused only by a seccomp filter |
| Files | none exist | none exist | refused by default | open; refused by Landlock |
| Size on disk | 150 MB binary | 0.7 MB (wasm and glue) | 95 MB binary | already in the image |

## 1. workerd standalone

Config: one fixed host worker with a `workerLoader` binding (needs `--experimental`), which calls
`env.LOADER.get(id, …)` with the app's code and forwards the request; a second fixed worker stands as the egress.

**Start-up and memory**
- Process start to first answer: 280 ms the first time, then 58, 69, 71, 86 ms.
- Idle with no loaded worker: 62.0 MB RSS.
- First request to a new loaded worker: 20 ms; to each of 49 more: median 12 ms, worst 37 ms. The same worker again:
  1.0 ms (median of 50).
- With 1 loaded worker 66.5 MB, with 50 loaded 157 MB: 1.9 MB each (a hello-world worker). Nothing was unloaded 12 s
  later.
- 50 loaded workers answered 50 requests sent at once in 38 ms.
- Ten separate workerd processes, each with one loaded worker: all up and answering in 553 ms; 61 MB RSS each, 20.5 MB
  PSS each (the binary's pages are shared).

**Limits when self-run: not honoured**
- A 2e9-step loop took 7,559 ms with no limit and 7,566 ms with `limits: { cpuMs: 50 }`: it ran to the end.
- With `limits: { subRequests: 3 }` a worker made 8 fetches and all 8 arrived.

**A runaway loop stalls everything in the process**
- While one loaded worker ran `for(;;){}`, the host worker's `/ping` and another loaded worker both got no answer
  (client gave up at 4 s). After the client of the spinning request gave up, `/ping` still got no answer. The same
  with `limits: { cpuMs: 100 }`. The process stayed alive and had to be killed.
- With one process per app: a neighbour process answered in 1.0 ms while one span forever; killing the spinning one
  and having a new one answer took 82 ms.

**Memory**
- 256 MB of typed arrays held in one worker: process RSS 324 MB, no complaint.
- Filling the JS heap in one worker ended the whole process: `V8 fatal error … Reached heap limit … JavaScript heap out
  of memory`, at about 1.4 GB, exit code 1. Every other loaded worker went with it.

**What `globalOutbound` sees**
- With the egress worker as `globalOutbound`, a `fetch("https://api.example.com/v1/things?i=0", { method: "POST",
  headers: { authorization … }, body })` from the loaded worker arrived at the egress worker whole: the full URL, the
  method, every header including `authorization`, and the body. Nothing left the process.
- With `globalOutbound: null`: `This worker is not permitted to access the internet via global functions like fetch()`.
- With nothing given, a fetch to `127.0.0.1` failed: `connecting to 127.0.0.1:8787 is not allowed` (the default
  outbound allows public addresses only).
- `connect()` (raw TCP) with the egress worker as outbound is delivered to it as a `connect` event; an egress worker
  that exports no `connect()` refuses it. With `null` it is refused like `fetch`.
- A loaded worker's globals include `process`, `navigator`, `caches` and `eval`.

**The test app**: esbuild's ESM bundle loaded as the worker's one module and answered valid and invalid input
correctly.

## 2. QuickJS in WebAssembly, under the repo's Bun

**Start-up and memory**
- First WebAssembly module ready: 43 to 121 ms. A second, separate module: 23 to 56 ms; twenty more: 23 ms and 2.2 MB
  each.
- A new runtime with a context and a first evaluation: 0.3 to 0.4 ms (median of 300).
- 50 idle runtimes in one module: 3.5 MB more (72 kB each). 500: 38.5 MB more (79 kB each).

**The test app**
- Evaluating the 444 kB bundle (app and zod) in a new context: 97 to 167 ms each time; QuickJS counts 1.0 MB in use
  afterwards. Bun's own bundler makes an 86 kB bundle of the same app, which also loads (as a module).
- One call into the loaded app: 0.1 ms. Valid input answered, invalid input threw `ZodError`.
- Globals beyond the language's own: none (`FinalizationRegistry`, and what zod itself adds).

**Runaway loop: stopped**
- With `setInterruptHandler(shouldInterruptAfterDeadline(…))`: a 50 ms deadline stopped `for(;;){}` at 51.3 ms, a
  500 ms one at 500.6 ms, with `InternalError: interrupted`. A loop that catches the interruption and loops again was
  still stopped (101 ms for 100 ms). The context was usable afterwards.
- While the guest runs, the host's thread runs nothing else: a 10 ms host timer ticked 0 times during a 500 ms guest
  loop. In a Bun worker thread (ready in 73 ms) the host's timer ticked 46 times during the same loop. A guest loop
  with no interrupt handler in a worker never answered; `worker.terminate()` returned and the host went on.

**Memory limit: did not hold**
- `setMemoryLimit(32 MB)` did not cap a runtime's total memory, in both builds (QuickJS 2025-09-13 and quickjs-ng
  0.12.1), under Bun 1.4.4 and under Node 24 alike:

  | Limit | Bomb | Ended with | QuickJS's own count of memory in use |
  | --- | --- | --- | --- |
  | 1 MB | 1 MB typed arrays | out of memory at once | 0.1 MB |
  | 8 MB | objects in an array | out of memory | 38 MB |
  | 8 MB | 1 MB typed arrays | out of memory | 2,036 MB |
  | 32 MB | objects in an array | out of memory | 128 MB |
  | 32 MB | 1 MB typed arrays | out of memory after 2,042 arrays | 2,042 MB |
  | 32 MB | 1 kB strings | still growing at the 10 s deadline | 987 MB |
  | 256 MB | objects in an array | still growing at the 10 s deadline | 914 MB |

- The pattern fits a check of each single allocation against the limit, not of the total: the object bombs end when
  the array's own backing store first needs one block larger than the limit. *(inference from the numbers; the build's
  source was not read.)*
- The real ceiling was the WebAssembly memory's own maximum, 2 GB per module. The host process's RSS grew by up to
  2,048 MB and did not shrink after the runtime was disposed (a WebAssembly memory never shrinks).
- During the typed-array bomb the interrupt handler was called once in 1.3 s, so it cannot be relied on to notice.
- After some bombs the module itself was broken: `RuntimeError: Out of bounds memory access` on the next call, and with
  a 1 MB limit an `Assertion failed: ctx->header.ref_count == 0` abort on dispose.
- Stack: `setMaxStackSize(512 kB)` stopped unbounded recursion in 29 ms with `InternalError: stack overflow`. A
  doubling string ended at once with `string too long`.

**Host function calls and speed**
- Guest to host: 10.5 µs a call (200,000 calls in 2.1 s). With a 1 kB string each way: 48 µs. Host to guest: 2.6 µs.
- A 2e7-step arithmetic loop: 1,707 ms in QuickJS against 90 ms in Bun's own engine, 19 times slower (quickjs-ng:
  2,322 ms). Building, filtering and serialising 200,000 records: 318 ms.

## 3. A Deno subprocess with every permission denied

Run as `deno run --no-prompt file`, `DENO_DIR` on the tmpfs.

**Start-up and memory**
- Start, print, exit: 130 ms the very first time (empty cache), then 34 ms (median of 15).
- The bundled app: 221 ms first, 56 ms after. The TypeScript itself, importing zod from `node_modules`, with no flag:
  126 ms first, 65 ms after.
- One idle process: 32.0 MB RSS, 30.6 MB PSS. Ten idle: 12.1 MB PSS each.

**What the code could do with no permission flag: nothing on the list**
- Refused with `NotCapable`: `fetch`, `Deno.connect`, `Deno.listen`, resolving a name, `WebSocket`, reading
  `/etc/passwd`, reading a file in its own folder, listing `/`, writing `/tmp/x`, reading an environment variable,
  running a command, `node:fs`, `node:child_process`, `node:net`, `process.env`, loading a native library, the
  hostname.
- Refused with `TypeError`: importing a file by a computed path, importing from an `https` address.
- The host's port saw 0 connections.
- Not recorded: a `Worker` asking for wider permissions (the script ended before printing that line).

**Limits**
- A runaway loop runs until killed; `SIGKILL` from the host took 2.4 ms. Under `ulimit -t 1` the kernel killed it.
- `--v8-flags=--max-old-space-size=64`: a heap bomb ended the process in 1.8 s with `Fatal JavaScript out of memory:
  Reached heap limit` (SIGTRAP). A typed-array bomb ignored the flag and grew to 2.8 GB, where the container's 3 GB
  limit killed it (SIGKILL); the driver beside it survived.
- Under a 2 GB address-space limit (`ulimit -v`) Deno does not start: `Fatal process out of memory: Oilpan: CagedHeap
  reservation`.

## 4. A Bun subprocess under what the container still allows

**What the container allows**
- Not allowed: `unshare -U` and `unshare -n` fail with `Operation not permitted`; `/sys/fs/cgroup` is read-only, so no
  cgroup can be made from inside. No user, network or mount namespace, no cgroup limit per child.
- Allowed: Landlock (the kernel reported ABI 11), a seccomp filter, and rlimits. The image already has the tools:
  `setpriv` 2.41.5 with `--landlock-access`, `--landlock-rule` and `--seccomp-filter`, and `prlimit`. It has no
  compiler and no Python.

**Start-up and memory**
- Start, print, exit: 8.2 ms (median of 15). Bundled app 65 ms; the TypeScript itself with zod from `node_modules`
  45 ms.
- One idle process: 14.9 MB RSS, 6.4 MB PSS. Ten idle: 3.0 MB PSS each.
- Under `setpriv` with Landlock: 9.4 ms. With a seccomp filter as well: 10.0 ms.

**With nothing applied** everything worked: reading `/etc/passwd`, listing `/`, writing `/tmp`, `fetch` and TCP to the
host's port (2 connections seen), a UDP packet (1 seen), running `id`, reading the host's environment variable, calling
libc through `bun:ffi`.

**Landlock applied by `setpriv` before Bun starts** (execute and read under `/usr`, `/lib`, `/lib64`; read under the
app's folder and `/proc`)
- Bun aborts at start unless `/proc` is readable.
- Refused (`EACCES`): reading `/etc/passwd` (sync, and async on the thread pool), listing `/`, writing `/tmp` (sync and
  async), running a command.
- Still allowed: reading its own folder, `fetch`, TCP, UDP (2 connections and 1 packet seen), the environment variable
  it was started with, `bun:ffi`.
- With `/proc` readable, reading another process's `/proc/<pid>/environ` was still refused (`EACCES`).

**Plus a seccomp filter from a file** (ten instructions: `socket(AF_INET)` and `socket(AF_INET6)` answer `EPERM`)
- `fetch`, TCP and UDP all refused; the host saw 0 connections and 0 packets. Everything else as above.

**Landlock applied by the child to itself through `bun:ffi`**, after Bun has started
- For the calling thread only: a synchronous read of `/etc/passwd` was refused, the same read through Bun's thread
  pool (`Bun.file().text()`) was allowed.
- With the all-threads flag of recent kernels: both refused.
- Its TCP rules refused `fetch` and TCP; a UDP packet still went out.

**rlimits**
- `prlimit --cpu=1`: a runaway loop was killed at 1.1 s (SIGKILL).
- `prlimit --as`: Bun starts under 1, 4 and 16 GB. Under 1 GB a heap bomb threw `RangeError: Out of memory` after
  about 70 million array slots and a typed-array bomb after 320 MB; under 2 GB after 197 million and 800 MB. The
  process exited normally each time. Under 16 GB both bombs grew until the container's 3 GB limit killed them.
- Bun starts under `--nproc=0`, `--nproc=64`, `--nofile=64` and `--fsize=0` each alone.
- With `--nproc=0 --nofile=64 --fsize=0` together, the script that tries the list above aborted (SIGABRT) before printing anything; which of the three did it was not narrowed down.

## 5. The build

- esbuild's native binary bundled the TypeScript app and its one npm dependency, inside the container, in 112 to
  135 ms: 444 kB minified. It needs a writable folder for its output (the tmpfs).
- Bun's own bundler (`Bun.build`, in the server's process, nothing to install) did it in 67 ms: 86 kB minified.
- What each candidate loaded: workerd the ESM bundle as a module; QuickJS the IIFE bundle evaluated as a script and
  the ESM bundle evaluated as a module; Deno and Bun the ESM bundle, and also the TypeScript unbundled with zod read
  from `node_modules`.
- Not tried: `@cloudflare/worker-bundler`, esbuild's WebAssembly build, and a build inside any of the sandboxes.

## What was not measured

- workerd's Durable Objects, Facets and SQLite, and anything on arm64.
- A QuickJS build with a smaller WebAssembly memory maximum, or a memory check done by the host.
- Deno with `--allow-net` narrowed to a proxy, and Deno under Landlock or seccomp.
- Bun or Deno under a cgroup made by a sibling service or by the host.
- isolated-vm, gVisor and Firecracker.
