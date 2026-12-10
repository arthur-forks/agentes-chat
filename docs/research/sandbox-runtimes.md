# Sandbox runtimes for agent-written TypeScript beside a Bun server

Research date: 2026-12-10. Primary sources only: each claim carries the URL or the repository path it was read from.
Sentences marked *(inference)* are reasoning from the cited facts, not statements found in a source. Nothing was
installed or run.

How each source was read: files in GitHub repositories, npm registry records, the repository's own files, and the
Cloudflare security-model, local-development and limits pages, Bun's child-process, macros and lifecycle pages, Deno's
security page and Docker's seccomp page were read as raw text. The other web pages (Cloudflare's Dynamic Workers API
reference, egress, Facets, getting-started and blog pages; `worker-loader.h`; Deno's permissions reference; the GitHub
issues; Bun's Node.js compatibility page and V8 blog post; the kernel's Landlock page; Docker's `run` reference; the
gVisor install page; and the Figma, Shopify, Supabase and Windmill pages) were read through a page-reading tool that
returns excerpts, so their quotes should be checked against the page before being quoted onward.

## Summary

- **No candidate is, by its own maker's words, enough alone for hostile code.** workerd: "not a hardened sandbox …
  Run possibly-malicious code inside a virtual machine or another secure sandbox". Deno: "have more than one layer of
  defense … we recommend using all of these". quickjs-emscripten: "has not been audited". isolated-vm: "does not
  automatically make your application safe". bubblewrap: "not a complete, ready-made sandbox". gVisor and Firecracker
  are the two that present themselves as the isolation boundary, and both need the host (a Docker runtime installed in
  the daemon, or `/dev/kvm`), so neither ships inside an application image.
- **The server's container as shipped cannot build an OS sandbox inside itself.** The compose file runs it with
  `cap_drop: ALL`, `no-new-privileges` and a read-only root; Docker's default seccomp profile allows `unshare`, `setns`,
  `mount` and namespace-creating `clone` only with `CAP_SYS_ADMIN`. bubblewrap and nsjail therefore do not work there
  without a changed seccomp profile or `--privileged`. What is still allowed unprivileged: `seccomp`, `prctl`,
  `setrlimit`, Landlock, and a sibling compose service on an `internal: true` network.
- **workerd** is the only candidate with run-time loading (Worker Loader), per-app SQLite (Durable Objects, Facets) and
  egress interception (`globalOutbound`) built in. Self-run, Dynamic Workers are "Experimental", the server is
  described in its own source as "single-tenant" with "null limit enforcers", its config schema has no CPU or memory
  limit field, and the Linux binary is about 157 MB unpacked.
- **QuickJS in WebAssembly** is the smallest (about 1.3 MB) and has real memory, stack and interrupt limits, with no
  ambient I/O at all; it is an interpreter without Node or web APIs, so apps and their npm dependencies must be bundled
  to plain JavaScript and every capability written as a host function.
- **isolated-vm** stable (7.x) is a Node-only V8 addon; a from-scratch rewrite (`@isolated-vm/experimental`) runs under
  Bun but its author says it is "still not ready for real applications".
- **Deno** runs TypeScript directly with deny-by-default permissions per process; it has no CPU or memory flag of its
  own, and its docs ask for OS or VM sandboxing on top for untrusted code.
- **The product's runner** already isolates agents as OS users with cgroup slices on a Linux computer in system mode,
  but it is a separate computer-side service (never inside the server image), present by default only on some
  self-hosted installs, sized per agent rather than per app, and has no default egress filter.

## Comparison

### Guarantees

| Runtime | License | Maker's own statement on untrusted code | Isolation between tenants | CPU / memory / wall time | Outbound network |
|---|---|---|---|---|---|
| workerd (standalone) | Apache-2.0 | "not a hardened sandbox"; run hostile code "inside a virtual machine or another secure sandbox" | V8 isolates in one process; no second layer when self-run | Schema has no CPU or memory field; "workerd's local server doesn't enforce CPU time"; `limits {cpuMs, subRequests}` documented for the hosted product | `globalOutbound: null` throws on `fetch()`/`connect()`; or a service that receives every call; default network allows public addresses only |
| quickjs-emscripten / QuickJS-ng | MIT | "makes every effort to be secure, but has not been audited" | One WebAssembly instance or runtime per tenant, inside the host's process unless the host adds a process | `setMemoryLimit`, `setMaxStackSize`, `setInterruptHandler` (deadline helper) | None exists inside; only host functions the embedder adds |
| isolated-vm 7.x | ISC | "does not automatically make your application safe" | V8 isolates in the host's own process | `memoryLimit` is "a guideline" (2-3x possible); `timeout` per call; `cpuTime`/`wallTime` counters | None inside; only what the host passes in |
| `@isolated-vm/experimental` | ISC | "still not ready for real applications" (maintainer) | As above | Not established | Not established |
| Deno subprocess | MIT | "more than one layer of defense … recommend using all of these" (permissions, worker, OS sandbox, VM) | One OS process per tenant, same uid unless the host adds more | No flag in the permission reference; host must use OS limits | `--allow-net=host:port` allow list, `--deny-net`; static imports fetch without `--allow-net` |
| Bun subprocess + OS confinement | Bun MIT; bubblewrap LGPL; nsjail, gVisor, Firecracker Apache-2.0 | Bun has no permission model (tracking issue open); bubblewrap "not a complete, ready-made sandbox"; gVisor: "Containers are not a sandbox" | Whatever the OS layer gives: namespaces, a user-space kernel (gVisor) or a microVM (Firecracker) | cgroups (`Bun.spawn({cgroup})`), `setrlimit`, `timeout`/`killSignal` | Network namespace with no interface plus a proxy on a Unix socket; or a compose `internal` network |
| The product's runner (system mode) | AGPL-3.0-only (in repo) | ADR: shell commands are "as powerful as that OS user"; OS sandbox level is "Proposed" | One OS user and systemd slice per agent; agents of one organization share a runner | Shared: `agents.slice` `MemoryMax=75%` (50% on the server's own computer), `TasksMax=4096` per agent, no per-agent memory cap, no `CPUQuota` | "A connected computer is on its own network"; optional `networkLauncher` hook; loopback guard only |

