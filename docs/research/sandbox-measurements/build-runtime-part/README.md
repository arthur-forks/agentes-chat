# The runtime part beside an app's bundle, the platform's own aliases, and the opener's socket

A throwaway measurement, the third beside `../build/` and `../build-preset/`, whose harness it reuses. It builds what
ADR 0402 §12 and ADR 0408 §9 and §10 decided about an app's build and runs it in workerd and, for comparison, in
Node. Nothing here is product code. The authoring package in `platform/`, the server and every outside service are
stand-ins written for this measurement, with made-up names.

## Verdict

| Decision | Stands as written? |
| --- | --- |
| The runtime part is one module beside the bundle, imported first (ADR 0402 §12) | **Yes.** One copy, one error class for the app and for its packages, 9 to 16 ms at load, nothing measurable on a 27 MB bundle. |
| A refused `fetch` throws a `PlatformError` (ADR 0402 §12, ADR 0408 §4) | **Yes, with one hole to fill**: nothing says what code reads when the server let the call out and the service did not answer. |
| The fetch family goes to a module that keeps `node-fetch`'s error classes (ADR 0402 §12) | **No, not as written.** The runtime's `fetch` and the two error classes are not enough: an upload with the npm package `form-data` is sent as the text `[object FormData]`, with no error. The fuller module tried here (42 lines) closes it. |
| `inherits` and `fsevents` as the preset, no alias for `whatwg-url` (ADR 0402 §12) | **Yes.** |
| `rawHeaders` built from `headers` when empty (ADR 0402 §12) | **Yes.** It harms none of the calls tried. A second difference beside it, `set-cookie`, deserves a fix of its own. |
| `ctx.openSocket`: `protocol`, no `error` after a `close`, `send` refusing over 8 MiB (ADR 0408 §9) | **Yes, all three.** Two sentences about `new WebSocket` given headers are wrong in the app's favour, and the program that copies bytes must pass an end on only after what came before it. |

## How to run it

```sh
./run.sh        # PHASES="measure node report load"; ONLY=<regular expression on a result's name>; SKIP_INSTALL=1; REPS=7
```

It needs Docker and two images, the product's (`IMAGE`, for its Bun) and Node 24 (`NODE_IMAGE`). Only the installs
have a network, with scripts off. Everything else runs with no network, no capabilities, a read-only root, 4 CPUs and
3 GB at most. A full run takes about two and a half minutes. The output kept here is `out/x86_64.txt`, and each
probe's own lines are in `out/results/`.

| Folder or file | What it is |
| --- | --- |
| `platform/@agenteschat/app/runtime.ts` | The runtime part: the wrapped `fetch`, the opener, the error class, and `fixes/`. |
| `platform/@agenteschat/app/aliases/` | What replaces a package. `node-fetch.ts` has two forms, bare (as decided) and fuller. |
| `stage.ts` | The bundling stage. The runtime part goes beside, inside, in both (a mistake to catch) or nowhere. |
| `standin.ts` | The server and the services: refusals, failed calls, answers written byte by byte, sockets closed in every way. |
| `probes/`, `apps/libs/`, `apps/huge/` | The calls asked. Each prints one line a call, compared by `driver.ts`. |

What it ran on: x86_64, kernel 7.3.7, Bun 1.4.4, workerd 1.20261209.1 ("older") and 1.20261214.1 ("newer"),
compatibility date 2026-11-01, Node 24.24.0. The computer was shared and busy, with a load of 13 to 21 on 12 CPUs.
That matters for the times and for nothing else.

## The runtime part as one module beside the bundle

### One copy

`probes/part` reaches the opener through `ctx.openSocket` and through a CommonJS package that calls
`new WebSocket(url, { headers })`, and has both refused. The same answers came from both workerds, from the minified
module and from the runtime part placed inside the bundle (21 of 21 lines each).

| | Beside | In both places, the mistake to catch | No runtime part |
| --- | --- | --- | --- |
| Copies evaluated | 1 | 2 | 0 |
| `ctx.openSocket` refused: `instanceof PlatformError` in the app | true | **false** | true, but the code is `handshake_failed` |
| The package's socket refused: the `error` event's `error` | the same class | **false** | the constructor throws a `SyntaxError` |
| `fetch` refused | the same class | **false** | no throw, a plain 403 |
| `fetch` a package kept while it loaded, refused | the same class | **false** | no `PlatformError` |
| `node:http` refused | an `error` event with the same class | **false** | a plain 403 |

