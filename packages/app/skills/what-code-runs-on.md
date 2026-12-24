# What an app's code runs on, and npm packages

An app's code runs on the Workers runtime (workerd) with Node's modules added. It is not Node. Most npm packages work.
Some build and load, and fail only when used: so use one with real input before you count on it.

## Bringing a package

- Name it and its version in `dependencies` of the app's `package.json`. The build installs it from the npm registry and
  writes `bun.lock`. Keep that file: it brings the same packages back at the next build.
- `zod` and `@agenteschat/app` are there already. Name no version of them.
- Install scripts never run.
- **Refused, by name:** a package with a native addon (`sharp`, `better-sqlite3`), and one that comes from anywhere but the
  registry (a git address, a tarball, `file:`), also when another package asks for it.
- **Builds, and fails in use:** one that compiles WebAssembly, or makes code from a text (`eval`, `new Function`), as `ajv`
  does. So look for one that is plain JavaScript.
- **Limits:** 100 packages, those that packages bring counted, and 12 MiB for all the server's code together. Of a large
  client import the one API you need: `@googleapis/drive` fits, all of `googleapis` doesn't. The refusal names the
  largest packages.
- **Replaced by the platform:** `node-fetch`, `node-fetch-native`, `cross-fetch`, `isomorphic-fetch`, `inherits` and
  `fsevents`, whoever asks for them. The build names each and who asked. The fetch among them ignores `agent`, `size` and
  `timeout` (use `signal: AbortSignal.timeout(ms)`) and sends no `user-agent` of its own.

Before you bring one, ask whether `fetch` and a few lines do. A service's HTTP API often needs no client.

## Node's modules

A library that looks for Node finds it, and takes its path for Node. What each module does here:

- **Work**: `assert`, `assert/strict`, `async_hooks`, `buffer`, `console`, `constants`, `crypto`, `diagnostics_channel`, `domain`, `events`, `fs`, `fs/promises`, `http`, `https`, `module`, `os`, `path`, `path/posix`, `path/win32`, `perf_hooks`, `process`, `punycode`, `querystring`, `readline/promises`, `stream`, `stream/consumers`, `stream/promises`, `stream/web`, `string_decoder`, `sys`, `timers`, `timers/promises`, `tty`, `url`, `util`, `util/types`, `zlib`.
- **Load, and fail in use**: `child_process`, `cluster`, `dgram`, `dns`, `dns/promises`, `http2`, `inspector`, `inspector/promises`, `net`, `readline`, `repl`, `tls`, `v8`, `vm`, `wasi`, `worker_threads`.

For anything between processes, threads or sockets there is no way around: no TCP, so no driver of a database or a mail
server (`pg`, `mysql2`, `nodemailer`). Talk to such a service over HTTP or a WebSocket.

- Files written with `node:fs` live in memory and are gone with the process, which may end after any call. Keep what matters
  in the app's tables (`data.md`) or in `ctx.files` (`files.md`).
- Work a call leaves behind has nobody to ask in the name of: finish it, or `await` it, before you answer.
- A call that waits for what can never come is ended as `failed`, with nothing in its log.
- Compute no more than 4 seconds on end. Past that the process is ended, with every call in it.
- A workspace may have a limit on what all of its apps compute in a day. Once it is used up they are all paused until
  midnight UTC. So do no work that nobody needs: ask a service for what changed since the last time, not for all of it, and
  leave a schedule's `every` as long as its purpose allows. The app's Usage tab says what it computes in a day.
- The server's code is rewritten in plain ASCII. `String.raw`, a tag that reads `.raw`, a regular expression's `.source`
  and a function's `toString()` show `\u` where you wrote another letter, and a name in the code with a letter beyond the
  common ones (`𝑥`) doesn't load.

## Known gaps, and the way around

The platform closes the gaps it knows. These are left:

| What | Do this |
| --- | --- |
| `crypto.generateKeyPair(type, callback)` with no options throws | give it `{}`, or use it through `promisify` |
| `node:http`: `rawHeaders` are in lower case, in alphabetical order, repeats joined | read `headers` |
| `node:http`: a cookie whose value holds a comma and then `name=` is cut in two in `headers["set-cookie"]` | use `fetch` and `headers.getSetCookie()` |
| `node:http`: `write()` before `end()` throws where a header was given as a list | give the whole body to `end()`, or use `fetch` |
| `fetch` sends half an emoji as broken bytes, after a cut like `text.slice(0, n)` | `text.toWellFormed()` |
| `new WebSocket(url, { headers })` is refused | none yet |
| `form-data` given to the global `fetch` or to `axios` is sent as the text `[object FormData]` | the global `FormData`, with a `Blob` for a file |
| A library that tries again repeats a call the platform refused | turn its retries off, or read the error's `code` |

## Libraries tried

- **Work:** `zapo-js` (keys and messages; its connection was not tried), `@googleapis/drive` and
  `googleapis/build/src/apis/drive/v3`, `@aws-sdk/client-s3`, `openai`, `axios`, `ky`, `ofetch`, `got`, `form-data` with
  `node-fetch`, `cheerio`, `pdf-lib`.
- **Don't:** `ws` (use the global `WebSocket`), `undici` (use `fetch`), `axios` with `adapter: "http"`, `ajv` (use
  `z`), `pg`, `sharp`, `exceljs` (more than 100 packages).

## Trying one, and meeting a new gap

1. Build with the one line that imports it. That it builds and loads says nothing about its use.
2. Call the tool that uses it with input as it will really be, long texts and letters beyond ASCII among them, and read
   the app's log.
3. If something Node does right goes wrong here, work around it in the app's own source, so that whoever asked is not kept
   waiting, and say so in your reply.
4. Offer the person a report to send through the product's feedback: the library and its version, the call, what Node gives
   and what came. Never the app's data.
