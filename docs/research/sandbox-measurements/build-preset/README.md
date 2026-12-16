# Cloudflare's Node polyfill preset in an app's build, with Bun's bundler

A throwaway measurement, beside the one of an app's build (`../build/`). It asks whether the build of an app should
start from the polyfill preset Cloudflare maintains for its Workers runtime (`@cloudflare/unenv-preset` over `unenv`)
or keep the platform's own small set: one rule for `require()` of built-ins, the module's address, and the fixes for
the places where the runtime answers differently from Node. Nothing here is product code. The authoring package in
`platform/` is a stand-in written for this measurement.

## Verdict

**Start from the preset, and keep every piece of the platform's own set beside it.** The preset does not replace
any of them.

- It can be applied through `Bun.build`. All four parts work through one plugin of 46 lines and one generated module
  imported first. Only one thing of Cloudflare's own plugin does not carry over, its handling of `require()`, and the
  platform's rule takes its place.
- At the compatibility date the build uses (2026-11-01), and at any date from 2026-03-17 on, three of the four parts
  are empty: the preset replaces no built-in, injects no global and adds no polyfill, because the runtime has all 69
  built-in modules itself. What is left is a list and twelve aliases, and both were measured to matter:
  - **the list of which names are built-ins.** The platform's rule as first measured takes Bun's list, which also has
    `ws`, `undici` and `bun`. An app that asks for the npm package `ws` or `undici` then does not load
    (`No such module "node:ws"`). With the preset's list it loads.
  - **the alias of `node-fetch` to the runtime's own `fetch`.** Without it a real `googleapis` call returns wrong
    answers without any error (JSON left as text, the second page lost, an upload's id `undefined`). With it all five
    calls are right.
- It closes none of the five gaps. With the preset on, removing any one fix brings exactly that gap back.
- It costs nothing measurable: the WhatsApp app's bundle is the same bytes either way, the `googleapis` app's is
  232 kB smaller, and build and load times are inside each other's spread.

What the platform would have to write itself to do without the preset is small too: a correct list of built-ins and
one alias of four lines (measured: the `googleapis` call is right with it). The preset is chosen because that list
and those aliases are then Cloudflare's to keep right for each compatibility date, not because the platform could not
write them. Its cost is two more pinned packages in the build (`unenv` is a release candidate, pinned exactly by the
preset), and aliases that replace a package an app installed without saying so.

Three findings change what the design assumes; they are in [What this changes](#what-this-changes).

## What was asked

1. Whether the preset can be applied: each of its four parts (`alias`, `inject`, `external`, `polyfill`) through
   `Bun.build`, and the size of any workaround.
2. Whether it changes anything: the `googleapis` app and the WhatsApp library's app built both ways.
3. Whether the platform's fixes are still needed with the preset on: the five gaps, each with its fix removed.
4. Whether a fix harms a caller that does not need it: each fix behind a probe, the WebSocket one narrowed, the same
   calls with and without the fixes in workerd and in Node.
5. A second compatibility date and a second workerd.
6. One real call: `googleapis` against a stand-in server.
7. Whether the fix for `new WebSocket(url, { headers })` and the authoring package's own opener can be written one
   on the other.

## How to run it

```sh
for d in deps/workerd deps/workerd-newest deps/preset; do (cd $d && bun install --ignore-scripts); done
./run.sh        # ONLY=parts,names,apps,cost,gaps,callers,dates,call picks sections; SKIP_INSTALL=1; REPS=7
```

Docker, the product's image (`ghcr.io/agentes-chat/agentes:latest`) and `node:24-slim`. The output of the run
reported here is `out/x86_64.txt`; every answer a probe gave is kept whole in `out/results/`.

Five containers, one after the other (`run.sh`). The first installs the apps' packages and is the only one with a
network; no lifecycle script runs. The second is the stand-in for every outside server (`standin.ts`), with no
network but its own loopback. The third builds and runs everything in workerd, read-only and with no capabilities,
sharing the stand-in's loopback and nothing else. The fourth runs the same bundles in Node. The fifth sets the
answers side by side.

| File | What it is |
| --- | --- |
| `stage-bundle.ts` | The bundling stage. `platformRule` is the platform's rule as first measured; `presetRule` applies the preset. Options choose the rule, the date, the fixes and how `require()` is handled. |
| `platform/@agenteschat/app/fixes/` | The fixes, one file each, each behind its probe. `../shims.ts` is the fixes as first measured, kept for the comparison. |
| `platform/@agenteschat/app/websocket.ts` | The opener. |
| `probes/calls/` | The five gaps, 141 calls a caller might make around them, and the opener. |
| `probes/parts/`, `probes/call/`, `probes/small/`, `probes/cost/` | One read through each part of the preset; the `googleapis` call; the smallest app; what stands in for a fix when the cost of loading is measured. |
| `apps/` | `huge` (googleapis) and `large` (the WhatsApp library) from the measurement of the build, and `names` (asks for `ws` and `undici`). |
| `driver.ts`, `workerd.ts`, `node-run.mjs` | What builds, runs and compares. |

Where it ran: x86_64, kernel 7.3.7, 4 CPUs and 3 GB given to the container, Bun 1.4.4, workerd 1.20261209.1 (the one
measured before) and 1.20261214.1 (the newest release that day), V8 16.0.141.12, Node 24.22.3, `unenv` 2.0.0-rc.24,
`@cloudflare/unenv-preset` 2.16.2. The apps' packages: googleapis 160.0.0, googleapis-common 8.0.3,
google-auth-library 10.5.0, gaxios 7.1.3, node-fetch 3.3.2, zapo-js 1.12.2, zod 4.6.7, ws 8.23.2, undici 7.30.5.
Builds are for compatibility date 2026-11-01 with no flag unless a line says otherwise.

**The machine was shared.** It has 12 CPUs; two other measurements and unrelated services ran on it at the same time,
with a load average near 5. Every timing was taken 7 times (11 for the cost of loading, 5 for the real call) and is
given as the median with the lowest and highest in brackets. Where ways are compared, the runs go round the ways,
one of each per round, so that the machine's other work falls on all alike. Timings still moved by a fifth from one
whole run to the next; no difference smaller than that is claimed.

## The preset, and what is in it at each date

`defineEnv({ presets: [getCloudflarePreset({ compatibilityDate, compatibilityFlags })], npmShims: true }).env` gives
four parts: `alias` (a name to another), `external` (names to leave for the runtime), `inject` (globals to set) and
`polyfill` (modules to load first). Cloudflare applies them in wrangler's esbuild plugin
(`hybrid-nodejs-compat.ts`), which this measurement follows part by part.

What the preset gives depends on the date, because it sends a built-in to a file of its own only while the runtime
lacks it (`preset-parts.ts`):

| Date | Built-ins left to the runtime | Built-ins sent to the preset's files | Globals injected | Polyfills |
| --- | --- | --- | --- | --- |
| 2024-09-23 and 2025-06-01, `nodejs_compat` | 36 | 33 (among them `fs`, `http`, `https`, `os`, `process`, `child_process`) | `process`, `console` | 1 |
| 2025-09-15, `nodejs_compat` | 48 | 21 | `process`, `console` | 1 |
| 2026-01-29, `nodejs_compat` | 60 | 9 | `process` | 1 |
| 2026-03-16, `nodejs_compat` | 61 | 8 (`child_process`, `perf_hooks`, `readline`, `readline/promises`, `repl`, `tty`, `v8`, `worker_threads`) | none | 1 |
| 2026-03-17 and later, with or without the flag | 69 | **0** | **none** | **0** |

At every date it also aliases npm packages, twelve at the build's date: `node-fetch`, `node-fetch-native`,
`cross-fetch` to a module that hands out the runtime's `fetch`; `isomorphic-fetch` and two `/polyfill` entries to an
empty module; `whatwg-url` (and its `webidl2js-wrapper`) to the runtime's `URL` with the package's other functions
as stubs that throw "not implemented"; `inherits` to `util.inherits`; `fsevents` to a stub; `debug` and `sqlite` to
themselves.

So at the date the build uses, the preset is a list of 69 names and those aliases. The polyfills it is named for are
all behind 2026-03-17.

## Whether it can be applied

Yes. `presetRule` in `stage-bundle.ts` is 46 lines.

| Part | Through `Bun.build` | Workaround |
| --- | --- | --- |
| `alias` and `external`, built-ins | A plugin's `onResolve` answers `{ path, external: true }`. | None. |
| `alias`, built-ins and packages sent to a file | `onResolve` answers the file, found with `Bun.resolveSync(target, <where the preset is installed>)`. | None. An alias whose package is not installed is skipped, as in Cloudflare's plugin. |
| `inject` | Bun's bundler has no `inject` option. The stage writes one module that imports each source and sets `globalThis.<name>`, and the entry imports it first. | 5 generated lines at 2025-06-01; none at the build's date. Cloudflare's plugin sets `globalThis` the same way and uses esbuild's `inject` only to get its modules in first. |
| `polyfill` | An import in the same first module. | None. |
| `require()` of a built-in | Cloudflare's plugin makes a module `import libDefault from '<name>'; module.exports = libDefault;`. | **Does not carry over; see below.** |

Checked by one read through each part (`probes/parts`) in workerd 1.20261209.1:

- Built for 2025-06-01 with `nodejs_compat`, where the preset does real work: all eight reads answer, both with
  Cloudflare's way for `require()` and with the platform's (`os` and `fs` from the preset's files, `node-fetch` as 38
  characters of source, `require("inherits")`, the injected `process` reporting Node 22.14.0, `console.Console`, the
  `performance` polyfill). The same sources with the platform's rule alone do not load there:
  `No such module "node:fs"`.
- Built for 2026-11-01: all eight answer with the preset. With the platform's rule alone seven answer and
  `require("inherits")` throws (`Dynamic require of "inherits" is not supported`), since nothing aliases it and the
  app did not install it; `node-fetch` is the real package (8,234 characters, a 230 kB bundle against 7 kB).

**The one part that does not carry over.** Cloudflare's module for a `require()` of a built-in carries the built-in's
own name. In esbuild its inner import then goes to the runtime. In Bun's bundler it resolves to the module itself:
the bundle holds `require_events` calling `require_events()`, and the first `require("events")` in a CommonJS
package throws a TypeError. Giving the module a name of its own (`required:<name>`, one line) makes it work, but
then every `require()` of a built-in anywhere in the bundle is a static import of the whole bundle: one package that
asks, inside a `try`, for a built-in the runtime does not have stops the bundle from loading at all
(`No such module "node:made-up-module"`). The platform's rule (`process.getBuiltinModule(name)`, throwing
`ERR_UNKNOWN_BUILTIN_MODULE` when there is none, as Node does) has neither problem, so it stays, with the preset's
list of names in place of Bun's.

**Which names are built-ins.** Bun's `builtinModules` has 76 names, among them `ws`, `undici`, `bun`, `bun:sqlite`.
The app `names` asks for the npm packages `ws` and `undici`:

| Rule | `ws` and `undici` become | Loads |
| --- | --- | --- |
| The platform's rule alone, Bun's list | `node:ws` and `node:undici`, left for the runtime (a 10 kB bundle) | No: `No such module "node:ws"` |
| The preset's list, then the platform's rule and fixes | the packages (965 kB) | Yes |

## Whether it changes anything

Each app built each way, 7 times, the ways taken in rounds; then each bundle started in workerd 1.20261209.1 and
asked for what it declares, 7 times.

| App `huge` (googleapis) | Bundle | Bundling stage | of which `Bun.build` | Peak | Loads and declares |
| --- | --- | --- | --- | --- | --- |
| The platform's rule and fixes | 28,014,663 bytes | 291 ms (269 to 353) | 252 ms (222 to 315) | 446 MB | "Drive", 788 ms (706 to 981) |
| The preset, then the platform's rule and fixes | 27,782,396 bytes | 312 ms (287 to 364) | 253 ms (237 to 292) | 445 MB | "Drive", 787 ms (702 to 846) |
| The preset, `require()` Cloudflare's way with its own name, the fixes | 27,780,110 bytes | 313 ms (266 to 323) | 250 ms (209 to 266) | 446 MB | "Drive", 750 ms (717 to 871) |
| The preset alone, no fix | 27,771,672 bytes | 322 ms (285 to 360) | 258 ms (231 to 300) | 445 MB | "Drive", 581 ms (532 to 698) |
| The platform's rule, no fix | 28,006,219 bytes | 281 ms (271 to 312) | 240 ms (230 to 265) | 445 MB | "Drive", 576 ms (534 to 684) |

| App `large` (the WhatsApp library) | Bundle | Bundling stage | of which `Bun.build` | Peak | Loads and declares |
| --- | --- | --- | --- | --- | --- |
| The platform's rule and fixes | 5,961,571 bytes | 161 ms (132 to 207) | 134 ms (124 to 182) | 140 MB | "Inbox", 305 ms (286 to 323) |
| The preset, then the platform's rule and fixes | 5,961,571 bytes, **the same bytes** | 181 ms (169 to 194) | 140 ms (135 to 150) | 148 MB | "Inbox", 309 ms (266 to 401) |
| The preset alone, no fix | 5,952,912 bytes | 177 ms (173 to 203) | 142 ms (137 to 162) | 148 MB | **No**: `fileURLToPath(undefined)`, the module's address |
| The platform's rule, no fix | 5,952,912 bytes, the same as the row above | 145 ms (132 to 159) | 137 ms (124 to 151) | 140 MB | **No**, the same |

- **Both load and declare** with the preset and the platform's fixes.
- **Which modules resolve differently.** In `large`, none: the bundles are byte for byte the same. In `huge`, one:
  `node-fetch` goes to the preset's module (23 lines over the runtime's `fetch`) and no longer to the package. With
  it leave 21 files of six packages (`node-fetch`, `fetch-blob`, `formdata-polyfill`, `data-uri-to-buffer`,
  `node-domexception`, `web-streams-polyfill`) and the 11 built-in imports only they made. No built-in is decided
  differently: the two rules spell them `fs` and `node:fs`, the same module to the runtime.