- **"Imports first" holds, though not in the text.** Bun writes the import of the module near the end of the bundle
  (character 27,606,601 of 27,611,053 in the googleapis app). The order is still right, because a module's imports
  run before its own code: a package that keeps `fetch` while it loads keeps the wrapped one. A check that looks for
  the import in the first line would fail.
- A file of the app's own named `agenteschat-runtime.js` is not taken for the module.
- `node:http` is covered without any work, because the runtime builds it on the global `fetch`.

### What a refusal looks like

The server's stand-in marks a refusal with a response header of its own. The numbered protocol needs such a mark, and
the server must take it off a service's own answers, or a service could forge a refusal.

| The call | What code gets |
| --- | --- |
| `fetch`, `ctx.openSocket` | throws the `PlatformError`, with `code`, `what` and `retryable` |
| `node:http` | an `error` event that is the `PlatformError` |
| `new WebSocket(url, { headers })` | an `error` event whose `error` is the `PlatformError`, then a close with 1006 |
| `new WebSocket(url)` | the runtime's own error text with the status 403, then 1006 |
| `EventSource` | an `error` event that says nothing. The wrapper does not reach it |

To a library a refused call is a failed `fetch`: every one threw, and none took it for an answer.

| Library | What the app catches | Where the `PlatformError` is | Calls the server saw |
| --- | --- | --- | --- |
| axios 1.22.0 | an error with the code `host_not_approved` | `cause` | 1 |
| ky 1.14.3 | the `PlatformError` | itself | **3** |
| ofetch 1.5.1 | its `FetchError` | `cause` | **3** |
| openai 6.49.0 | "Connection error." | `cause` | **3** |
| p-retry 7.1.1 | the `PlatformError` | itself | **3** |
| googleapis 160.0.0 | `GaxiosError` with the code `host_not_approved` | one `cause` down | **3** |
| `node-fetch`, through the alias | the `PlatformError` | itself | 1 |

- **Libraries that retry do so for a refusal too.** One refused call can reach the server, and the app's Activity,
  three times. ky, ofetch, openai and p-retry were set to two retries here; googleapis ran with its defaults.
- **`extends Error` can stand.** Making the class extend `TypeError`, as a failed `fetch` does in Node, changed one
  library: p-retry then called once and not three times. googleapis was not tried that way.
- **A service that does not answer has no words yet.** The server dials, so the app's own runtime sees no failure.
  The harness threw what Node throws, `TypeError: fetch failed` with the system's code in `cause`, and libraries read
  it right: axios says `ERR_NETWORK`, `is-network-error` says true. The runtime's own failure is a plain
  `Error: Network connection lost.`, which such checks do not know.

### Nothing else moves

The earlier measurement's 141 calls, with the runtime part and without:

| | Now as Node | Right before and no longer | Still differ |
| --- | --- | --- | --- |
| Older workerd | 41 | **0** | 33 |
| Newer workerd | 40 | **0** | 32 |
| Node, where nothing should change | | **0 of 141 changed** | |

The calls that still differ answer exactly as they did without the runtime part.

### Weight and load

12,432 bytes, 3,927 gzipped (minified 7,266 and 3,036), built in about 10 ms and stored with each Version. Start of
workerd to the Declaration, middle value of 21 starts of the small app and 8 of the googleapis app, the lowest and
highest in brackets. Processor time is the better number here, the computer being busy.

| | Small app, older | Small app, newer | googleapis app (27.8 MB), older | googleapis app, newer |
| --- | --- | --- | --- | --- |
| No runtime part | 25 ms (22 to 39) | 43 ms (23 to 50) | 884 ms (690 to 1182) | 954 ms (677 to 1145) |
| **Beside the bundle** | 34 ms (31 to 62) | 59 ms (34 to 69) | **881 ms** (738 to 1017) | **986 ms** (777 to 1177) |
| Beside, minified | 35 ms (31 to 58) | 59 ms (34 to 69) | not run | not run |
| Beside, no fix in it | 24 ms (21 to 46) | 42 ms (26 to 64) | not run | not run |
| Beside, without the two fixes of `node:http` | 32 ms (29 to 62) | 55 ms (33 to 64) | not run | not run |
| Inside the bundle | 35 ms (32 to 49) | 58 ms (36 to 72) | 1042 ms (824 to 1297) | 1241 ms (810 to 1508) |
| Peak memory: none, beside, inside | 60, 64, 64 MB | 59, 63, 64 MB | 280, 305, 283 MB | 279, 303, 282 MB |