### Costs

| Runtime | Load / replace / stop at run time | npm + bundler | Cold start (source's own number) | Platforms | Size added | Several server replicas | Runs untrusted code in production |
|---|---|---|---|---|---|---|---|
| workerd | `env.LOADER.get(id, cb)` / `load(code)`; new id per code change; unloads idle workers itself; Facets `abort`/`delete` | TypeScript "must be compiled"; `@cloudflare/worker-bundler` (esbuild-wasm) | "a few milliseconds", "a few megabytes" per isolate (hosted product's blog) | linux x64/arm64 (glibc 2.35+), macOS x64/arm64, Windows x64 | 157 MB unpacked (`@cloudflare/workerd-linux-64`) | Durable Object storage is each instance's disk; clustering is experimental and needs an object store bucket | Cloudflare, with added layers workerd lacks |
| quickjs-emscripten | Host calls `evalCode`; dispose the context or runtime | Pre-bundled plain JS only; build runs on the host | QuickJS: runtime life cycle "less than 300 microseconds" (native build) | Anything with WebAssembly, Bun listed | 1.3 MB minimal | Stateless per replica | Figma plugins; Shopify Functions via Javy |
| isolated-vm 7.x | `isolate.compileScript`, `dispose()` | Pre-bundled JS | Not established | Node >= 24, compiler needed; not Bun | 21 MB package, compiled at install | Per process | Screeps, Fly, Algolia, Tripadvisor (README) |
| Deno subprocess | Spawn, kill, respawn | Runs TS directly; `npm:` specifiers; `--cached-only`, `--frozen` | Not established | linux x64/arm64 (gnu), macOS, Windows | 43 MB zip (x64), 41 MB (arm64); unpacked not measured | Process is local to the replica that spawned it | Deno Deploy/Subhosting (hosted; isolation layer not stated there); Supabase edge-runtime ("Beta Software") |
| Bun + OS confinement | Spawn, kill, respawn | Everything Bun runs; `bun install` runs no dependency lifecycle scripts by default | Firecracker "<= 125 ms"; others not established | bubblewrap, nsjail, gVisor, Firecracker: Linux only | bubblewrap 142 kB installed (Debian); Bun already in the image | Local to the replica | Flatpak (bubblewrap); gVisor adopters list; AWS Lambda and Fargate (Firecracker) |
| The product's runner | `exec`, background tasks, per-agent containers | The agent's own toolchain on that computer | n/a | Linux (system mode), macOS and Windows (single user) | Not in the image; installed on a host | Requests cross replicas through `machine_rpc` | The product itself, for agents' commands |

## 1. workerd as a standalone binary

**What it is and its license.** "the open-source JavaScript and WebAssembly runtime behind Cloudflare Workers. Use it
to self-host Workers and Durable Objects—standalone or as an experimental cluster over an object store bucket".
"Licensed under Apache-2.0." (https://github.com/cloudflare/workerd/blob/main/README.md)

**Its own security statement.** "**`workerd` is not a hardened sandbox.** It isolates Workers to their configured
bindings, but on its own lacks defense-in-depth against implementation bugs. Run possibly-malicious code inside a
virtual machine or another secure sandbox. Cloudflare Workers adds multiple layers of defense-in-depth." (same README,
section Security). Cloudflare's local-development page says the same of the wrapper around it: "Miniflare is not a
security boundary for untrusted code. Although `workerd` attempts to restrict Worker code to configured resources, an
implementation bug could allow code to escape those restrictions."
(https://developers.cloudflare.com/workers/local-development/). What the hosted platform adds, and a self-run binary
does not have: a process-level "layer 2 sandbox [that] uses Linux namespaces and `seccomp` to prohibit all access to
the filesystem and network", separate trust "cordons", V8 patches "in production" in "under 24 hours", and Spectre
mitigations; that page states "Local `workerd` processes do not include every defense-in-depth protection described
here." (https://developers.cloudflare.com/workers/reference/security-model/)

**Configuration.** A `wrangler.json` for simple projects, or Cap'n Proto for "full control (TLS sockets, multiple
services, Dynamic or Python Workers)" (README). The schema is
https://github.com/cloudflare/workerd/blob/main/src/workerd/server/workerd.capnp. Commands: `serve`, `test`, `bench`,
`compile`, experimental `repl`; `--watch` reloads on edits (README).

**Loading code at run time.** The schema's `workerLoader` binding is "the ability to dynamically load Workers from code
presented at runtime … also serves as a cache of Workers, automatically unloading Workers that are not in use"
(workerd.capnp). In the README's table of services, Workers, Durable Objects and Facets are "Supported"; "Dynamic
Workers | Workers loaded at runtime (`config.capnp`) | Experimental", and "Experimental services require
`--experimental`". The API, documented for the hosted product
(https://developers.cloudflare.com/dynamic-workers/api-reference/):

- `load(code)`: "does not cache by ID. Each call creates a new Worker."
- `get(id, callback)`: "When the loader sees an ID for the first time, it creates a new isolate"; a later call "may
  return the existing isolate"; "Two requests are never guaranteed to reach the same isolate."
- Replace: "If anything about the content changes, you must use a new ID."
- Stop: that page documents no call that stops a loaded stateless Worker. For stateful code, Facets have
  `abort(name, reason)` (storage kept; `get()` again may load a different class) and `delete(name)` (database removed)
  (https://developers.cloudflare.com/dynamic-workers/usage/durable-object-facets/).
- `WorkerCode` fields: `compatibilityDate`, `mainModule`, `modules` (`js`, `cjs`, `py`, `text`, `data`, `wasm`,
  `json`), `env`, `globalOutbound`, `tails`, and in the source also `limits` and `streamingTails`
  (https://github.com/cloudflare/workerd/blob/main/src/workerd/api/worker-loader.h).
- The hosted product is in "open beta, available to all paid Workers users" (https://blog.cloudflare.com/dynamic-workers/,
  2026-03-24).

*(inference)* A Bun host would not load code into workerd directly: a fixed "loader" Worker in the config receives
requests from the host and calls `env.LOADER.get(id, …)`, fetching the code from the host through a service binding.

**Durable Objects and SQLite when self-run.** "Each object has its own SQLite database with synchronous reads and
writes, stored on local disk or in the cluster's object store bucket"; "State persists in `.wrangler/state/workerd/`
(or `--data-dir`)" (README). The schema still marks `durableObjectStorage.localDisk` "** EXPERIMENTAL; SUBJECT TO
BACKWARDS-INCOMPATIBLE CHANGE **" and says files are `<id>.sqlite` under a folder named by `uniqueKey`; "By default,
Durable Objects are evicted after 10 seconds of inactivity" (workerd.capnp). A Facet gives dynamically loaded code "its
own SQLite database, separate from the supervisor's"; "The dynamic code cannot read the supervisor's database"
(Facets page above).

**Limits.** The hosted product documents `limits: { cpuMs, subRequests }` per Dynamic Worker, which "immediately throws
an exception" when reached (https://developers.cloudflare.com/dynamic-workers/usage/limits/), plus at most 4 distinct
Dynamic Workers with in-flight requests per Worker request and 10 per Durable Object
(https://developers.cloudflare.com/dynamic-workers/platform/limits/). In the open-source server: the config schema has
no CPU or memory limit field (the only `limits` in workerd.capnp is `MemoryCacheLimits`); the limit interface's header
says "workerd's local server doesn't enforce CPU time"
(https://github.com/cloudflare/workerd/blob/main/src/workerd/io/limit-enforcer.h); and the server's own notes call it
"the single-tenant server" whose "single-tenant policy objects" are "null limit enforcers"
(https://github.com/cloudflare/workerd/blob/main/src/workerd/server/AGENTS.md). `v8Flags` exists in the config with
"WARNING: Use at your own risk." (workerd.capnp). *(inference)* CPU, memory and wall time for a self-run workerd are
therefore set from outside: the container's cgroup limits for the whole process, and the host's own request timeouts.

**Outbound network.** `globalOutbound` "Controls `fetch()` and `connect()`"; "If `globalOutbound` is `null`, the dynamic
Worker is fully cut off from the network"; a service stub there "intercepts every `fetch()` and `connect()` call" and
can add credentials so that "The dynamic Worker never has access to `API_TOKEN`"
(https://developers.cloudflare.com/dynamic-workers/usage/egress-control/). At the config level the default `internet`
service allows `["public"]` only: "To prevent SSRF, by default Workers will not be permitted to reach internal network
addresses using global fetch()"; an `ExternalServer` service sends "*all* fetch() calls on that binding" to one
server, which is how a Worker is pointed at a host proxy (workerd.capnp).

**TypeScript, npm, bundler.** "languages like TypeScript must be compiled to JavaScript before being passed to
`load()`"; `@cloudflare/worker-bundler`'s `createWorker()` handles "TypeScript compilation, dependency resolution from
npm, and bundling" (https://developers.cloudflare.com/dynamic-workers/getting-started/). That package is MIT, 26 MB
unpacked, depends on `esbuild-wasm`, `typescript` and `sucrase`, and declares `node >= 22`
(https://registry.npmjs.org/@cloudflare/worker-bundler/latest). For `wrangler.json` projects, "`workerd` bundles `main`
with esbuild as Wrangler does" unless `"no_bundle": true` (README). Where the build runs is the host's choice; whether
`@cloudflare/worker-bundler` runs under Bun was not checked.

**Cold start.** "An isolate takes a few milliseconds to start and uses a few megabytes of memory", against containers
"taking hundreds of milliseconds to boot" (https://blog.cloudflare.com/dynamic-workers/). No number for the standalone
binary's own start was found.

**Platforms and size.** "Prebuilt npm binaries … are tested on Linux (`x86_64`, `arm64`, glibc 2.35+), macOS (`x86_64`,
`arm64`, macOS 13.5+ with `xcode-select --install`), and Windows (`x86_64`)"; a Docker image `docker.io/cloudflare/workerd`
is "distroless, non-root, `linux/amd64` and `linux/arm64`" (README). The image is built on
`gcr.io/distroless/cc-debian13:nonroot`, runs as "`nonroot`, with UID and GID 65532, and it works on a read-only root
file system", and is shown running with `--read-only --cap-drop ALL --security-opt no-new-privileges`
(https://github.com/cloudflare/workerd/blob/main/docker/README.md), the same three restrictions the product's compose
file puts on its own service (`docker-compose.yml`). `@cloudflare/workerd-linux-64` 1.20261209.1 is 157,195,373 bytes
unpacked and the arm64 one 157,545,706 (https://registry.npmjs.org/@cloudflare/workerd-linux-64/latest,
https://registry.npmjs.org/@cloudflare/workerd-linux-arm64/latest). The product's image is built `FROM oven/bun:1.4.4`
(`Dockerfile`); its glibc version was not checked against the 2.35 floor.

**Several replicas.** Without clustering, Durable Object data is on one instance's disk. "Clustering (experimental)":
"Point several `workerd` processes at one object store bucket (`s3://` … `gs://` or `az://`)"; "Every acknowledged
write waits for its bucket upload"; "Peer traffic is authenticated with the cluster key but unencrypted"; "one cluster
is one trust domain" (README). An object store bucket is a dependency beyond PostgreSQL
(`docs/adr/0005-postgres-outbox.md`: "Self-host stays one container + Postgres"). *(inference)* With several server
replicas and no cluster, either one workerd serves all replicas over the network, or apps keep their state in the
host's database and workerd stays stateless.

**Who runs it for untrusted code.** Cloudflare, behind the extra layers above. The README lists "Workers for Platforms"
among what self-run workerd does not support.

## 2. QuickJS in WebAssembly (quickjs-emscripten, QuickJS-ng)

**License.** quickjs-emscripten: MIT (https://github.com/justjake/quickjs-emscripten/blob/main/LICENSE). QuickJS-ng:
MIT (https://github.com/quickjs-ng/quickjs/blob/master/LICENSE); it is "a _fork_ of the original QuickJS project …
after it went dormant" (https://github.com/quickjs-ng/quickjs/blob/master/README.md). Original QuickJS: MIT
(https://bellard.org/quickjs/).

**Its own security statement.** "Safely evaluate untrusted Javascript (supports most of ES2023)", and: "**Security**:
This project makes every effort to be secure, but has not been audited. Please use with care in production settings."
Also "expect occasional breaking API changes" below 1.0.0.
(https://github.com/justjake/quickjs-emscripten/blob/main/README.md)

**Load, replace, stop.** The host creates a runtime and context, calls `evalCode` (or `evalCodeAsync`), and disposes
them; handles are freed by hand ("you must manually manage their memory by calling a `.dispose()` method"). A module
loader is supplied by the host (`runtime.setModuleLoader`) (same README). *(inference)* Replacing code is disposing the
context and evaluating the new bundle; stopping is the interrupt handler returning true, or dropping the WebAssembly
instance.

**Limits.** "The runtime has APIs for CPU and memory limits that apply to all contexts within the runtime in
aggregate": `runtime.setMemoryLimit(bytes)`, `runtime.setMaxStackSize(bytes)`,
`runtime.setInterruptHandler(() => …)`, and `shouldInterruptAfterDeadline(Date.now() + 1000)` for wall time (same
README). *(inference)* `evalCode` is synchronous, so it holds the thread it runs on until it returns or is interrupted;
Bun's `Worker` "ignores the `resourceLimits` … options" (https://bun.com/docs/runtime/nodejs-compat), so a hard cap on
the WebAssembly memory of a worker thread has to come from QuickJS's own limit or from a separate process.

**Isolation and network.** The guest has only what the host defines as functions; the README's examples build every
capability (`console.log`, `readFile`, `fetch`-like calls) with `newFunction` or `newAsyncifiedFunction`. No network
or file API exists inside otherwise. Async host calls need either promises pumped by the host or the Asyncify build:
"Asyncified code is bigger and runs slower"; "can only suspend to wait for a single asynchronous call at a time"
(same README).

**npm and bundler.** *(inference)* Only code that runs on a bare ECMAScript engine: no Node built-ins, no `fetch`, no
timers unless the host provides them. TypeScript and npm dependencies have to be bundled to plain JavaScript before
evaluation; the build runs wherever the host puts it. Bundling is not free of risk in Bun: "Macros are JavaScript
functions that run at bundle-time"; they are off for packages ("macros cannot be run from node_modules") and can be
disabled with `--no-macros` (https://bun.com/docs/bundler/macros). `bun install` "does not execute arbitrary lifecycle
scripts by default" (https://bun.com/docs/pm/lifecycle). `esbuild-wasm` is 14.5 MB unpacked and `@esbuild/linux-x64`
11.4 MB, both MIT (https://registry.npmjs.org/esbuild-wasm/latest, https://registry.npmjs.org/@esbuild/linux-x64/latest).

**Cold start and speed.** QuickJS (native build): "Fast interpreter with very low startup time … The complete life
cycle of a runtime instance completes in less than 300 microseconds" (https://bellard.org/quickjs/). It is an
interpreter. No number for the WebAssembly build under Bun was found.

**Platforms and size.** "Supports browsers, NodeJS, Deno, Bun, Cloudflare Workers"; no tested Bun version is named.
"The most minimal setup would be to install `quickjs-emscripten-core` and `@jitl/quickjs-wasmfile-release-sync` (1.3mb
total)"; the Asyncify build is "1M, 2x larger than the 500K of the default version" (README). The registry lists
`@jitl/quickjs-wasmfile-release-sync` at 649,548 bytes and `@jitl/quickjs-ng-wasmfile-release-sync` at 675,582
(https://registry.npmjs.org/@jitl/quickjs-wasmfile-release-sync/latest). WebAssembly needs no per-platform binary, so
the native bundle and macOS are covered alike *(inference)*.

**Replicas.** *(inference)* Nothing is shared; each replica evaluates what it is asked to, and state lives wherever the
host functions put it.

**Who runs it.** Figma moved its plugin sandbox to "QuickJS, a JavaScript VM compiled to WebAssembly" in 2019, calling
the VM approach "intrinsically more secure" (https://www.figma.com/blog/an-update-on-plugin-security/). Shopify compiles
JavaScript Functions with "Javy, our JavaScript-to-WebAssembly toolchain"
(https://shopify.dev/docs/apps/build/functions/programming-languages/javascript-for-functions); Javy is a Bytecode
Alliance project (https://github.com/bytecodealliance/javy).

## 3. isolated-vm

**Does it load under Bun?** The stable line does not, as far as its sources show; the experimental rewrite does.

- Stable 7.0.2: ISC, `engines.node >= 24.0.0`, a `node-gyp` build at install
  (https://registry.npmjs.org/isolated-vm/latest). "to install this module you will need a compiler installed"; on Node
  20+ "you must pass `--no-node-snapshot`" (https://github.com/laverdet/isolated-vm/blob/main/README.md). Its source
  creates V8 isolates directly (`Isolate::Allocate()`, `TerminateExecution()` in
  https://github.com/laverdet/isolated-vm/blob/main/src/isolate/environment.cc). Bun "use[s] JavaScriptCore as the
  JavaScript engine" and implements "a steadily-growing list of V8's C++ APIs"
  (https://bun.com/blog/how-bun-supports-v8-apis-without-using-v8-part-1); the V8 symbols Bun exports
  (https://github.com/oven-sh/bun/blob/main/src/symbols.txt) include `Isolate::GetCurrent` and heap callbacks but no
  `Isolate::New`, `Isolate::Allocate`, `Locker` or `Platform`. *(inference)* An addon that creates its own V8 isolates
  cannot work there. The maintainer, 2024-01-22: "isolated-vm will be a nodejs-only project for the foreseeable future"
  (https://github.com/laverdet/isolated-vm/issues/450).
- Experimental rewrite: `@isolated-vm/experimental` 0.0.16, ISC, prebuilt for linux x64 and arm64 (gnu and musl),
  darwin-arm64 and win32-x64, no darwin-x64 (https://registry.npmjs.org/@isolated-vm/experimental/latest). Its README
  shows `bun example.mts` printing "Hello from v8!" with the note "you will need bun canary installed, v1.3.14 will not
  work because of a broken API", and describes itself as "an early release of a from-scratch rewrite … There are still
  a bunch of missing features" (https://github.com/laverdet/isolated-vm/tree/experimental). The maintainer,
  2026-06-16: "The experimental releases work on Bun now", "still not ready for real applications" (issue 450). A load
  failure under Bun 1.4.4 and 1.4.5 on macOS was fixed in 0.0.15 on 2026-12-02
  (https://github.com/laverdet/isolated-vm/issues/594).

**Project status.** "`isolated-vm` is currently in *maintenance mode*" (stable README).

**Its own security statement.** "Running untrusted code is an extraordinarily difficult problem … Use of `isolated-vm`
to run untrusted code does not automatically make your application safe." Leaked `Reference` or `ExternalCopy` objects
are "a springboard back into the nodejs isolate which will yield complete control over a process" (stable README).

**Limits.** `memoryLimit` "is more of a guideline instead of a strict limit. A determined attacker could use 2-3 times
this limit before their script is terminated"; per-call `timeout`; `isolate.cpuTime` and `isolate.wallTime`;
`onCatastrophicError` means "v8 has lost all control over the isolate" and the advice is to "end the process by calling
`process.abort()`" (stable README).

**Isolation.** *(inference)* The isolates live in the process that loads the addon, so it meets "outside the server
process" only inside a separate helper process (Node for 7.x). No network or file API exists in an isolate unless the
host passes one in.

**Who runs it.** Screeps, Fly, Algolia and Tripadvisor are listed in the stable README.

## 4. A Deno subprocess with permission flags

**License.** MIT (https://github.com/denoland/deno/blob/main/LICENSE.md).

**Deno's own statement.** "Before using Deno to run completely untrusted code, read the section on executing untrusted
code below." That section: "While Deno provides security features that are designed to protect the host machine and
network from harm, untrusted code is still scary. When executing untrusted code, it is important to have more than one
layer of defense. Some suggestions … and we recommend using all of these when executing arbitrary untrusted code": run
with limited permissions and "prevent more code being loaded using `--frozen` lockfile and `--cached-only`"; a Web
Worker with reduced permissions; "OS provided sandboxing mechanisms like `chroot`, `cgroups`, `seccomp`, etc."; "a
sandboxed environment like a VM or MicroVM (gVisor, Firecracker, etc)". Also: "All code executing on the same thread
shares the same privilege level"; "Deno sets no limits on the execution of code at the same privilege level."
(https://docs.deno.com/runtime/fundamentals/security/)

**Load, replace, stop.** *(inference)* Spawn `deno run --no-prompt <flags> app.ts`, kill it, spawn the new version.
"Prompts are not shown if stdout/stderr are not a TTY, or when the `--no-prompt` flag is passed"
(https://docs.deno.com/runtime/reference/permissions/).

**Isolation between tenants.** One process per app, each with its own flags: no file, network, environment or
subprocess access unless granted. Two grants defeat the model: with `--allow-run`, "A subprocess runs as a separate
program with its own permissions"; `--allow-ffi` code "can issue system calls directly" (security page). The
enforcement "is not dependent on the underlying operating system" (same page), so a runtime bug has no second layer
unless the host adds one.

**Limits.** The permission reference has no CPU or memory flag
(https://docs.deno.com/runtime/reference/permissions/). *(inference)* Limits come from the host: cgroups or `setrlimit`
on the child, and killing it on a deadline.

**Outbound network.** `--allow-net=example.com:80`, IPs and `*.example.com` wildcards; "Hostnames do not allow
subdomains, unless explicitly listed"; `--deny-net` "take[s] precedence" (permissions reference). One gap to close:
"no `--allow-net` is required to fetch remote modules" in the static import graph (security page), from default hosts
`deno.land, jsr.io, esm.sh, raw.esm.sh, cdn.jsdelivr.net, raw.githubusercontent.com, gist.githubusercontent.com`
unless `--allow-import` narrows them (permissions reference). *(inference)* Forcing traffic through a host proxy means
allowing only the proxy's address.

**TypeScript, npm, bundler.** Deno runs TypeScript and resolves npm packages itself; the docs' advice for untrusted
code is a frozen lockfile and `--cached-only`, so the fetch of dependencies happens in a separate, earlier step
(security page).

**Platforms and size.** Linux x86_64 and ARM64 (`*-unknown-linux-gnu`), macOS and Windows; images in `debian`,
`ubuntu`, `alpine`, `distroless` and `bin` variants
(https://github.com/denoland/docs/blob/main/runtime/getting_started/installation.md). The
latest release's zips are 43,134,427 bytes (linux x64) and 40,977,444 (linux arm64), read from the download's
`Content-Length` on 2026-12-10
(https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip); the unpacked size was
not measured.

**Replicas.** *(inference)* A child process belongs to the replica that started it; an always-on app needs one owner
per app (a lease) or a routing layer.

**Who runs it.** Deno Subhosting "lets Software as a Service (SaaS) providers securely run code written by their
customers" on Deno Deploy's infrastructure; the page does not name the isolation layers and carries the notice "Deno
Deploy will be sunset in April 2027" (https://docs.deno.com/subhosting/manual/). Supabase's edge-runtime is "A web
server based on Deno runtime", MIT, "Beta Software", with a main runtime and user runtimes where "Limits are required
to be set such as: Memory and Timeouts" (https://github.com/supabase/edge-runtime); its launch post says user workers
are "separate JS contexts (V8 isolates)" with defaults of 150 MB and 60 s
(https://supabase.com/blog/edge-runtime-self-hosted-deno-functions, 2023-04-11).

## 5. A Bun subprocess under OS confinement

**Bun itself confines nothing.** The request for "sandboxing permissions" has been open since 2023-10-20; a
contributor's reply: "something we have talked about doing in the future, but in a potentially different way"
(https://github.com/oven-sh/bun/issues/6617). A 2026 request for "a secure sandbox runtime for AI agent code
execution" was closed as its duplicate (https://github.com/oven-sh/bun/issues/25929). What `Bun.spawn` offers:
`timeout` and `killSignal`, `resourceUsage()`, and on Linux `cgroup`: "The child joins the cgroup before it begins
executing, so limits configured on the cgroup (memory, pids, CPU) apply from the first instruction … Creating cgroups
typically requires root or a delegated subtree" (https://bun.com/docs/runtime/child-process).

**What a Docker container may do without extra privileges.** The product's service runs with
`security_opt: no-new-privileges:true`, `cap_drop: ALL`, `read_only: true`, a `/tmp` tmpfs and `USER bun`
(`docker-compose.yml`, `Dockerfile`). Docker's default seccomp profile
(https://github.com/moby/profiles/blob/main/seccomp/default.json):

- allows `bpf`, `clone3`, `mount`, `setns`, `umount2`, `unshare` only with `CAP_SYS_ADMIN`, and `clone` without it
  only when no namespace flag is set (mask `2114060288`, which is `CLONE_NEWNS | NEWCGROUP | NEWUTS | NEWIPC | NEWUSER |
  NEWPID | NEWNET`); `pivot_root` is not on the allow list ("Deny `pivot_root`, should be privileged operation",
  https://docs.docker.com/engine/security/seccomp/);
- allows unconditionally `seccomp`, `prctl`, `setrlimit`, `prlimit64`, `landlock_create_ruleset`,
  `landlock_add_rule` and `landlock_restrict_self`.

So, inside that container:

- **bubblewrap** (LGPL, https://github.com/containers/bubblewrap/blob/main/COPYING): it builds its sandbox from user
  namespaces, and its setuid mode "has been removed"; it is "not a complete, ready-made sandbox with a specific security
  policy … the level of protection … is entirely determined by the arguments passed"
  (https://github.com/containers/bubblewrap/blob/main/README.md). *(inference)* It cannot start under the default
  profile. Docker's own example of `unshare --user` passes `--security-opt seccomp=unconfined` (Docker seccomp page).
  A sandbox built on bubblewrap documents the same wall: its `enableWeakerNestedSandbox` mode "enables it to work
  inside of Docker environments without privileged namespaces. This option considerably weakens security"
  (https://github.com/anthropic-experimental/sandbox-runtime/blob/main/README.md). Debian's package is 142 kB installed
  (https://packages.debian.org/trixie/amd64/bubblewrap).
- **nsjail** (Apache-2.0): namespaces, rlimits, cgroups and seccomp-bpf in one tool; its README's Docker example is
  `docker run --privileged` (https://github.com/google/nsjail/blob/master/README.md). A self-hosted product that uses it
  for user scripts documents that a non-privileged container "blocks nsjail through the runtime's default seccomp
  profile", and that its lighter `unshare` mode "requires `privileged: true` in Docker" for `--mount-proc`
  (https://www.windmill.dev/docs/advanced/security_isolation).
- **Landlock, seccomp, rlimits**: usable. "Landlock empowers any process, including unprivileged ones, to securely
  restrict themselves"; "For unprivileged processes, setting the no_new_privs attribute is required"; file hierarchies
  from Linux 5.13, TCP bind and connect "to only a set of allowed ports" from ABI 4, UDP from ABI 10; "the object is a
  TCP or UDP port", not an address (https://docs.kernel.org/userspace-api/landlock.html). *(inference)* These restrict a
  child's files and sockets but give it no private PID, mount or network namespace, and depend on the host's kernel.
- **cgroups**: `Bun.spawn`'s `cgroup` needs "root or a delegated subtree"; with a read-only root and no capabilities
  the container has neither *(inference)*. The compose file already limits a whole service (`mem_limit`, `cpus`).
- **A sibling container**: Compose's `internal: true` "lets you create an externally isolated network"
  (https://docs.docker.com/reference/compose-file/networks/); the compose file uses exactly this for its speech service,
  "its network reaches only the app" (`docker-compose.yml`). *(inference)* A sandbox service on such a network can
  reach only the app, which is then the proxy for all egress, and takes its own `cap_drop`, `read_only`, `mem_limit`
  and `cpus`, with no privilege beyond what Docker Compose already has. It is one container for all tenants unless the
  server can start containers, which needs the Docker socket; the product's own ADR notes "Docker's group is root on
  that computer for whoever is in it" (`docs/adr/0169-agents-containers.md`).

**gVisor** (Apache-2.0). "Containers are not a sandbox … using them to run untrusted or potentially malicious code
without additional isolation is not a good idea"; gVisor is "an application kernel … written in a memory-safe language
(Go)" with an OCI runtime `runsc` (https://github.com/google/gvisor/blob/master/README.md). It is installed on the
host: "configure Docker to use `runsc` by adding a runtime entry to your Docker configuration (e.g.
`/etc/docker/daemon.json`) … `sudo runsc install`", then `docker run --runtime=runsc`
(https://github.com/google/gvisor/blob/master/g3doc/user_guide/quick_start/docker.md). "gVisor supports x86_64 and
ARM64, and requires Linux 5.6+" (https://gvisor.dev/docs/user_guide/install/). The default `systrap` platform "is a
better choice when running inside a VM, or on a machine without virtualization support"
(https://github.com/google/gvisor/blob/master/g3doc/architecture_guide/platforms.md). Its
`--rootless` mode has no `create`, no Netstack and ignores cgroup errors
(https://github.com/google/gvisor/blob/master/g3doc/user_guide/rootless.md). Known users include Google, OpenAI, Modal,
Cloudflare, DigitalOcean, Docker and Anthropic (https://github.com/google/gvisor/blob/master/ADOPTERS.md).
*(inference)* It is optional by nature: a self-hoster installs it on the host and a compose service opts in; the image
cannot bring it.

**Firecracker** (Apache-2.0). A VMM "that uses the Linux Kernel Virtual Machine (KVM) to create and run microVMs",
built for "AWS Lambda and AWS Fargate"; "The overall security … depends on a well configured Linux host operating
system" (https://github.com/firecracker-microvm/firecracker/blob/main/README.md). "Firecracker requires read/write
access to `/dev/kvm`"; on EC2 that means a `.metal` type or one with nested virtualization; "supports **x86_64** and
**aarch64** Linux" (https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md). Boot "<=
125 ms" to guest user space and "<= 5 MiB" overhead per microVM
(https://github.com/firecracker-microvm/firecracker/blob/main/SPECIFICATION.md). In Docker, "by default a container is
not allowed to access any devices", so `/dev/kvm` must be passed with `--device`
(https://docs.docker.com/engine/containers/run/). Each microVM also needs a guest kernel and root filesystem (getting
started).

**On the host instead of in the container.** Unprivileged user namespaces may be restricted there too: Ubuntu
introduced "restricted unprivileged user namespaces", controlled through AppArmor, in 23.10
(https://ubuntu.com/blog/ubuntu-23-10-restricted-unprivileged-user-namespaces).

**macOS.** bubblewrap, nsjail, gVisor and Firecracker are Linux tools. The product's own ADR names Seatbelt
(`sandbox-exec`) for macOS and "Windows: not available" (`docs/adr/0030-runner-isolation.md`, level 2, status
"Proposed"). The native bundle is one Bun process with PGlite (`docs/adr/0060-one-command-install.md` §2).

**Everything else** follows from it being Bun: TypeScript, npm packages and the bundler work as in the server; code is
replaced by killing and respawning the child; the child is local to the replica that spawned it *(inference)*.

## 6. The product's own runner

**What it is.** "one JavaScript bundle (`agentes-runner.mjs`) that runs on Node 22+ or Bun on Linux, macOS and
Windows", connected by an "Outbound WebSocket" to the server; requests are `exec`, `read`, `write`, `list`, `push` and
later additions (`docs/adr/0025-connected-computers.md` §5; code in `apps/server/runner/`). The image builds the bundle
and serves it for download; it does not run it (`Dockerfile`).

**What it isolates.**

- Single-user mode (any OS): "Commands run as the user that runs the runner … A shell command can reach anything that
  user can"; each agent has its own folder, and file tools refuse paths outside it
  (`docs/adr/0025-connected-computers.md` §5). "isolation is the machine owner's choice (dedicated user, container, VM)"
  (same ADR, Consequences).
- System mode (Linux, root, `docs/adr/0057-system-mode-agent-users.md`): "A root supervisor that runs no agent code"
  and one worker per agent; each agent is an OS user `ag-<id8>` launched through `systemd-run --scope
  --slice=agents-<uid>.slice -- setpriv …` with a minimal environment; a worker's frames are accepted only for its own
  requests; no worker holds the machine token. Limits are shared, not per agent: "no agent has memory or CPUs of its
  own", `TasksMax=4096` and `CPUWeight=100` per agent slice, `agents.slice` `MemoryMax=75%` (50% on the server's own
  computer), "No `CPUQuota`".
- Local network: an nftables guard lets an agent reach "a local listener only when that listener was made inside its
  own slice" (`apps/server/runner/loopback-guard.ts`).
- Outbound network: not filtered by default. "The organization's network mode for computers (no internet, some
  domains, open)" was removed: "a connected computer is on its own network"
  (`docs/adr/0077-connected-computers-only.md` §1). A root-configured `networkLauncher` hook can place an agent's
  processes in another network context; "No helper is configured by default" (`docs/adr/0030-runner-isolation.md`,
  addendum).
- OS sandbox per command (bubblewrap, Seatbelt): level 2 of `docs/adr/0030-runner-isolation.md`, whose status is
  "Proposed"; no `protected` column exists in `packages/db/src/schema/agents.ts`.
- Containers per agent: rootless Podman (`docs/adr/0169-agents-containers.md`, "Proposed") and each agent's own
  rootless Docker daemon and KVM access (`docs/adr/0209-agents-docker-and-kvm.md`, "Accepted (built)").

**Does a self-hosted server already have one?** Sometimes. "The machine that runs agentes.chat is also a computer for
its agents … on by default: the wizard asks": yes "on Linux, as root with systemd … apt-get and 4 GB of memory or
more"; on a Mac yes "with commands off unless the person says yes (they run as the person there)"; skipped "while
sign-up is open or with `MACHINE_PROVISIONING=external` … on Linux without root or without systemd, inside the image".
It is installed on the host, not in a container: "A container isn't used, because Chrome's sandbox doesn't start in a
container with dropped capabilities and the default seccomp and AppArmor profiles". It serves "Only organizations the
installation's first account … made and is still an owner or an admin of", with uid blocks that allow "100
organizations in the default range". The hosted service "never sets `HOST_COMPUTER_TOKEN`: each Cloud workspace has a
machine of its own" (`docs/adr/0060-one-command-install.md` §3). "A server with no connected computer gives its agents
none" (`docs/adr/0077-connected-computers-only.md`, Consequences), and an offline one fails: "tools fail with 'the
computer <name> is offline'" (`docs/adr/0025-connected-computers.md` §6).

**Against the question's columns.** License: the repository's own (AGPL-3.0-only). Load, replace, stop: `exec` and
background tasks (protocol 4) exist; an always-on hosted app is not one of the runner's concepts today *(inference)*.
Isolation unit: the agent, and through the runner the organization; an app written by one agent would run as that
agent's OS user, beside that agent's sign-ins, secrets and files *(inference from ADR 0057)*. Limits: shared slices as
above. Network: open by default. npm and bundler: whatever toolchain the computer has. Platforms: system mode is Linux
with systemd; macOS and Windows have single-user mode only. Replicas: "The replica holding the socket executes
requests. Another replica writes the request to `machine_rpc`" (`docs/adr/0025-connected-computers.md` §5).
Production use: this product, for agents' commands; the ADRs do not describe it as a boundary for code that serves
other tenants' traffic.

## What could not be established

- Whether the open-source workerd applies a Dynamic Worker's `limits { cpuMs, subRequests }` at all. The sources say
  the local server "doesn't enforce CPU time" and uses "null limit enforcers"; the code path for `limits` was not read.
- Any per-isolate memory cap in self-run workerd, and what happens when one isolate exhausts the process's memory.
- Cold start and idle memory of the standalone workerd binary, of QuickJS-in-WebAssembly under Bun, of a Deno
  subprocess and of a confined Bun subprocess: only the makers' own figures for workerd isolates (hosted), native
  QuickJS and Firecracker were found; none was measured here.
- The size of the `cloudflare/workerd` Docker image, of Deno's unpacked binary, and of `runsc` and Firecracker
  binaries. GitHub's API was rate-limited during this research.
- Whether `@cloudflare/worker-bundler` runs under Bun, and how workerd obtains esbuild for `wrangler.json` projects.
- Whether quickjs-emscripten is tested against Bun 1.4.x: the README lists Bun as supported without a version.
- Whether `@isolated-vm/experimental` has memory and time limits yet, and its state under Bun on Linux (the fixed
  report was macOS).
- Whether Deno accepts V8 heap flags that would act as a memory limit: not confirmed in the pages read.
- The glibc version of the product's base image against workerd's "glibc 2.35+".
- Whether Landlock is enabled on the kernels self-hosters and the hosted service actually run, and whether Docker's
  AppArmor profile changes any of the seccomp findings above.
- How Deno Deploy and Subhosting isolate tenants underneath: the Subhosting page does not say.
- No source was found of anyone other than Cloudflare running workerd as the boundary for third parties' untrusted
  code.
- What the runner's proposed OS sandbox (ADR 0030 level 2) would look like when built: only the ADR's outline exists.