- **Size**: 232 kB less for `huge` (0.8%), nothing for `large`.
- **Build time**: loading and calling the preset adds about 20 ms to the stage (161 to 181 ms for `large`), inside
  the spread for `huge`. Peak memory is 8 MB higher for `large`.
- **Load time**: the same. What does move load time is the fixes, with or without the preset: see
  [what the fixes cost](#what-the-fixes-cost-when-a-bundle-loads).

The `huge` bundle is not byte-stable: the same build gave sizes a few hundred bytes apart from one run to the next
(27,782,374 to 27,782,396). The `large` bundle was the same bytes every time.

## Whether the platform's fixes are still needed

Yes, every one. The five gaps, in workerd 1.20261209.1 at 2026-11-01 (`probes/calls`, `/gaps`):

| Build | 1 `import.meta.url` | 2 `promisify(generateKeyPair)('x25519')` | 3 `new WebSocket(url, { headers })` | 4 `buffer.utf8Write(text, 8)` | 5 `require()` of a built-in in a CommonJS package |
| --- | --- | --- | --- | --- | --- |
| Nothing at all | `undefined` | TypeError `ERR_INVALID_ARG_TYPE` | SyntaxError | RangeError `ERR_OUT_OF_RANGE` | Error, dynamic require |
| The platform's rule and fixes | works | works | works | works | works |
| The preset alone, Cloudflare's plugin line for line | `undefined` | TypeError | SyntaxError | RangeError | TypeError |
| The preset alone, its `require()` module renamed | `undefined` | TypeError | SyntaxError | RangeError | works |
| The same, with a `require()` of a missing built-in in the bundle | does not load | | | | |
| The preset with every fix | works | works | works | works | works |
| The preset, fix 1 removed | **`undefined`** | works | works | works | works |
| The preset, fix 2 removed | works | **TypeError** | works | works | works |
| The preset, fix 3 removed | works | works | **SyntaxError** | works | works |
| The preset, fix 4 removed | works | works | works | **RangeError** | works |
| The preset, rule 5 removed, `require()` left alone | works | works | works | works | **Error** |
| The preset, rule 5 replaced by Cloudflare's way, renamed | works | works | works | works | works, but see above |

The preset touches none of the five. They are differences inside modules the runtime provides itself, and at this
date the preset leaves all of those to the runtime.

## Whether a fix harms a caller that does not need it

The fixes were rewritten for this, one file each in `platform/@agenteschat/app/fixes/`:

| Fix | Its probe | What it changes where the probe finds the gap | Lines |
| --- | --- | --- | --- |
| `buffer-write` | One write at offset 4 of an 8-byte buffer, per method. | Only the call the runtime gets wrong (an offset past 0 and no length) is given the length; every other call goes to the runtime as it came. | 15 |
| `generate-key-pair` | `generateKeyPair` with a made-up key type and a callback: Node refuses the type, a runtime with the gap refuses the callback. No key is made. | `promisify.custom` on `generateKeyPair`, so the promisified call works. | 14 |
| `websocket-headers` | None at load. Each `new WebSocket(url, <an object>)` is first given to the runtime as it came. | Only when the runtime refuses the object, and the address and protocols would pass in the runtime's own form: with `headers`, the socket is opened by the opener; without, the runtime's constructor gets `protocols` alone. Any other call never leaves the runtime's constructor, which stays the global behind a `Proxy`. | 77, and the opener's 20 |
| the module's address | `import.meta.url ?? "file:///app/server.js"` in the bundle's first line, read once. | The bundle's reads of `import.meta.url`, `.filename` and `.dirname` go to that. | 1 line and 3 defines in the stage |

141 calls (`probes/calls`, `/calls`): 4 of the module's address, 9 of key pairs in every form, 27 ways to make and
use a WebSocket (the constructor's name and length, a subclass, `instanceof`, the runtime's own form, Node's form
with headers, with protocols, with both, a refusal, an address that is not one, bytes, two listeners, `onmessage`
set twice), 97 writes (each of the seven write methods with 13 argument lists, and six around them), and 4 of
`require()`. Each bundle ran in both
workerds and in Node; Node's answer is the reference.

| | workerd 1.20261209.1 | workerd 1.20261214.1 | Node 24.22.3 |
| --- | --- | --- | --- |
| Calls answered differently from Node with no fix | 82 | 80 | |
| The fixes as first measured: now as Node | 17 | 16 | |
| The fixes as first measured: calls that were right and no longer are | **5** | **5** | 12 of 137 calls changed |
| The fixes behind probes: now as Node | 49 | 48 | |
| The fixes behind probes: calls that were right and no longer are | **0** | **0** | **0 of 137 calls changed** |
| What the probes found | all 7 write methods; key pairs; 7 sockets with headers, 3 with protocols alone | the same, **key pairs not found** | nothing |

- **The fixes behind probes harm no caller**, in either workerd or in Node, where they find nothing and change
  nothing.
- **The fixes as first measured do**: the global `WebSocket` became another function (its name, a call without
  `new`, a subclass and a socket's `constructor` all changed), and in Node, where the runtime needs no fix, every
  socket opened with headers stopped working.
- **What they leave as it was** (33 calls on the older workerd, none made worse): a direct
  `generateKeyPair('x25519', callback)`, which no fix can reach because a module's exports cannot be replaced; and
  edge arguments of the write methods (an offset given as `"8"` or `1.5`, a length past the end, the error's code
  where both throw), which are the runtime's own differences and outside the gap.
- **A probe stops acting when the runtime is fixed.** workerd 1.20261214.1 has gap 2 fixed: the probe finds nothing,
  the fix does nothing, and the direct callback form works there too.
- Three things had to be right for the WebSocket fix to pass for the runtime's own socket: the runtime itself calls
  a socket's `on<event>` property when an event is dispatched (Node does not), so the stand-in socket must not call
  it a second time; a socket opened by `fetch` has an empty `protocol` and no `url`, so both are set from the
  answer; and an address that is not one must fail as the runtime's own constructor fails, not as a refusal.

### What the fixes cost when a bundle loads

Start of workerd to the declaration, 11 times, the ways taken in rounds.

| | The smallest app, 1.20261209.1 | The smallest app, 1.20261214.1 | The `huge` app, 1.20261209.1 |
| --- | --- | --- | --- |
| No fix | 27 ms (26 to 36) | 30 ms (27 to 166) | 593 ms (520 to 684) |
| The module's address alone | 27 ms (26 to 30) | 29 ms (28 to 47) | 627 ms (520 to 698) |
| `buffer-write` alone | 30 ms (29 to 39) | 34 ms (31 to 55) | **796 ms (696 to 940)** |
| `generate-key-pair` alone | 35 ms (32 to 43) | 43 ms (35 to 65) | **781 ms (687 to 981)** |
| `websocket-headers` alone | 29 ms (27 to 30) | 31 ms (28 to 41) | 617 ms (531 to 669) |
| All of them | 35 ms (33 to 44) | 39 ms (34 to 50) | **835 ms (715 to 971)** |
| All of them, starting from the preset | 34 ms (33 to 41) | 40 ms (34 to 51) | 768 ms (701 to 917) |
| **All of them, as a module of their own beside the bundle** | 34 ms (33 to 39) | 37 ms (35 to 57) | **596 ms (536 to 661)** |
| In place of a fix: an error of the bundle's own, thrown and caught | 28 ms (26 to 30) | 29 ms (28 to 38) | 723 ms (681 to 904) |
| In place of a fix: an error the engine makes, caught | 27 ms (26 to 33) | 30 ms (28 to 38) | 921 ms (821 to 1086) |
| In place of a fix: the buffer fix's probe alone (the runtime's error, caught) | 30 ms (29 to 33) | 32 ms (30 to 36) | 777 ms (695 to 947) |
| In place of a fix: `node:buffer` imported, nothing thrown | 30 ms (27 to 36) | 31 ms (28 to 37) | 594 ms (518 to 672) |
| In place of a fix: the buffer fix's replacement alone, nothing thrown | 29 ms (28 to 34) | 30 ms (29 to 34) | 591 ms (528 to 759) |

- In a small bundle the fixes cost about 8 ms and 8 kB.
- **In the 27 MB bundle they cost about 200 ms, a third of its load**, and it is not the fixes' work: it is the
  first error made while the bundle's own code is running. Any caught error does it, the import and the replacement
  do not, and it is paid once (two probing fixes cost what one does). The two fixes whose probe provokes an error
  pay it; the WebSocket fix, which probes on the first call, does not. Every run made showed it: across six, no fix
  took 553 to 672 ms and all fixes 731 to 928 ms, the difference 130 to 260 ms. Why the engine takes that long was
  not established; turning errors' stacks off around the probes (`Error.stackTraceLimit = 0`) did not remove it
  (tried in two of those runs, then taken out).
- **Given as a module of their own beside the bundle (`fixes.js`, which the bundle imports first), the same fixes
  cost nothing measurable** (596 ms against 593 ms) and close the same five gaps (the row "the fixes as a module of
  their own" in the output). The error is then made in a module of 8 kB.
- An app that makes an error of its own while it loads, or on its first request, presumably pays the same once.
  That was not measured.

## The opener, and the constructor written on it

**The fix is written on the opener, and that is the direction that works.** `websocket.ts` is the opener:
`openWebSocket(url, { headers, protocols })` sends a `fetch` with `Upgrade: websocket`, and either returns the
runtime's own socket, accepted, or throws `WebSocketRefused` with the server's status (0 when nothing answered).
`fixes/websocket-headers.ts` imports it: when a caller asks `new WebSocket(url, { headers })`, the socket the caller
gets waits on the opener, and a refusal becomes the `error` and `close` events the constructor's contract has, with
the refusal, status included, on the error event.

| | workerd, both releases | Node 24.22.3 |
| --- | --- | --- |
| The opener, the server accepts | the runtime's socket (`instanceof WebSocket`), `protocol "chat"`, the headers reached the server | throws `WebSocketRefused`, status 0 |
| The opener, the server answers 403 | `WebSocketRefused`, status 403 | `WebSocketRefused`, status 0 |
| The opener, nothing listens | `WebSocketRefused`, status 0 | `WebSocketRefused`, status 0 |
| The constructor with headers, the server answers 403: what its caller can learn | an `error` event carrying status 403 | an `error` event, no status |

The other direction, the opener written on the constructor, would lose what the opener is for: the constructor
reports a refusal as an event with no status, as Node's own shows, and it hands back the stand-in socket, not the
runtime's.

Two things follow for the authoring package. The opener works only where `fetch` can open a WebSocket: in Node it
always throws, so an app's tests in Node need another path, or the opener needs one of its own there (not written).
And the opener and the fix must be one copy of one module: if the fixes travel as a module beside the bundle, the
opener an app imports has to come from that module too, or there are two `WebSocketRefused` classes.

## A second date and a second workerd

The bundles built for 2026-11-01 (the calls, and both apps built both ways), run elsewhere:

| workerd | Date | Flag | The five gaps, fixes on | The 142 lines of calls | Apps |
| --- | --- | --- | --- | --- | --- |
| 1.20261209.1 | 2026-11-01 | none | 5 as Node | the first row | all four load |
| 1.20261209.1 | 2026-11-01 | `nodejs_compat` | 5 | the same | all load |
| 1.20261209.1 | 2026-12-14 | none | 5 | the same | all load |
| 1.20261209.1 | 2026-08-04 | none | 5 | the same | all load |
| 1.20261209.1 | 2026-08-03 | **none** | **nothing loads**: `No such module "node:buffer"` | | none loads |
| 1.20261209.1 | 2026-08-03 | `nodejs_compat` | 5 | the same | all load |
| 1.20261209.1 | 2026-03-16 | `nodejs_compat` | 5 | 2 differ | `large` loads; `huge` does not: `No such built-in module: node:child_process` |
| 1.20261209.1 | 2025-06-01, 2024-09-23 | `nodejs_compat` | nothing loads: `No such module "node:fs"` | | none loads |
| 1.20261214.1 | 2026-11-01, 2026-12-14 | none | 5 | 2 differ: gap 2 is fixed, and its probe says so | all load |
| 1.20261214.1 | 2025-06-01 | `nodejs_compat` | nothing loads | | none loads |

- **A bundle belongs to its date.** Built for 2026-11-01 it runs the same at any date from 2026-08-04 on, in either
  workerd. Before 2026-03-17 it meets built-ins the runtime does not have yet and does not load.
- **The Node flag.** At 2026-08-03 with no flag nothing loads; with `nodejs_compat` named, the answers are those of
  2026-11-01; from 2026-08-04 the flag is not needed. A Version that names the flag runs the same on either side of
  that date.
- **Older dates are what the preset is for.** The same sources built *for* 2026-03-16, 2025-06-01 and 2024-09-23
  with the preset load and declare there (the preset sent 4, 18 and 18 of `huge`'s imports to files of its own, and
  1, 7 and 7 of `large`'s). With the platform's rule alone they cannot. No build of the platform's uses such a date:
  the date for new builds is the server's, and an existing Version keeps its bundle.
- **The two releases differ in one answer** of the 142: gap 2. Everything else, the other four gaps included, is the
  same five days apart.
- **Which dates a binary refuses.** Two rules, each with its own message. A date after today's (UTC) is refused by
  both binaries: `Can't set compatibility date in the future`. And a date more than 14 days after the binary's own
  is refused: `the newest date supported by this server binary is "2026-12-23"` for 1.20261209.1, `"2026-12-28"` for
  1.20261214.1. So a binary takes dates past its own, up to 14 days, and never one past the day it runs on. Run on
  2026-12-16, both took 2026-12-16 and refused 2026-12-17.

## One real call

`probes/call`: `googleapis` signs in as a made-up service account (a JWT it signs itself, exchanged for a token),
lists a folder in two pages, downloads a file as a stream, asks for a file that is not there, and uploads one in two
parts. The library is told nothing about the stand-in; workerd sends every outbound call to it. The stand-in checks
the assertion's signature and records what arrives.

| Build | First page | Second page | Download | Missing file | Upload | Start to answer, 1.20261209.1 / 1.20261214.1 |
| --- | --- | --- | --- | --- | --- | --- |
| The platform's rule and fixes | status 200, **the body left as text**, no header seen | asked without the page token; nothing | 18,000 bytes | 404, the message is the raw JSON | status 200, **id `undefined`** | 1196 ms (1023 to 1330) / 1011 ms (802 to 1456) |
| The same with one alias of the platform's own, `node-fetch` to the runtime's `fetch` | 2 files, more to come | 1 file | 18,000 bytes | 404, "File not found: missing." | id and name | 829 ms (785 to 905) / 884 ms (816 to 984) |
| The preset, then the platform's rule and fixes | right | right | right | right | right | 874 ms (854 to 913) / 898 ms (846 to 1058) |
| The preset alone | right | right | right | right | right | 650 ms (583 to 760) / 625 ms (575 to 649) |

In every row the stand-in received the right requests: a verified assertion, the bearer token on each call, the
query, a multipart upload of two parts. What went wrong in the first row is on the way back.

**A sixth gap.** In the runtime's `node:http`, an answer's `rawHeaders` is empty while `headers` has the three names
the server sent, in both releases. `gaxios` 7.1.3 imports `node-fetch` when there is no `window`; `node-fetch` 3.3.2
builds the answer's headers from `rawHeaders`; so the library sees no `content-type` and never reads the body as
JSON. Nothing throws. The preset's alias steps around it, and so does the platform's own alias of four lines
(`stand-ins/node-fetch.ts`); neither fixes `rawHeaders`, which any other package reading it still meets.

The first row's time moved most between whole runs (762 ms in the run before this one); the only difference in
time this table supports is that the row without the fixes is lower, which is the cost of loading described above.

## What this changes

Against what the design assumes:

1. **"The build starts from the preset if it works with Bun's bundler."** It works. But at the build's date it
   brings no polyfill at all: a list of names and twelve aliases. The rule for `require()`, the module's address and
   every fix stay the platform's.
2. **"Five gaps, about 60 lines of fixes."** Six gaps: `rawHeaders` is empty in `node:http`. Gap 4 is seven methods,
   not one. Gap 2 is already fixed in the newest workerd, and its fix reaches the promisified call only. And the
   fixes are about 130 lines once the WebSocket one is narrowed (77 and the opener's 20), because narrowing means
   keeping the runtime's constructor and standing in for its socket.
3. **"Fixes are a module put first in every bundle."** Inside a 27 MB bundle their probes cost about 200 ms of
   every load. As a module of their own beside the bundle they cost nothing measurable.
4. **"A fix is accepted only if it acts solely where the runtime differs from Node."** That holds for the fixes
   behind probes: 0 of 141 calls harmed, 0 changed in Node. It did not hold for the fixes as first measured.
5. **"A binary refuses a date past its own newest."** A binary takes dates up to 14 days past its own, and refuses
   any date past the current UTC day. A server's constant date for new builds has to satisfy both.
6. **The platform's rule as first measured has a wrong list of built-ins** (Bun's), which breaks an app that asks
   for `ws` or `undici`, and its one-line bridge answers `undefined` for a built-in the runtime lacks where Node
   throws. Both are corrected here; the stricter bridge is why `huge` does not load at 2026-03-16, where the looser
   one would presumably have let it (not run).
7. **The preset's aliases replace packages an app chose.** `node-fetch` becomes the runtime's `fetch` with
   `FetchError` and `AbortError` both plain `Error`; `whatwg-url` keeps `URL` and `URLSearchParams` and throws "not
   implemented" for the rest. An app that pins one of these packages for a reason gets the alias all the same.

## What was not measured

- arm64. Everything ran on x86_64.
- The stages' own confinement (the launcher with its file and system-call rules, the mirror for installs). The
  containers here have no network after the install, no capabilities and a read-only root, and the install went
  straight to the registry. Nothing measured depends on the launcher.
- The type check, the page script, and the other two apps of the build's measurement.
- A real Google server and a real WhatsApp server. The `large` app is loaded and asked what it declares; it opens no
  connection here.
- Cloudflare's own build (wrangler with esbuild) of the same apps, as a reference bundle.
- Whether an app that makes its first error after loading pays the 200 ms then; and why that error costs what it
  does.
- A fix for `rawHeaders`, and any package other than `node-fetch` that reads it.
- The opener in Node, and the fixes and the opener as one module beside the bundle with an app importing the opener.
- A workerd between the two releases or older than 1.20261209.1, a Bun other than 1.4.4, a date between 2026-03-17
  and 2026-08-03.
- The preset's `inject` with more than the globals of one date: the first module sets them in the order the preset
  lists them, after its imports.
- Reports upstream for the six gaps. None was filed.

## Sources

- `@cloudflare/unenv-preset` 2.16.2 and `unenv` 2.0.0-rc.24, as installed in `deps/preset` (the preset's
  `README.md` in `cloudflare/workers-sdk`, `packages/unenv-preset`; it asks for `unenv` 2.0.0-rc.24 exactly and
  workerd `>1.20260305.0 <2.0.0-0`).
- How Cloudflare applies it: `packages/wrangler/src/deployment-bundle/esbuild-plugins/hybrid-nodejs-compat.ts` in
  `cloudflare/workers-sdk`, as shipped in wrangler 4.173.1.
- Bun's bundler: the plugin API (`onResolve`, `onLoad`, namespaces, the `kind` of an import) and `Bun.build`'s
  options, from Bun's documentation and `bun build --help` of 1.4.4, which lists no `inject`.
- workerd's configuration (`compatibilityDate`, `compatibilityFlags`, `globalOutbound`, modules): `workerd.capnp` in
  `cloudflare/workerd`.
- `node-fetch` 3.3.2 (`src/index.js`, the answer's headers from `rawHeaders`) and `gaxios` 7.1.3 (which `fetch` it
  takes), as installed.
- Everything else is this measurement's own output: `out/x86_64.txt` and `out/results/`.