- A small app pays 9 to 16 ms, all of it for the fixes. The wrapper, the opener and the error class cost nothing
  measurable. Minifying the module saves nothing at load.
- In the 27 MB app the module's cost is lost in the noise. Placed inside the bundle it costs 160 to 290 ms, which
  agrees with the earlier measurement (about 200 ms). Two earlier runs of this phase, not kept, gave the same order.
- **Beside takes about 25 MB more at the peak of the googleapis app's start**, on both releases. Why was not
  looked into. It is not there in a small app.

## The aliases

### The fetch family

Each package's calls, set beside the real package in Node. "Bare" is the decision as written.

| | `node-fetch` 3.3.2, 31 calls | `node-fetch` 2.7.0, 30 calls | The others, 13 calls |
| --- | --- | --- | --- |
| The preset's alias | 16 | 14 | 7 |
| **Bare: the runtime's `fetch` and the error classes** | **19** | **16** | 10 |
| **Fuller** | **24** | **22** | 10 |
| No alias, no fix for `rawHeaders` | 21 | 21 | 12 |
| No alias, with the fix | 26 | 21 | 12 |

The counts are the same on both workerds. The three of "the others" that differ do so only in the shape of what
`require()` returns, and each was called and answered. The counts do not say which differences hurt:

| The call | Bare alias | Fuller alias | The real package with the fix |
| --- | --- | --- | --- |
| **POST of the npm package `form-data`** | **sends the text `[object FormData]`, no error** | right | version 3 never answers (stopped after 6 s), version 2 throws |
| `body.on("data")`, `body.pipe()` | throws, not a function | right | right |
| `buffer()`, `headers.raw()` | throws, not a function | right, a repeated header joined | `set-cookie` joined |
| googleapis: `data.on("data")` or `data.pipe()` on a download | **throws** | right, 18,000 bytes | right |
| POST of a text, a form or a Buffer, version 2 | right | right | **throws** `Cannot read properties of null (reading 'has')` |

- **The bare alias sends wrong data without an error.** That is the kind of failure the alias was taken in to end.
  The fuller form takes an old-style stream as a body and answers with a body that is a Node stream, `buffer()` and
  `headers.raw()`.
- **No alias at all is worse.** With `node-fetch` 2 every POST tried throws in the runtime (see the known gaps), and
  a `form-data` upload with version 3 hangs.
- **What the fuller alias still does otherwise**: it sends no `user-agent` and no `accept` of its own;
  `redirect: "error"` is a `TypeError`; the options `size`, `timeout` (version 2) and `agent` are ignored; a repeated
  header is one joined text; a body that is not JSON throws a `SyntaxError` where version 2 throws its `FetchError`.
- The preset's alias of `isomorphic-fetch` is an empty module, and calling it fails with "f is not a function".

### googleapis

Five calls against a stand-in of Google's two addresses. The same on both workerds.

| | List, two pages | Download | A missing file | Upload |
| --- | --- | --- | --- | --- |
| Alias, bare or fuller | right | right with `for await`; see above for the bare one | 404, its message | right |
| No alias, no fix | **a text and not JSON, the second page lost** | right | the message is raw JSON | **`id` undefined** |
| No alias, with the `rawHeaders` fix | right | right | 404, its message | right |

### `whatwg-url`, `inherits`, `fsevents`

The real `whatwg-url` 15.1.0, 14.2.0 and 5.0.0 load and give the same answer as in Node in 94 of 94 calls, on both
workerds. `inherits` works from a CommonJS package, and `chokidar` 3.6.0 loads with `fsevents` replaced.

### The report's line

One line for each package replaced, with who asked for it:

```
node-fetch 3.3.2 was replaced by the platform's fetch, with node-fetch's error classes. Asked for by gaxios 7.1.3.
fsevents (not installed) was replaced by a watch that never hears anything. Asked for by chokidar 3.6.0.
```

A `require()` and an `import` of the same replaced package need modules of different names. Under one name Bun merged
them, and the package got an object where it calls a function. This was hit here and fixed in `stage.ts`.

## The fix for `rawHeaders`

19 lines. It looks at each answer just before anyone hears of it, and leaves one alone that has its raw list.

| 22 calls of `node:http` | Now as Node | Right before and no longer | Still differ |
| --- | --- | --- | --- |
| `rawHeaders` alone, both workerds | 4 | **0** | 6 |
| With the fix for `set-cookie` as well, both workerds | 6 | **0** | 4 |
| Node, both fixes | | **0 of 22 changed** | |

It closes the gap for the real `node-fetch` 3 under googleapis (above), and harms none of the earlier 141 calls.
What it cannot restore:

| Node | With the fix |
| --- | --- |
| Names as the service wrote them: `X-Made-UP` | lower case: `x-made-up` |
| The service's order | alphabetical |
| Repeats as entries of their own: `one`, then `two` | one entry: `one, two` |

**A seventh gap, beside it.** `headers["set-cookie"]` is one text with all cookies joined, where Node always gives a
list. `fixes/set-cookie.ts` (18 lines) cuts it before each `, name=`, so the comma of an `Expires` date stays, and
`rawHeaders` then gets an entry a cookie. It harmed nothing tried. A cookie whose value holds `,name=` would be cut
wrongly.

## The socket of `ctx.openSocket`

**`protocol`.** `v2.chat` where `fetch` alone leaves it empty, and `""` when none was offered. The runtime's own
`new WebSocket(url)` says `null` in that case, where Node says `""`.

**No `error` after a `close`.** Of 120 endings each way, 80 of them started by the server, those that gave an `error`
event after the `close`:

| Between the app and the server | workerd | `ctx.openSocket` | `new WebSocket` with headers | `fetch` alone | `new WebSocket(url)` |
| --- | --- | --- | --- | --- | --- |
| Passes the end on after what waits | older | **0** | **0** | 80 | 80 |
| | newer | **0** | **0** | 0 | 0 |
| Drops the other side at once | older | **0** | **0** | 43 | 38 |
| | newer | **0** | **0** | 11 | 15 |

A real failure is still heard: a broken frame gave its `error` in 10 of 10, on every kind of socket.

**The program in the middle decides whether the code arrives.** With the one that drops the other side at once, 31 to
33 of the 80 closings by the server reached `ctx.openSocket` as 1006 and not as 4403, 1012 or 1000. With the one that
writes out what waits first, none of 80 did.

**`send` over 8 MiB.**

| | `ctx.openSocket`, and `new WebSocket` with headers | `fetch` alone, and `new WebSocket(url)` |
| --- | --- | --- |
| Exactly 8 MiB, text and bytes | arrives | arrives |
| One byte over: text, `Uint8Array`, `ArrayBuffer`, `DataView` | throws `message_too_large`, the socket stays open | no throw, closed with 1009 |
| What was sent before, and after | arrives, both | before arrives, after is lost |

- The size is counted as sent: 4 Mi of `é` pass and one more is refused, the same with `😀`. Forty messages of 1 MiB
  around a refused one all arrived.
- Counting costs 2.3 to 3 ms for a text of about 8 MiB that is not plain ASCII. A text of a third of the limit or
  less is never counted.

**Found on the way: half an emoji closes a socket.** A text cut in the middle of an emoji (`text.slice(0, n)`) is
sent by the runtime as bytes that are not UTF-8. The service closes with 1007, and in the run what was sent after it
was lost too. A browser and Node send `U+FFFD` in its place. The opener here does the same, and it arrives. The body
of a global `fetch` has the same difference (`ed a0 bd` for Node's `ef bf bd`) and is not fixed here.

**A listener added late misses the first message.** After `await ctx.openSocket(…)`, a listener added at once hears a
message the service sends on opening. One added after another `await` does not, and nothing says so.

## What this changes

1. **ADR 0402 §12, the aliases.** Say that the fetch module, besides the error classes, takes the npm package
   `form-data` as a body, and answers with a body that is a Node stream, `buffer()` and `headers.raw()`.
2. **ADR 0402 §12, the known gaps.** Seven and not six are closed, with `set-cookie`. The fixes are 141 lines with
   it, and the wrapper, the opener and the error class are another 66.
3. **ADR 0408 §4.** Add what code reads when the server dialled and the service did not answer. Suggested: what Node
   throws, `TypeError: fetch failed` with the system's code in `cause`. Add that a refusal is marked by the server
   and that the mark is taken off a service's own answers.
4. **ADR 0408 §9, `new WebSocket` given headers.** "A refusal there reads as the runtime's own error and 1006" is
   true only without headers. With them the `error` event carries the `PlatformError`. In the same way its `send`
   throws `message_too_large`, so "is promised nothing there" holds for a socket made without headers.
5. **ADR 0408 §9, the opener.** Add that `send` replaces half a pair of surrogates with `U+FFFD`.
6. **ADR 0408 §9, the path.** Add that the supervisor passes the end of one side on only after it has written what
   came before. Without that, §10's codes are lost.

### For the Building guide's list of known gaps

| Gap | The way around it |
| --- | --- |
| `node:http`: names in `rawHeaders` are lower case, in alphabetical order, repeats joined | read `headers` |
| `node:http`: a header given as a list, then `write()` before `end()`, throws `Cannot read properties of null (reading 'has')` | pass the body to `end()`, or use `fetch` |
| `fetch`: half an emoji in a text body is sent as bytes that are not UTF-8 | `text.toWellFormed()` |
| `node-fetch` is the platform's: no `user-agent`, `size`, `timeout`, `agent` or `redirect: "error"` | set the header; `AbortSignal.timeout()` |
| A refused `EventSource`, or `new WebSocket(url)` without headers, does not say why | `fetch`; `ctx.openSocket` |
| `new WebSocket(url).protocol` is `null` when none was offered | `ctx.openSocket` |
| A socket's first messages are lost to a listener added after another `await` | add listeners right after `ctx.openSocket` returns |
| A library that retries repeats a refused call | check `code`, or turn its retries off |

Libraries to list as tried. Working: googleapis (Drive), `whatwg-url`, the fetch family through the aliases. axios (its
`fetch` adapter), ky, ofetch, openai and p-retry were tried only with calls that fail, and fail as they should. **Not
working**:

| Library | What happens |
| --- | --- |
| `ws` 8.23.4, its client | throws "ws does not work in the browser": the build takes the package's browser file |
| `undici` 7.30.5 | its `fetch` fails; `request()` needs WebAssembly compiled at run time, which the runtime refuses |
| `got` 14.6.6 | throws on the first call: `http2-wrapper` reads an inside part of Node's TLS socket |
| axios with `adapter: "http"` | "not available in the build" |

## What was not measured

- arm64. Everything ran on x86_64.
- The real server, supervisor and launcher. The marks of a refusal are this measurement's own, and one small program
  copies the bytes.
- Any real service, and any over TLS. Certificate errors in particular have not been seen by an app.
- An app's process under its real memory and CPU limits.
- The typed codes of a refused opening other than `host_not_approved` and `handshake_failed` with `status`.
- The fuller alias under load, with a body that is never read, or with a `form-data` file larger than memory. It was
  tried with small bodies and a 180,000-byte answer.
- `form-data` piped straight into `node:http`, and why `node-fetch` 3 hangs on it.
- axios, ky, ofetch, openai and p-retry with a call that is answered.
- Fixes for the `write()` failure of `node:http` and for a `fetch` body with half an emoji. Neither was written.
- Why the runtime part inside a large bundle costs so much, and why beside it takes 25 MB more at the peak.
- The load times on a quiet computer.
- Reports upstream. None was filed.

## Sources

- workerd's `node:http` as shipped in the two releases, from the stack traces of the failures above and from its own
  answers. Its configuration: `workerd.capnp` in `cloudflare/workerd`.
- The packages as installed. Their versions are at the head of `out/x86_64.txt`, their lockfiles in `apps/` and
  `deps/`. The googleapis app and the harness come from `../build-preset/`.
- Everything else is this measurement's own output.
