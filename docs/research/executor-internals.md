# How Executor v2 implements its apps

Source read: `https://github.com/UsefulSoftwareCo/executor`, branch `v2`, commit
`b2efc7678a076069feef9e947e25521207fe3749` (MIT). Every claim below cites a file in that
commit by path and line. Nothing from the repository was run: no install, no build, no test.
What the documentation says about behaviour on Executor Cloud is quoted as the documentation's
claim, not as something observed.

Path shorthands used in citations:

- `AUTH/` = `packages/app-templates/executor/skills/app-authoring/` (the authoring guide for
  today's format)
- `NEXT/` = `packages/apps-next/skills/app-authoring/` (the authoring guide for the new format)
- `apps/` = `packages/apps/src/`, `sdk/` = `packages/sdk/src/`
- `hosted/` = `apps/hosted/`

## Summary

- The repository holds **two app frameworks, both published as the npm package `apps`**, and
  two hosts. Today's format (`packages/apps`, version `0.0.1-beta.151`) is the `defineApp`
  shape, hosted by `packages/sdk`. The new format ("apps 2", `packages/apps-next`, version
  `2.0.0-next.4`) is an Effect 4 program that exports a `Layer`, hosted by
  `packages/apps-host`. A source's `package.json` decides which: `apps` major 2 or higher is the
  new format (`sdk/contracts/source.ts:74-97`).
- In today's format the author API is small and Promise-based: `defineApp(requirements,
  definition)`, tools as `query(options, handler)` / `mutation(options, handler)` mounted in a
  `router`, a schema helper set, `defineProvider`, `workflow` with `step.do`, four schedule
  helpers, a `webhooks` catalog, `event`, numbered `.sql` migrations and a React `ui/`.
- Everything that runs the code is workerd: app code is loaded with Worker Loader, its SQLite
  is a Durable Object facet, workflows are Cloudflare Workflows, egress is intercepted with
  `globalOutbound`, and the bundler is `@cloudflare/worker-bundler` running inside a Worker.
  The authoring guide says so directly: "App code runs on workerd, Cloudflare's Workers
  runtime, on every host" (`AUTH/deploy.md:597-609`).
- Versions are immutable records that point at a retained build. Activating one "only moves the
  app's pointer: nothing is rebuilt and no app data or external operations are reversed"
  (`sdk/contracts/version.ts:11-25`). Migrations run forward only, at deploy, in one
  transaction, before the version row is written (`sdk/implementation/apps.ts:522-535`).
- Live queries are whole-result snapshots over Server-Sent Events. The server re-runs a
  subscribed query when the app's revision counter changes or every 15 seconds, and sends only
  when the JSON differs (`sdk/implementation/live.ts`). There is no per-table tracking on that
  path.
- A secret reaches app code as a sealed handle that is the encrypted secret itself; an outbound
  proxy opens it only for a request to a declared host (`sdk/implementation/credential-handles.ts`).
  The new format drops this and hands the app the real token.
- A tool's approval is a callback returning `approved | denied | user-approval`. A paused direct
  call is a consume-once encrypted database row with a 15-minute life; a paused `execute`
  program is held in memory and is lost on restart.
- The new format replaces most of the authoring API with Effect's own (`Tool`, `Toolkit`,
  `HttpApi`, `SqlClient`, `Workflow`, `Activity`, `ClusterCron`) and keeps only what Effect has
  no name for (`packages/apps-next/src/index.ts:5-22`).

## 1. The authoring shape

### defineApp

`defineApp` is in `apps/implementation/app.ts:286-330`. It takes the requirements (account
slots and events) and a definition that is either a plain object or an async factory; the
factory form is normalised with
`evaluate = typeof definition === "function" ? definition : async () => definition` and "runs
afresh during inspection and calls" (`AUTH/accounts.md:696-708`). It returns
`{ [InternalApp]: native, accounts, evaluate }`. `scopedSlots` (`app.ts:268-283`) rejects the
older `accounts` key and a slot name used in both scopes. `adaptDefinition` (`app.ts:164-262`)
wraps every author callback from a Promise into the framework's internal Effect type with
`fromPromise`, so authors never see Effect. `rejectCatalogs` (`app.ts:159-162`) refuses the
pre-router `queries` / `mutations` catalogs.

The smallest complete app in the repository is the demo at
`playground/demo-apps/live-inbox/index.ts:1-41`:

```ts
export const listMessages = query(
  { input: object({}), output: array(Message) },
  async ({ sql }: QueryContext<typeof requirements>) =>
    sql.exec<Row>("SELECT id, subject FROM messages ORDER BY created_at DESC LIMIT 100").toArray(),
);
export default defineApp(requirements, { tools: router({ listMessages, receiveMessage }) });
```

### Tools: query, mutation, router

- `query` and `mutation` are in `apps/implementation/operations.ts:175-178` and `:195-218`. Both
  call `make(kind, options, run)` (`:161-173`), which stores the input decoder, the optional
  output decoder and the handler adapted with `fromPromise`.
- Options are `description?, title?, input, output?, approval?, annotations?, _meta?`
  (`operations.ts:100-108`).
- "Queries may fetch external APIs; they cannot write app-owned data", and returns are JSON only
  (`AUTH/tools.md:28-30`).
- `router(children, options?)` is in `apps/implementation/router.ts:79-110`. A key must start
  with a letter or `_` and hold no dot, reserved keys are refused, and each child must be a
  query, a mutation or a router. Nested routers give dotted tool paths (`AUTH/tools.md:66-93`).
- A mutation may be mounted at one path only: "A mutation can be mounted at only one path in
  tools" (`app.ts:222-228`).
- `dynamicRouter({ meta?, list, resolve })` (`router.ts:123-158`) discovers tools when read.
- A router's `instructions` become skills named `tools` or `tools-<path>` (`AUTH/tools.md:95-103`).
- A handler's context depends on its kind: `sql` is the writer for a mutation and the reader for
  a query, `events` exists only for mutations, and `workflows` controls are present
  (`apps/implementation/host.ts:961-977`).

### Input validation

The schema helpers are the framework's own wrappers, not a third-party validator:
`object, string, number, boolean, array, record, json, literal`, with `.optional()`,
`.default()` and `Infer<>` (`AUTH/tools.md:32-39`; definitions in
`apps/implementation/schema.ts:181-225`). `object` strips undeclared properties. An imported
JSON Schema is compiled into a decoder (`schema.ts:1426-1575`; the package depends on
`@cfworker/json-schema`, `packages/apps/package.json`). Input is decoded in the app's Worker
before the approval callback and the handler run (`apps/implementation/host.ts:898-906`).

### defineProvider

`defineProvider({ name, hosts?, auth, health? })` is in `apps/implementation/provider.ts:81-93`.
`auth` is a record of methods built with `secrets({ label, fields, request?, guide? })`
(`provider.ts:18-24`) or `oauth2(config, response, …)` (`provider.ts:40-58`). A provider that
declares a `request` placement must declare `hosts`, or `defineProvider` throws
(`provider.ts:85-89`). The `hosts` comment states the contract: "Secret fields then reach app
code as handles that the outbound network replaces only on requests to these hosts"
(`provider.ts:64-71`).

Scopes are `user` (`ctx.user.accounts.<name>`) and `app` (`ctx.app.accounts.<name>`)
(`AUTH/accounts.md:7-17`). A call never chooses an account (`AUTH/accounts.md:677-682`).
`.many()` makes a slot a collection (`AUTH/accounts.md:684-691`). OAuth supports discovery,
PKCE, an RFC 8707 resource, a token request format, a scope separator, a revocation URL and the
client credentials grant (`AUTH/accounts.md:548-580`).

### Workflows and step.do

`workflow({ input, output?, description? }, async (ctx, input) => result)` is in
`apps/implementation/workflows.ts:29-45` and is registered under `workflows: { name }`. The
body has `runId` and `step`, and "no `ctx.sql`, accounts or `elicit`" (`AUTH/workflows.md:3-8`).
`step.do("name", async (ctx) => value)` gets fresh accounts, `fetch`, a signal and a stable
`idempotencyKey`; retry options are
`{ retries: { limit, delay, backoff }, timeout }` (`AUTH/workflows.md:10-15`). `step.runQuery`,
`step.runMutation`, `step.sleep` and `step.sleepUntil` complete the set
(`AUTH/workflows.md:17-28`). Section 7 covers persistence.

### Schedules

All four helpers are in `apps/implementation/schedules.ts`: `userInterval` (`:71`), `userCron`
(`:82`), `appInterval` (`:94`), `appCron` (`:102`). A declaration is
`{ scope, operation, timing, input }`, and the input is validated against the mutation's schema
when the schedule is declared (`schedules.ts:25-38`). Cron defaults to `"UTC"`
(`schedules.ts:49-58`). The minimum interval is 60 seconds
(`apps/contracts/schedules.ts:6`).

- An app schedule has no caller, sees `ctx.app.accounts` only, and must reference a mutation
  that declares no `approval`. That last rule is enforced twice: by the phantom types `Approved`
  / `WithoutApproval` (`operations.ts:19-30`) and at definition time with "An app schedule must
  reference a mutation without an approval" (`app.ts:229-254`).
- A user schedule is enabled by each member for themselves and runs as them
  (`AUTH/workflows.md:49-65`).
- "Schedules start paused"; "Only one run is active per schedule; overdue ticks coalesce into
  one run after downtime" (`AUTH/workflows.md:110-118`).
- "No automatic retries, workflow checkpoints or replay of uncertain side effects are provided"
  (`AUTH/workflows.md:120-126`).

### Webhooks catalog

`webhooks` is a catalog whose entries name an `account` (`{ user: "github" }` or
`{ app: "datadog" }`), `config` and `state` schemas, and async `register`, `handle` and
`unregister` (`AUTH/webhooks.md:3-15`). The host supplies `subscriptionId`, `callbackUrl` and
the signing `secret`. "Subscriptions pin their original version and account IDs; recreate to
upgrade. Providers retry deliveries; Executor does not deduplicate or replay them."
(`AUTH/webhooks.md:53-54`). A manual variant declares
`setup: { instructions, signingSecret: "executor" | "provider" }` (`AUTH/webhooks.md:58-66`).

### Events

`event({ description, filters, payload })` (`apps/implementation/events.ts:56-89`) is declared
under `requirements.events`. `ctx.events.emit(name, data, options)` works in mutations and
webhook handlers, not in queries (`AUTH/events.md:58-59`). Events are kept only if the
invocation succeeds (`AUTH/events.md:69-74`). Delivery is at least once, retried for about 4.5
hours and kept three days (`AUTH/events.md:78-82`). MCP clients subscribe through one event,
`executor.app_event` (`AUTH/events.md:86-91`).

### Migrations, ui/, skills

- Migrations are numbered, hand-written `.sql` files in `migrations/` (`AUTH/storage.md:142-154`).
  Section 8 covers how they run.
- `ui/` is a React-only single-page app: `ui/index.html` with a module script
  (`AUTH/ui.md:3-22`). Section 4 covers the client.
- Skills are packaged as `skills/<name>/SKILL.md`, or come from `dynamicSkills`,
  `githubSkills`, `wellKnownSkills` and `folderSkills` (`AUTH/tools.md:115-233`). `ctx.files`
  reads the version's text files outside `ui/` (`AUTH/tools.md:213-216`).

### Small and stable versus tied to workerd

Plain TypeScript with no runtime dependency on workerd:

- `defineApp`, `query`, `mutation`, `router`, `dynamicRouter`, the schema helpers, the approval
  helpers, the schedule helpers and `defineProvider` are declaration builders that only record
  data and wrap callbacks (`app.ts`, `operations.ts` 218 lines, `schedules.ts` 107 lines,
  `provider.ts` 93 lines, `workflows.ts` 50 lines).
- The browser client (`ui-client.ts`, `optimistic.ts`, `live.ts`) uses `fetch`, the DOM and
  Effect's HTTP client.

Tied to workerd or Cloudflare:

- `ctx.sql` "mirrors Cloudflare's Durable Object `SqlStorage`" (`AUTH/storage.md:69`); its
  implementation calls `storage.sql.exec` and `storage.transactionSync`
  (`apps/implementation/sql.ts:120-326`). The SQL limits are Cloudflare's: "App SQL is
  Cloudflare's Durable Object SQLite on every host, local included" (`AUTH/storage.md:168-196`).
- App code is loaded with Worker Loader (`sdk/implementation/app-runner.ts:557-566`).
- The per-app database is a Durable Object facet (`packages/app-data/src/cloudflare.ts:302-322`).
- Workflows extend Cloudflare's `WorkflowEntrypoint` (`sdk/implementation/workerd-entry.ts:521`).
- Egress control relies on `globalOutbound` (`app-runner.ts:886`) and, on Cloud, the
  `global_fetch_strictly_public` flag (`hosted/cloud/src/infrastructure/app-outbound.ts:22-35`).
- The build uses `@cloudflare/worker-bundler` (`sdk/implementation/worker-build.ts:164-187`).
- `fetch` in app code has workerd's exceptions for `redirect`, `cache` and `integrity`
  (`AUTH/deploy.md:597-609`).

## 2. Source and versions

- **Source is a Git repository per app.** Locally and on self-host it is the native `git`
  program run as a child process with `-c core.hooksPath=/dev/null`
  (`packages/app-source/src/implementation/git-repositories.ts`, `node.ts:40-52`). On Cloud it
  is isomorphic-git against remotes on `*.artifacts.cloudflare.net`
  (`packages/app-source/src/implementation/cloudflare-git.ts:60-68`). A receive-pack parser
  protects the main branch (`packages/app-source/src/implementation/protected-git.ts`).
- **A commit** saves source and nothing else. `executor apps commit --app --files --expected
  <last-commit> --message` returns `revision.commit` and what it removed; "A commit alone does
  not change the running app" (`AUTH/deploy.md:139-157`). "Pushes save source but do not deploy
  it" (`AUTH/deploy.md:159-180`). A `SourceCommit` is 40 hex characters, "A full immutable Git
  commit, never a mutable branch name" (`sdk/contracts/source.ts:268-269`).
- **A deploy** takes files, or a commit to read them from, and produces a version.
  `deploy` is `sdk/implementation/apps.ts:400-630`: it locks the app and bumps `deploySequence`
  (`:424-442`), gives a new app the id `code_<uuid>` (`:455`), reads files from the input or
  from `sources.read({ code, commit })` (`:457-461`), builds, retains `ui/public` files to blob
  storage (`:491-519`), runs migrations (`:522-535`), and writes a version `dpl_<uuid>` with
  `sourceCommit: input.commit ?? null` (`:537-544`). "Deploying returns `{ app, version }`,
  preserves the app ID and data, and never updates the Git branch" (`AUTH/deploy.md:532-534`).
- **A version is immutable.** `VersionMetadata` is `{ id, code, owner, sourceCommit, build,
  createdAt }` (`sdk/contracts/version.ts:11-25`). The same comment says: "The manifest is NOT a
  build output: uploaded code is evaluated live on each use."
- **Promotion at deploy** is `existing === undefined || sequence > existing.activatedSequence`
  (`apps.ts:569`), so an older deploy that finishes late does not replace a newer activation.
- **`apps.activate`** (`apps.ts:897-928`) locks the app, compares `expectedVersion` and fails
  with `AppVersionChanged` (409, `version.ts:65-76`) when stale, sets `activeDeployment`, bumps
  the sequences and marks webhook sources pending. It has no migration step. The body is
  `{ version, expectedVersion }` (`AUTH/deploy.md:547-553`).
- **Rollback is activation of an older version.** "Activation only changes which code runs; it
  does not reverse app data or changes made in external services" (`AUTH/deploy.md:547-553`),
  and "Rolling back to an older version does not undo migrations" (`AUTH/storage.md:142-150`).
- Activation re-registers webhook subscriptions in the background and deletes the saved
  settings of schedules the version no longer declares (`AUTH/deploy.md:538-545`).
- A deploy is refused when a prior version had `migrations/` and the new build has none
  (`apps.ts:472-490`).
- A failed build leaves everything as it was: "no version was retained, no new app was created,
  and an existing app's active version is unchanged" (`version.ts:104-129`). Build stages are
  `source, dependencies, compile, declaration, retain, migrate` (`version.ts:93-101`).

## 3. The build

- **Where it runs.** On Cloud the compiler is its own Cloudflare Worker, `AppCompiler`, with an
  admission of 2 builds and a 50-second lease (`hosted/cloud/src/compiler.ts:29-103`). On
  self-host and local, "a build compiles on the thread that runs apps" (`AUTH/deploy.md:24-43`);
  the self-host README says authored apps "still compile inside workerd"
  (`hosted/self-host/README.md:150-153`).
- **The compiler.** `compileWorkerApp(files, host, publicPaths)` is
  `sdk/implementation/worker-build.ts:130-222`. It refuses `node_modules` in the source
  (`:136-143`), loads the files into an `InMemoryFileSystem` (`:144-146`), requires an `apps`
  dependency (`:148-149`), reads `node_modules/apps/runtime.json` to pick the framework and
  protocol (`:105-128`, `:150-151`), writes an entry module `__executor_worker.ts`, and calls
  `createApp` from `@cloudflare/worker-bundler` with `installDependencies: false`, the
  framework's exports as externals, `minify: true`, `jsx: "automatic"` and the UI entries as
  client entry points (`:164-187`). The output is the Worker bundle, the framework modules, the
  UI assets, the protocol and a source map (`:194-221`).
- **No type check.** "A deploy compiles the app and reports build errors, but it does not
  type-check" (`AUTH/deploy.md:182-184`).
- **npm dependencies.** They are installed on demand inside an esbuild `onResolve` plugin, for
  bare imports that appear in `package.json` dependencies, with `installDependencies` from
  `@cloudflare/worker-bundler` writing into the in-memory file system
  (`sdk/implementation/worker-dependencies.ts:29-47`, `:79-100`). `tailwindcss` is installed
  for a CSS `@import` (`:84-90`). The `apps` package comes from the host's own snapshot when
  the pinned version equals the host's, otherwise from the registry (`:103-114`). Any install
  warning fails the build at the `dependencies` stage (`:59-73`).
- **Lifecycle scripts.** "Installation disables lifecycle scripts… Native dependencies that
  need scripts are unsupported." (`AUTH/deploy.md:563-572`). "`node_modules` is never uploaded"
  (`AUTH/deploy.md:235`).
- **The framework is retained with the version.** "The host retains the compiled framework with
  each app version" (`AUTH/deploy.md:563-572`); the retained record is `RetainedWorkerBuild
  { format: 2, …bundle, framework: { version, sha256 }, database, ui?, protocol }`
  (`sdk/contracts/worker-build.ts`).
- **The React UI.** `prepareUiBuild` (`sdk/implementation/ui-build.ts:189-267`) parses
  `ui/index.html` with parse5, collects each local module `<script>` and stylesheet `<link>` as
  an entry (`ui-build.ts:45-76`), and after compilation rewrites the document to the hashed
  outputs and inserts an `<!--executor-ui-->` marker in `<head>` (`ui-build.ts:172-186`).
  `browserBuild` (`sdk/implementation/worker-browser-build.ts:25-60`) sets esbuild to
  `splitting: true`, hashed entry and asset names and linked source maps. Tailwind v4 is built
  in (`AUTH/ui.md:3-22`). Only `apps`, `apps/client`, `apps/effect` and `apps/react` may be
  imported from the framework in the browser (`ui-build.ts:24-26`).
- **Requirements are read by running the bundle.** `declare` runs the built Worker with
  `globalOutbound: null` and no accounts (`sdk/implementation/app-runner.ts:918-935`).
- **Limits on source.** At most 4,096 files and 16 MiB of file contents
  (`sdk/contracts/source.ts:465`). Each own JS or TS file is at most 2,000,000 bytes, because
  esbuild compiles each file in a synchronous stretch on the serving thread
  (`sdk/contracts/compiled-file.ts`). `ui/public/` holds at most 10,000 files, each up to 32 MB,
  1 GB in total (`AUTH/deploy.md:24-43`). Paths must be portable: no case-insensitive
  collisions, names up to 255 bytes, nothing Windows refuses (`source.ts:39-57`). A source needs
  a root `index.ts` (`source.ts:161-179`). Hosted Git accepts files up to 32 MB, repositories up
  to 1 GB and a single push of about 64 MiB (`AUTH/deploy.md:159-180`).
- **Build memory.** On Cloud, a Worker memory-limit error is mapped to `BuildMemoryExceeded` and
  retried once (`hosted/cloud/src/infrastructure/runtime.ts:205-219`; `AUTH/deploy.md:574-578`).

## 4. The UI client

### Calling tools

- `createAppClient()` (`apps/implementation/ui-client.ts:73`) reads its context from a JSON
  script element with id `executor-context` (`ui-client.ts:104-107`). The host writes that
  element when it serves the page: it replaces the `<!--executor-ui-->` marker with
  `<script type="application/json" id="executor-context">…</script>` holding
  `{ version, accounts }` (`apps/implementation/ui-serving.ts:93-110`). "Do not include an app
  ID or credentials in browser code. The host binds both identity and authentication."
  (`AUTH/ui.md:61-68`).
- References are built from type-only imports: `queryReference<typeof listMessages>("listMessages")`
  yields `{ name, kind }` (`apps/implementation/live.ts:23-39`;
  `playground/demo-apps/live-inbox/client.ts:1-21`). No server module runs in the browser.
- `client.queryAtom(reference, input, outputSchema)` with `useAppQuery(atom)` returns
  `{ data, pending, error }` (`AUTH/ui.md:229-238`). `client.query` and `client.mutate` are
  one-shot calls.

### Wire transport

The API is three POST endpoints on the app's own origin (`apps/contracts/ui.ts:137-160`):

```
POST /_executor/api/query
POST /_executor/api/mutate
POST /_executor/api/subscribe   (Server-Sent Events of UiSnapshot)
```

The request body is the context plus `name` and `input` (`ui.ts:91-95`). A `UiSnapshot` is
`snapshot { value, trace? }`, `failure` or `heartbeat` (`ui.ts:126-134`). Errors are
`UiUnauthorized` 401, `UiForbidden` 403, `UiVersionChanged` 409 and
`UiFailed { reason: unavailable | operation_failed | account_required }` 422 (`ui.ts:97-124`).

### How a live query stays fresh

1. A write invocation in the app's Durable Object supervisor calls `begin` (marks a pending
   write and sets an alarm one second out) and `finish`, which increments a `revision` counter
   in Durable Object storage and notifies every hibernatable WebSocket
   (`packages/app-data/src/cloudflare.ts:343-389`). `recover` bumps the revision after an
   interrupted write (`:391-407`).
2. The host holds a WebSocket to `/changes?app=<id>` and receives `{ revision }` frames
   (`sdk/implementation/workerd-apps.ts:393-406`).
3. `subscribeAppQuery` (`sdk/implementation/live.ts`, 29 lines) merges that stream with
   `Stream.tick("15 seconds")`, re-runs the query on each element, and drops results equal to
   the previous one with `Stream.changesWith(Schema.toEquivalence(Json))`.
4. The hosted UI route re-authorizes the caller before every snapshot after the first and sends
   a heartbeat every 5 seconds (`hosted/server/src/implementation/app-ui.ts:474-545`).
5. The browser treats 45 seconds without a frame as a failure and resubscribes with an
   exponential schedule from 1 second, capped at 1 minute, with jitter
   (`ui-client.ts:175-191`, `:31-34`).

Consequences stated or visible in the code:

- Any write to the app re-runs every subscribed query; the revision is per app, not per table.
- A change made outside the app is seen only on the 15-second tick: "External changes do not
  invalidate subscriptions" (`AUTH/ui.md:52-59`).
- A snapshot is the full current result; "revisions belong to the current server process"
  (`sdk/contracts/app-data.ts`).
- A runtime without a `changes` stream falls back to a table-level reactivity store
  (`packages/reactivity/src/implementation/store.ts`).

### Optimistic updates

`client.mutation(ref, schema).withOptimisticUpdate((store, input) => …)` gives the callback
`store.getQuery`, `getAllQueries` and `setQuery` (`AUTH/ui.md:294-299`;
`playground/demo-apps/live-inbox/ui/main.tsx:13-24`). The implementation is
`apps/implementation/optimistic.ts`:

- Entries are keyed by `JSON.stringify([name, canonical(input)])` (`:60-70`).
- `project()` replays every pending update over the base values on a `structuredClone`, and
  `setQuery` validates with the query's output schema (`:83-148`).
- A mutation adds its pending update and projects at once, then, under a one-permit semaphore:
  stops all subscriptions, sends the write once, drops the projection on failure, re-reads every
  mounted query with a 30-second timeout each, removes the pending update, projects again and
  restarts subscriptions (`:206-265`, `:168-200`).

The guide's description matches: "Writes from this client run one at a time. The framework
pauses old subscriptions, sends a write once, and reads mounted queries again before sending the
next write… No component rollback snapshots or manual invalidation are needed."
(`AUTH/ui.md:294-299`). A write is never retried automatically, and the page warns before
unload while writes are pending (`AUTH/ui.md:301-314`; `ui-client.ts:81-91`).

### How the page is authenticated to its app

- Each app's page is on its own origin, `https://<app-slug>.<org-slug>.executor.website`
  (`AUTH/ui.md:24-47`).
- The app origin has its own session cookie, `__Host-executor_app` on HTTPS, with
  `path "/", httpOnly, secure, sameSite "lax"` (`hosted/server/src/implementation/app-ui.ts:112-113`,
  `:220-227`).
- Sign-in is a redirect exchange with the dashboard origin
  (`hosted/server/src/implementation/app-sessions.ts`):
  1. `begin` stores an attempt `{ target, returnTo, proof: sha256(proof) }` valid 10 minutes
     (`:185-195`); the app origin sets an attempt cookie and redirects to
     `<dashboardOrigin>/app-auth?request=…` (`app-ui.ts:271-290`).
  2. `grant` creates a code valid 60 seconds bound to the request, target, parent session and
     user (`app-sessions.ts:204-213`).
  3. The browser returns to `/_executor/auth/callback?request=…&code=…`
     (`apps/implementation/ui-auth.ts:17-26`; path constant in `apps/contracts/ui-auth.ts:40`).
     "redeeming it also requires the attempt's HttpOnly cookie".
  4. `complete` checks attempt, grant, target and proof digest, re-checks the parent session and
     membership, consumes both, and mints a session token stored by its SHA-256 with expiry
     `min(parent expiry, now + 7 days)` (`app-sessions.ts:214-251`).
- `current` re-reads the parent login session on every use (`app-sessions.ts:252-260`), and
  `authorizeTarget` also runs the app-use check (`app-ui.ts:228-255`).
- Every private response carries `cache-control: no-store`, `referrer-policy: no-referrer`,
  `x-content-type-options: nosniff` and `content-security-policy: frame-ancestors 'none'`
  (`apps/implementation/ui-auth.ts:6-11`).
- Cross-site requests are refused: a non-GET/HEAD `Origin` other than the app origin, any
  mismatching `Origin`, or `sec-fetch-site: cross-site` unless a GET navigation
  (`app-ui.ts:148-161`).
- The return path must be same-origin, at most 8,192 characters, and not under `_executor`,
  `dashboard`, `auth`, `v1` or `mcp` (`apps/contracts/ui-auth.ts:19-35`).
- A call from a page whose version is no longer active fails with `UiVersionChanged`
  (`app-ui.ts:434-456`); the client dispatches a window event `executor:deployment-changed`
  (`ui-client.ts:78-80`, `:117-130`). "Each activation automatically reloads open pages."
  (`AUTH/ui.md:61-68`).
- The accounts a call uses are resolved on the server from the caller, not sent by the page
  (`app-ui.ts:434-456`).

## 5. Secrets and egress

### How a secret reaches app code

- With `hosts` declared, "Each unmarked string field then reaches the app as an opaque handle.
  Executor's network replaces a handle with the real value only on requests to a declared host,
  in the URL, headers, Basic credentials, and JSON, form or text bodies up to 1 MiB"
  (`AUTH/accounts.md:82-95`). `plain()` and `raw()` mark fields the app may read
  (`apps/implementation/schema.ts:274-284`).
- The handle is the encrypted secret itself, not a lookup key
  (`sdk/implementation/credential-handles.ts`):
  - The sealed payload is `{ app, account, provider, hosts, expires, value, request?, field?,
    exposed?, managed? }` (`:41-52`).
  - The key is derived with HKDF-SHA-256 into AES-GCM 256 (`:76-97`).
  - `seal` uses a 12-byte IV and associated data `executor.credential-handle.v1|v2`; the output
    is `<prefix><hex(iv + ciphertext)>_` (`:99-115`), matching `exsec2?_[0-9a-f]+_` (`:38`).
  - A handle lives one hour (`handleLifetime`, `:35`).
  - No sealing happens when the provider declares no `hosts` and the account is not managed
    (`:146-186`).
- Accounts are sealed when the app's protocol supports it, as the invocation is assembled
  (`sdk/implementation/app-runner.ts:413-423`).
- "Each account keeps the hosts it was connected with" (`AUTH/accounts.md:97-101`). The
  effective allowlist is the overlap of saved and currently declared hosts: "A redeploy alone
  cannot widen a saved grant" (`apps/docs/content/security/credentials.md:33`;
  `credential-handles.ts:262-266`).

### Where the proxy swaps them

- Every app Worker is loaded with `globalOutbound` set to the host's outbound fetcher
  (`app-runner.ts:886`; for the database facet, `packages/app-data/src/cloudflare.ts:302-322`).
- `forward` (`credential-handles.ts:634-749`) does, in order:
  1. the private-address refusal (`:637-638`);
  2. a default `user-agent` (`:640`);
  3. a search for handles in the URL, query values, headers (including inside base64 runs) and
     complete bodies up to 1 MiB (`:644-649`); rewritable bodies are JSON, form and text, not
     `text/event-stream` (`:268-275`);
  4. refusal of `TRACE` (`:663-669`);
  5. per handle: wrong app, expired, host not allowed (answering the allowed hosts), or a placed
     handle over non-HTTPS (`:674-704`);
  6. placement checks against the provider's `request` template (`:432-546`, `:706-719`);
  7. the request, sent with `redirect: "manual"` (`:740`).
- A Basic `Authorization` header is decoded, substituted and re-encoded (`:343-347`).
- Host patterns are an exact host, `host:port`, or `*.` for one level (`:225-236`;
  `AUTH/accounts.md:122-128`).
- The response is redacted the other way: an echoed secret value is replaced with its handle in
  headers and in rewritable bodies up to 1 MiB (`:771-793`). The security page calls this
  "pattern-based protection" (`apps/docs/content/security/credentials.md:36`).
- The limit of the design is stated: "app tool output is controlled by the app's code and can
  return any values the app can read. Use apps you trust." (`credentials.md:41`).
- Credentials at rest are AES-256-GCM with the account id as associated data
  (`credentials.md:16-22`).

### How private addresses are refused

- The check is on the name in the URL: `isPrivateHostname` is true for an empty host, an IP
  literal that is not public unicast, a loopback name, a name with no dot, or a name ending in
  `.internal`, `.local`, `.localdomain`, `.lan` or `.home.arpa`
  (`packages/utils/src/url-policy.ts:91-111`).
- `ctx.fetch` rejects with `NetworkRefused`; global `fetch` gets status 421 with an
  `x-executor-refused` header (`AUTH/deploy.md:611-625`).
- Resolution is left to the network layer: "A public name that resolves to a private address
  passes this check, and the network still refuses it: self-host fails the fetch with a network
  error, and Cloud answers with Cloudflare's own 403" (`AUTH/deploy.md:611-625`).
  - On Cloud the outbound Worker is `fetch(request) { return fetch(request); }` with the
    `global_fetch_strictly_public` flag (`hosted/cloud/src/infrastructure/app-outbound.ts:22-35`).
  - On self-host the workerd configuration has a `public` network service that allows only
    public addresses (`hosted/self-host/scripts/package-runtime.ts:272-273`); the README says
    workerd's network services "check resolved destinations before connecting"
    (`hosted/self-host/README.md:177-179`).
- Local allows private addresses; self-host allows them with
  `EXECUTOR_APPS_ALLOW_PRIVATE_FETCH=true` (`AUTH/deploy.md:611-625`).
- Public hosts need no allowlist; only credential handles are bound to hosts
  (`AUTH/deploy.md:611-625`).

### How OAuth tokens are refreshed

- "Executor renews tokens before they expire… fails with `OAuthReconnectRequired` only when the
  token endpoint refuses the renewal, such as with `invalid_grant`" (`AUTH/accounts.md:548-555`).
- In `sdk/implementation/oauth.ts`: a token is reused while `expiresAt > now + 30_000`
  (`:2546-2553`); otherwise the caller claims the grant row by a conditional update that sets
  its status to `refresh_<id>` (about `:2740-2757`) and writes back `ready` with the new
  encrypted grant, conditional on still holding the claim (about `:2700-2710`).
- Constants: `renewalHeartbeat = 5_000`, `renewalLease = 20_000`,
  `rejectionRenewalInterval = 30_000` (`:248-250`). A caller that finds a live claim sleeps 100
  ms and re-reads (`:2520-2530`).
- Only `invalid_grant`-class answers mean reconnect (`:368-389`). A renewal can also be
  triggered when a service rejects the credentials (`:2465`).
- "Runs pin deployed code and account IDs, but each executing step resolves current
  credentials" (`AUTH/workflows.md:25-28`).

## 6. Approvals

### Declaring

- `approval` is an option of `query` / `mutation` (`operations.ts:100-108`). It is a callback
  that receives `{ toolName, toolInput, signal }` and returns `approved`, `denied` or
  `user-approval` (`apps/contracts/approval.ts`).
- The two stock helpers are one line each (`packages/apps/src/approval.ts:13-23`):
  `always = () => () => "user-approval"` and `never = () => () => "approved"`.
- `withApproval` wraps one operation (`operations.ts:143-150`); `withApprovals` wraps a router
  (`router.ts:236-292`).
- "Only the selected tool's callback runs, after input validation. Omitted approval permits
  execution. Invalid decisions and callback failures prevent the tool body from running."
  (`AUTH/tools.md:235-258`).

### Pausing

In the app's Worker, after input decoding (`apps/implementation/host.ts:907-951`):

- If the host passed a trusted approval, it must equal the tool name and the decoded input, or
  the call fails with `HostInputInvalid`.
- Otherwise the callback runs. `approved` continues, `denied` fails with `HostToolBlocked`, and
  `user-approval` fails with `HostToolApprovalRequired({ input, elicitation })` before the
  handler body runs.

On the host, `HostToolApprovalRequired` becomes a saved approval
(`sdk/implementation/tools.ts:1613-1619`), and the caller receives
`{ status: "approval-required", requestId, invocation, elicitation, expiresAt }`
(`sdk/implementation/tool-approvals.ts:127-133`).

### Where the pending state is kept

- A table `toolApprovals { id: apr_<uuid>, owner, status: pending | consumed, revision,
  encrypted, expiresAt }`. The payload `{ invocation, originalInput, issuer? }` is encrypted
  with the credentials cipher bound to the id (`tool-approvals.ts:23-35`, `:107-126`).
- The life is 15 minutes: `defaultToolApprovalLimits = { ttlMs: 15 * 60 * 1000 }`
  (`sdk/contracts/tools.ts:79`).
- A paused MCP `execute` program is different: the program stays a live in-memory run
  (`packages/mcp/src/implementation/executions.ts:315`), and after a restart the answer is that
  "the program was lost" (`packages/mcp/src/contracts/execute.ts:169-172`). A separate Durable
  Object record of issued requests is diagnostic only
  (`hosted/cloud/src/infrastructure/mcp-interaction-store.ts`).

### Resuming

- `resume({ requestId, response: { action: "accept" | "decline" | "cancel" } })`; "Never execute
  the original source again" (`AUTH/tools.md:260-273`).
- `resume` (`tool-approvals.ts:135-203`) is refused inside a transaction, requires the issuer
  to match, and does a compare-and-set from `pending` to `consumed` on `(id, status, revision)`
  that also wipes the encrypted payload (`:172-182`). Outcomes are `already-consumed`,
  `failed` / `expired`, `denied`, `cancelled`, or execution.
- Before running, the host re-snapshots the app, version and accounts and requires them to equal
  the saved invocation, else `{ status: "failed", reason: "context-changed" }`
  (`sdk/implementation/tools.ts:1672-1707`).
- It then calls the app again with the original input and a trusted
  `approval: { tool, input }` (`tools.ts:1732-1748`), which the Worker checks as described above.
  The approval callback is not run a second time.

### Modes

- Model mode: the result is `approval-required` with `elicitation.message`
  (`AUTH/tools.md:260-273`).
- Native mode: `/mcp?elicitation_mode=native` uses MCP `elicitation/create`
  (`AUTH/tools.md:275-288`).
- Browser mode: `/mcp?elicitation_mode=browser` gives an `approvalUrl` that "may have expired,
  been consumed, or been lost on restart" (`AUTH/tools.md:290-296`).
- `ctx.elicit({ mode: "form", … })` asks a question from inside a handler
  (`AUTH/tools.md:290-296`).
- Background work keeps the rules: "Background operations retain approval rules and fail if they
  require live input." (`AUTH/workflows.md:46-47`).

## 7. Workflows

### How steps are persisted and retried

- The framework defines a driver interface and leaves durability to the backend:
  `WorkflowDriver { do, sleep, sleepUntil }`, "The backend supplies checkpoints and timers; app
  framework code supplies callbacks." (`apps/contracts/workflows.ts:230-243`).
- The backend is Cloudflare Workflows. `AppWorkflows extends WorkflowEntrypoint`
  (`sdk/implementation/workerd-entry.ts:521`) maps `driver.do` to the native `step.do`, and
  `sleep` / `sleepUntil` to the native ones (`workerd-entry.ts:538-561`). A non-retryable
  failure is rethrown as Cloudflare's `NonRetryableError` (`:545-548`).
- On Cloud the runtime wraps the Workflows binding: `namespace.create({ id: run, params:
  { run } })` and `.get(run).status()` (`hosted/cloud/src/infrastructure/workflow-runtime.ts`).
  On self-host the same interface is a wrapped binding in the bundled workerd
  (`hosted/self-host/scripts/package-runtime.ts:257`).
- The host keeps its own row per run in `workflowRuns` with status `queued`, `running`,
  `complete`, `errored` or `terminated`, and reconciles it against the backend
  (`sdk/implementation/workflows.ts:54`, `:389-432`).
- A step's identity is the SHA-256 of `[runId, kind, name, count]`
  (`apps/implementation/workflow-context.ts:83-103`), and the native step name is
  `do:<name up to 100 chars>:<stepId>` (`:115-156`).
- A mutation run as a step is made idempotent in the app's own database: the SQL wrapper creates
  `_executor_step_receipts`, and a saved receipt with a matching fingerprint returns the stored
  result and restores its emitted events, while a different fingerprint fails with "This
  workflow step already ran with different input." (`apps/implementation/sql.ts:268-302`). The
  guide: "A mutation run as a step writes only inside one `ctx.sql.transaction(...)`, which also
  records the step's receipt, so a retried step never repeats its writes"
  (`AUTH/workflows.md:17-23`).
- Retries are `{ limit, delay, backoff: constant | linear | exponential }`
  (`apps/contracts/workflows.ts:50-54`). Any untyped error is retryable unless it is a
  `NonRetryableError` (`workflow-context.ts:31-50`).

### Limits

- Step timeout defaults to 10 minutes (`workflow-context.ts:105`, `:179`).
- A step's output must be JSON of at most 1 MiB (`apps/contracts/workflows.ts:104-107`).
- Workflow names are 1 to 200 characters (`workflows.ts:16`); a start key is 1 to 128
  (`:333`); a list returns 1 to 100, default 20 (`:340`; `AUTH/workflows.md:35-42`).
- Start input is at most 1 MiB of JSON (`AUTH/workflows.md:35-42`).

### What the docs say workflows cannot do

"V1 has no webhook/event wait, durable human-input request, or restart helper. Background
operations retain approval rules and fail if they require live input."
(`AUTH/workflows.md:46-47`). The workflow body itself has "no `ctx.sql`, accounts or `elicit`"
(`AUTH/workflows.md:3-8`).

## 8. Storage

### ctx.sql

- "An app with SQL files in `migrations/` owns a SQLite database" (`AUTH/storage.md:3-6`), and
  "Each configured app has its own database, kept across versions" (`AUTH/storage.md:64-65`).
- The database is a Durable Object facet. One supervisor Durable Object exists per app;
  `state.facets.get("data", …)` loads the app's own Worker class `ExecutorAppData` into it
  (`packages/app-data/src/cloudflare.ts:302-322`). The runner routes an invocation there when
  `invocation.database && dataOperations.has(operation)`
  (`sdk/implementation/app-runner.ts:410-411`, `:689-703`). So the handler and its SQLite run in
  the same isolate, and `sql.exec` is synchronous.
- `authorSql(storage, { signal, step?, emitted? })` (`apps/implementation/sql.ts:120-326`):
  - refuses every statement after the call ends or its signal aborts (`:132-136`);
  - snapshots and restores six PRAGMA settings and rolls back a statement that changes one
    (`:84-111`, `:141-149`);
  - checks the binding count (`:176-181`; limit 100, `apps/contracts/sql.ts:76`);
  - runs a write outside a transaction as `storage.transactionSync(statement)` (`:188`);
  - gives queries read-only SQL by running each statement inside `transactionSync`, throwing to
    roll it back, and comparing `total_changes()` before and after; a change gives "Queries are
    read-only. Change data from a mutation." (`:199-218`);
  - offers `transaction(work)`, which cannot nest and whose callback must not return a thenable
    (`:240-314`).
- Reserved tables are `_executor_step_receipts`, `_executor_step_events`,
  `_executor_migrations` and `_executor_legacy_rows` (`sql.ts:24-35`).
- Cursor shape: `exec(query, ...bindings)` with `toArray()`, `one()`, `rowsRead`,
  `rowsWritten`; numbers bind as REAL (`AUTH/storage.md:71-77`).

### Migrations

- Files match `/^(\d+)_[A-Za-z0-9_-]+\.sql$/` (`sql.ts:359`).
- `migrate(storage, files)` (`sql.ts:473-543`) runs in one `transactionSync`. Each file's hash
  is the SHA-256 of its content with CRLF normalised (`:444-450`). The recorded history must be
  a byte-identical prefix of the files, else `MigrationHistoryChanged` (`:495-509`). Pending
  files run with `storage.sql.exec`, and a row `(id, path, hash, applied_at)` is inserted.
- The host calls it at deploy before writing the version row; a failure is
  `VersionBuildFailed` at stage `migrate` (`sdk/implementation/apps.ts:522-535`).
- "If one fails, the deploy fails… nothing is applied, and the previous version stays active."
  (`AUTH/storage.md:142-150`).

### ctx.cache

- API: `ctx.cache.get({ key, schema, freshFor, staleFor, load })`, `forAccount`,
  `stale: "revalidate"`, `invalidate(key)` (`AUTH/tools.md:298-321`).
- Storage: two tables, `executor_cache` and `executor_cache_usage`, in the supervisor Durable
  Object's own SQLite, with triggers that keep a running byte and entry count
  (`packages/app-cache/src/sqlite.ts:27-51`; wired at `packages/app-data/src/cloudflare.ts:231`).
- A loader holds a 15-second lease renewed every 5 seconds, so one caller loads and others wait
  (`packages/app-cache/src/contracts/cache.ts:30-36`).

### The new format's storage

- SQL is Effect's `SqlClient` over an RPC interface, `AppSql { exec, batch, transact, readOnly,
  databaseSize }` (`packages/apps-next/src/contract.ts:160-179`). The database is a host-owned
  Durable Object in a facet named `"app"`, and "No app code runs in a Durable Object"
  (`contract.ts:8-25`; `packages/apps-host/src/worker/entry.ts:1788-1791`).
- Because `BEGIN`, `SAVEPOINT`, `COMMIT` and `ROLLBACK` are refused by Durable Object SQLite,
  an interactive transaction is pull-based: the database asks the app for each command through
  a `SqlTxnFeeder` (`contract.ts:116-151`).
- Migrations may be `.sql` or `.ts`, run through Effect's migrator, and are "known by its
  number, not its contents": an edited applied migration is neither rerun nor detected
  (`NEXT/data.md:31-79`; `packages/apps-next/src/entry.ts:26-48`,
  `packages/apps-next/src/migrations.ts:9-10`). This differs from today's hash check.
- **FileSystem.** Effect's `FileSystem`, "rooted at the app's own storage. Read, write, stream,
  stat, list, copy, rename and remove work; `chmod`, links, `watch` and temporary files fail
  with a clear error. Files are served only through the app's own routes." (`NEXT/data.md:81-86`).
  The host interface is `HostFiles { read, stream, write, stat, list, makeDirectory, copy,
  rename, remove }` (`contract.ts:876-895`). One write is at most 100 MiB and an app's files at
  most 5 GiB (`packages/apps-host/src/contracts/limits.ts:8-11`). Paths with `.`, `..`,
  backslashes or NUL are refused (`NEXT/data.md:102-106`). On Cloud the files are in object
  storage, so a directory rename goes file by file and an append rewrites the whole file
  (`NEXT/data.md:108-141`).
- A `KeyValueStore` is a table in the app's database
  (`packages/apps-next/src/runtime.ts:1072`), and the version's own text files are read with
  `apps/source` (`NEXT/data.md:143-158`).

## 9. Enforced limits and where the code enforces them

| Limit | Value | Where |
| --- | --- | --- |
| MCP `execute` time | 5 minutes, shared; approval wait not counted | `packages/mcp/src/contracts/execute.ts:386-389`; `AUTH/storage.md:198-204` |
| Tool calls per call | 100 | `execute.ts:386-389`; checked at `packages/mcp/src/implementation/execute.ts:2269` |
| `execute` code size | 65,536 characters | `packages/mcp/src/contracts/execute.ts:22-28` |
| Concurrent executions | 64 | `execute.ts:22-28`; admission at `packages/mcp/src/implementation/executions.ts:747` |
| Result size hint | 500,000 characters | `execute.ts:263` |
| Workflow step timeout | 10 minutes default | `apps/implementation/workflow-context.ts:105` |
| Workflow value | 1 MiB JSON | `apps/contracts/workflows.ts:104-107` |
| Webhook register, handle, unregister | 45 seconds each | `sdk/contracts/webhooks.ts:41-45` |
| Account check | 15 seconds | `AUTH/storage.md:198-204` |
| Schedule interval | at least 60 seconds | `apps/contracts/schedules.ts:6` |
| Approval life | 15 minutes | `sdk/contracts/tools.ts:79` |
| Credential handle life | 1 hour | `sdk/implementation/credential-handles.ts:35` |
| Credential rewrite body | 1 MiB | `credential-handles.ts:36` |
| Event data | 250 KiB JSON; 100 events per invocation | `apps/contracts/events.ts:29-34` |
| Icons | 8 icons, 32 KiB | `apps/contracts/icons.ts:6` |
| SQL bindings | 100 per statement | `apps/contracts/sql.ts:76`; checked at `apps/implementation/sql.ts:176-181` |
| SQL statement, row, columns | 100 KB, 2 MB, 100 columns | Cloudflare's own, listed in `AUTH/storage.md:168-196` |
| Cache key, value, batch, total, retention | 8,192 B; 2,000,000 B; 128 entries and 8,000,000 B; 100,000 entries and 128,000,000 B; 7 days | `packages/app-cache/src/contracts/cache.ts:21-41`; checked in `packages/app-cache/src/sqlite.ts:114-223` |
| Cache `load` time, waiter | 90 seconds; 10 seconds | `cache.ts:29`, `:38` |
| Source | 4,096 files, 16 MiB | `sdk/contracts/source.ts:465` |
| One compiled file | 2,000,000 bytes | `sdk/contracts/compiled-file.ts` |
| Removed paths in one commit answer | 100 paths, 16 KiB | `sdk/contracts/source.ts:282` |
| Build admission (Cloud) | 2 at once, 50-second lease | `hosted/cloud/src/compiler.ts:29-103` |
| UI subscription silence | 45 seconds | `apps/implementation/ui-client.ts:175-191` |
| UI reconciliation read | 30 seconds | `apps/implementation/optimistic.ts:168-200` |
| App sign-in attempt, code, session | 10 minutes, 60 seconds, up to 7 days | `hosted/server/src/implementation/app-sessions.ts:185-251` |

Notes:

- "There is no row budget" for SQL (`AUTH/storage.md:168-196`).
- Memory: the only memory limit handled in code is the build's, where a Worker memory error
  becomes `BuildMemoryExceeded` (`hosted/cloud/src/infrastructure/runtime.ts:205-219`). No
  per-app memory setting appears in the Worker load options
  (`sdk/implementation/app-runner.ts:557-566`).
- On self-host all apps share one thread: "app code that never returns… stops the whole
  instance from answering", with a stall watchdog defaulting to 60 seconds
  (`hosted/self-host/README.md:112-131`).
- The database facet is aborted and recreated when idle to regain its subrequest allowance
  (`packages/app-data/src/cloudflare.ts:278-289`).

New-format limits, all in `packages/apps-host/src/contracts/limits.ts`:

- 600 background wakes an hour, then one a minute (`:23-25`).
- First response within 60 seconds, ceiling 10 minutes (`:27-28`).
- Database 8 GiB, records 500 MiB (`:29-30`).
- CPU 30,000 ms per call (`:53-55`), passed to the loader at
  `packages/apps-host/src/worker/entry.ts:1507`. The guide says "No host's CPU limit protects
  you": the limit did not stop a loop on self-host (`NEXT/background.md:204-207`).
- 60 deploys per organization per hour (`:61-63`).
- Public paths: 60 requests and 10 writes a minute per address (`:71-75`).
- Install: 1,000 packages, 256 MiB downloaded, 512 MiB unpacked (`:85-91`).
- Loaded code 64 MiB (`:98`).
- SQL over RPC: 100,000 rows or 16 MiB per result, 2,000 statements per batch, 32 savepoints,
  a transaction idle 10 seconds or alive 20 seconds
  (`packages/apps-host/src/worker/app-database.ts:24-39`).

## 10. Tenancy and access as the SDK sees it

- `OwnerId` is a non-empty branded string and nothing more. Its comment is the SDK's whole
  position: "App-defined owner of a resource: any non-empty external identifier — a product's
  user, org, group or service id. Opaque data with no core permission meaning: core stores it
  and answers owner-constrained lookups, while visibility, sharing and hierarchy stay product
  decisions. Cross-owner references are valid… and imply no inherited access. Nothing is
  registered SDK-side, and no prefix is required." (`sdk/contracts/shared.ts:74-85`).
- The same line recurs across the contracts: "Ownership is a storage primitive, not
  authorization; the caller decides who may do this." (`sdk/contracts/owner.ts:37`); "an owner
  filter is not an authorization claim" (`sdk/contracts/executor.ts:353-355`); "The owner is a
  filter, not authorization" (`executor.ts:450-451`); "Bounded definition and history reads
  preserve product-owned authorization." (`sdk/contracts/workflows.ts:56`).
- The product plugs in through hooks on the executor options: checks that an app may still use
  an account, that the current actor may still acquire credentials, and that a stored OAuth
  client may be used (`sdk/contracts/executor.ts:118-263`), and an optional "product-owned
  metadata lifecycle" whose failure rolls back the resource write (`executor.ts:320`).
- The only owner-level operations in the SDK are lifecycle: `GET /v1/owners/:owner/removable`
  and `DELETE /v1/owners/:owner`, which deletes every record of one owner and is refused while
  workflows run or webhook subscriptions are live (`sdk/contracts/owner.ts:38-58`).
- The glossary agrees: Owner is "The opaque product identity to which an account, configured
  app or version belongs. Ownership does not grant access to another resource."; Management
  access is "Permission to configure a resource. It does not grant permission to use its
  credentials." (`CONTEXT.md`).
- A reusable policy type sits beside the SDK, not in it: actions `discover, read, run, manage,
  data` and a per-app tool scope of `all`, `readOnly` or `selected`
  (`packages/authorization/src/contracts/policy.ts:4-41`).
- Audiences are the hosted product's, not the SDK's. `AppAudience` is `private`, `everyone` or
  `groups` (up to 1,000 groups) (`hosted/server/src/contracts/resource-access.ts:29-44`).
  `requireAppUse` is one SQL query over membership, the app's audience, its creator and group
  membership, after checking that the app's owner is the organization
  (`hosted/server/src/implementation/resource-policy.ts:433-447`).
- The product rules: any member can deploy and an app starts private; the creator and the
  organization's owners and admins manage it; "Managing an app does not grant its use"; "The
  server rechecks the caller's grant, current membership and these rules on every API call."
  (`AUTH/deploy.md:381-394`).

## 11. The newer "apps 2" format

### What it is

- An app is "an ordinary Effect 4 program that exports its Layer as `app`"
  (`NEXT/SKILL.md:1-14`). The package exports only `Session, App, Accounts, Provider, Settings,
  Access, Webhooks, Http, Ask, Changes, McpServer, RemoteMcp, Parts`; "Everything else (SQL,
  files, settings, routes, tools, the MCP server, workflows, scheduled jobs, logging and
  tracing) is Effect's own, under its own name" (`packages/apps-next/src/index.ts:5-22`).
- It is off by default on local and self-host and turned on with
  `EXECUTOR_APPS_PLATFORM=true` (`NEXT/SKILL.md:20-38`).
- The host and the app share only plain data: "Plain TypeScript only: no Effect type crosses
  it, because the app and the platform each run their own copy of Effect"
  (`packages/apps-next/src/contract.ts:1-6`).

### How it differs from today's format

| Area | Today's format | New format |
| --- | --- | --- |
| Entry | `export default defineApp(…)` | `export const app = Layer.mergeAll(…)` (`NEXT/SKILL.md:8-10`) |
| Tools | `query` / `mutation` in a `router` | Effect `Tool` in a `Toolkit`, served by the app's own MCP server at `/mcp` (`NEXT/mcp.md:1-62`, `:169-199`) |
| Read versus write | the kind of operation | `.annotate(Tool.Readonly, true)` (`NEXT/mcp.md:135-167`) |
| Approval | per-tool callback | none per tool: "A tool not marked read-only is treated, on every host and in every mode, as a tool that needs approval" (`NEXT/mcp.md:137-149`) |
| Questions | `ctx.elicit` | `Ask.ask`; the handler "runs again from the top" (`NEXT/mcp.md:712-723`) |
| HTTP | none of its own | the app has its own routes through `HttpRouter` and its own address (`NEXT/SKILL.md:87-95`) |
| SQL | synchronous `ctx.sql` in the same isolate | `SqlClient` over RPC to a host-owned database (`contract.ts:8-25`) |
| Migrations | `.sql`, hash-checked | `.sql` or `.ts`, known by number only (`NEXT/data.md:73-79`) |
| Files | read-only `ctx.files` | a writable `FileSystem` (`NEXT/data.md:81-106`) |
| Cache | `ctx.cache` | `KeyValueStore` in a table (`NEXT/data.md:160-164`) |
| Workflows | `workflow` + `step.do` on Cloudflare Workflows | Effect `Workflow` / `Activity` / `DurableClock`, state in the app's own database (`NEXT/background.md:1-21`) |
| Schedules | four helpers on mutations | Effect `ClusterCron` (`NEXT/background.md:371-393`) |
| Page data | `createAppClient` over three fixed endpoints | Effect `HttpApi` defined once, called with `client(Api)` (`NEXT/page.md:119-199`) |
| Credentials | sealed handles swapped by the proxy | the real token, `Redacted`, with host checks in the app-side client |
| Public access | none: "public sharing are not part of this version" (`AUTH/ui.md:61-68`) | `Access.declare({ public: [...] })` (`packages/apps-next/src/Access.ts:1-37`) |
| Identity | resolved by the host per call | an `x-executor-identity` header the host sets and strips (`contract.ts:32-37`) |

Details behind the rows:

- **Stateless execution.** The bundle's default export is a stateless `WorkerEntrypoint` with
  methods `describe`, `serve`, `wake`, `cleanup`, `migrate`, `accountEvent`, `checkAccount`,
  `cancelRun`, `rerunRun`, `runJob` (`contract.ts:222-301`). "Nothing in memory survives a
  request" (`NEXT/SKILL.md:119-122`).
- **Background work** runs only inside `wake()`, which the host calls from one alarm, one at a
  time; every other call reports when the next wake is due (`contract.ts:21-25`, `:405-431`).
  The engine is Effect's cluster with SQL message and runner storage
  (`packages/apps-next/src/runtime.ts:53-63`, `:909-1015`).
- **Workflows replay.** "The body runs again from the top on every wake"; each `Activity`'s
  result is stored once (`NEXT/background.md:16-21`). Activities are matched by name across
  deploys, so renaming one a sleeping run has passed "runs it again"
  (`NEXT/background.md:149-171`). An ended run is kept 30 days (`NEXT/background.md:146-147`).
- **Scheduled jobs** that fail are delivered again until the slot is a day old
  (`NEXT/background.md:411-413`).
- **Approvals** are created by the host's gateway and kept in its own table
  `apps_host_approvals` with the same 15-minute life and single claim
  (`packages/apps-host/HOSTING-APPROVALS.md:8-12`). With an API key in automatic mode nothing
  stops a write tool (`NEXT/mcp.md:144-153`).
- **Questions survive a restart without host storage of answers.** `Ask.ask` records the
  question and interrupts the handler; `Ask.layer` returns MCP `InputRequired` with a
  `requestState` holding earlier answers, signed with HMAC-SHA-256 under a key kept in the app's
  own key-value store, and scoped to caller, tool and arguments
  (`packages/apps-next/src/Ask.ts:6-20`, `:74-87`, `:126-209`). For `call`, the host also keeps
  a single-use row for 24 hours so `resume` can send the call again after a restart; a paused
  `execute` still answers that its program was lost (`HOSTING-APPROVALS.md:13-17`).
- **Credentials.** `AccountCredential` is "A fresh, real credential" with `token` and `fields`
  (`contract.ts:773-788`). The app-side account wraps them in `Redacted`
  (`packages/apps-next/src/Accounts.ts:266-274`) and its `http` client refuses a host the
  provider does not declare: "account.http does not send its token there… or use
  account.accessToken with a client of your own" (`Accounts.ts:381-387`). No sealing function
  is referenced in `packages/apps-host/src` or `packages/apps-next/src`. The new outbound
  Worker checks the URL's host name and follows redirects itself, removing `authorization`,
  `cookie` and `proxy-authorization` on a cross-origin hop
  (`packages/apps-host/src/worker/entry.ts:444-492`).
- **Page refresh** is a signal, not a snapshot. The runtime sets `pagesChanged` when a statement
  wrote rows and is not a schema change or a write to the runtime's own tables
  (`runtime.ts:619-626`, `:750`); the host then tells open pages, which listen on
  `/_executor/changes` with `EventSource` and invalidate one reactivity key carried by every
  query (`packages/apps-next/src/page/Changes.ts`, `page/client.ts:9-13`). A mutation
  invalidates the same key when it succeeds. `Changes.notify` covers a change the database
  cannot see (`packages/apps-next/src/Changes.ts:1-13`). No optimistic-update helper appears in
  `apps/page`'s export list (`NEXT/page.md:68`).
- **Page build.** The built-in build covers TypeScript, JSX, CSS and Tailwind with no build code
  of the app's; a page with `ui/vite.config.ts` is built with the app's own Vite in a sandbox on
  local only, and otherwise must arrive built as `ui/dist/` (`NEXT/page.md:23-33`, `:90-110`).
  The sandboxed install runs `bun install --ignore-scripts`
  (`packages/apps-host/page-build-sandboxes.md:76-77`). On Cloud a page may import only a fixed
  list from Effect, React and `apps` (`NEXT/page.md:10-14`, `:55-72`).
- **No WebSocket at the app's address**: the forwarder drops the `Upgrade` header, so a page is
  pushed to with Server-Sent Events (`NEXT/page.md:245-257`).
- **Rollback** behaves as today: "Activating an earlier version deploys that version's kept
  source again. It runs no migration, so its code meets the newer schema" (`NEXT/data.md:36-41`).
  The guide adds a rule today's lacks: "A migration adds; it doesn't take away what the running
  version reads" (`NEXT/data.md:58-66`).

### What that suggests about where the authoring API is heading

Stated by the source, without inference beyond it:

- The framework's own surface is shrinking to what a general library cannot provide: identity,
  linked accounts, settings, public access, questions, change notification
  (`packages/apps-next/src/index.ts:5-22`).
- An app is becoming an ordinary HTTP server with an MCP endpoint, not a catalog of handlers:
  it has its own address, routes and MCP server (`NEXT/SKILL.md:87-95`, `NEXT/mcp.md:1-4`).
- Storage moves from in-isolate synchronous SQL to an RPC-backed client, and gains writable
  files (`contract.ts:160-179`, `:876-895`).
- Approval moves from author-defined callbacks to a host rule keyed on one read-only flag
  (`NEXT/mcp.md:137-149`).
- Credential protection moves from the egress proxy to the app-side client
  (`contract.ts:773-788`; `Accounts.ts:381-387`).
- Live data moves from server-pushed snapshots with optimistic replay to a change signal plus
  refetch (`page/client.ts:9-13`).
- Both formats are still served side by side at this commit, chosen by the `apps` major version
  (`sdk/contracts/source.ts:74-97`), and several new-format names are marked provisional in
  their own comments (`Access.ts:5`, `Http.ts:2`).

## Worth keeping as it is

These parts of the shape are plain data and plain functions, and none of them needs workerd:

- **The declaration builders.** `defineApp(requirements, definition)`, `query` / `mutation`
  with `{ description, input, output?, approval? }`, `router` with nested dotted paths, and the
  schedule helpers only record data and wrap Promise callbacks (`app.ts:286-330`,
  `operations.ts:161-218`, `router.ts:79-110`, `schedules.ts:25-107`).
- **The read/write split.** A query gets read-only SQL and cannot emit events; a mutation gets
  the writer (`apps/implementation/host.ts:961-977`). The enforcement technique, an
  always-rolled-back transaction checked with `total_changes()`, is ordinary SQLite
  (`sql.ts:199-218`).
- **Approval as a three-valued callback** run after input validation, with the paused call kept
  as an encrypted, single-use, expiring record and resumed with the stored input plus a trusted
  approval that the runtime compares to the tool and input (`host.ts:907-951`;
  `tool-approvals.ts:107-203`; `tools.ts:1672-1748`).
- **The provider declaration.** `{ name, hosts, auth: { key: secrets(...), oauth: oauth2(...) },
  health }` with `user` and `app` scopes, and the rule that an account keeps the hosts it was
  connected with (`provider.ts:81-93`; `AUTH/accounts.md:7-17`, `:97-101`).
- **Sealed credential handles.** Authenticated encryption of the secret with its allowed hosts,
  app and expiry, opened by whatever sits on the outbound path. It is Web Crypto and string
  handling; only the interception point is workerd's (`credential-handles.ts:76-115`,
  `:634-749`).
- **The URL policy** for private host names (`packages/utils/src/url-policy.ts:91-111`).
- **OAuth renewal** by a claimed row with a lease and a conditional write-back
  (`oauth.ts:248-250`, `:2505-2570`).
- **Versions and activation.** Immutable version rows pointing at a retained build, activation
  as a compare-and-set pointer move with `expectedVersion`, and the promotion rule on deploy
  sequence (`version.ts:11-25`; `apps.ts:569`, `:897-928`).
- **Migrations.** Numbered files, one transaction, a content hash per applied file, and refusal
  when history is not a prefix (`sql.ts:444-543`).
- **The step receipt.** A step identity hashed from run, kind, name and count, stored with a
  fingerprint in the same transaction as the step's writes (`workflow-context.ts:83-103`;
  `sql.ts:268-302`). The driver interface `{ do, sleep, sleepUntil }` is three functions
  (`apps/contracts/workflows.ts:230-243`).
- **The UI wire contract.** Three POST endpoints, a context injected by the host into the HTML,
  whole-result snapshots over Server-Sent Events with a heartbeat, a per-app revision counter
  plus a periodic tick, and JSON-equality deduplication (`apps/contracts/ui.ts:91-160`;
  `sdk/implementation/live.ts`).
- **The optimistic client.** A serial write queue with projection replay and re-read of mounted
  queries is browser code only (`optimistic.ts`).
- **The app-origin session.** A separate origin per app, a `__Host-` cookie, and a short
  attempt/grant/proof exchange with the main origin, rechecked against the parent session on
  every use (`app-sessions.ts:185-260`; `app-ui.ts:112-161`).
- **The cache contract.** Keys, fresh and stale windows, a loader lease, and running usage
  totals kept by triggers in two SQL tables (`packages/app-cache/src/contracts/cache.ts:21-41`;
  `sqlite.ts:27-51`).
- **The ownership stance.** An opaque owner id as a storage filter with authorization left to
  the embedding product (`sdk/contracts/shared.ts:74-85`).

## What could not be established

- **Runtime behaviour was not observed.** Nothing was installed, built or run, so every
  statement about behaviour comes from reading code and documentation. Figures the guides give
  as "measured" on Executor Cloud are the guides' own.
- **How dependency installation disables lifecycle scripts in today's format.** The repository
  calls `installDependencies` from `@cloudflare/worker-bundler` against an in-memory file
  system (`worker-dependencies.ts:29-47`) and the guide says scripts are disabled
  (`AUTH/deploy.md:563-572`), but that package's source is not in the clone.
- **A per-app memory limit while app code runs.** None was found in the Worker load options or
  the facet supervisor; only the build's memory failure is handled. What workerd or Cloudflare
  applies by default is outside the repository.
- **CPU limits in today's format.** No CPU setting was found for today's format. The new format
  passes 30,000 ms, and its guide says the limit did not stop a loop on self-host.
- **How DNS rebinding is stopped.** The code checks only the name in the URL. Refusal of a
  public name that resolves to a private address is delegated to Cloudflare's
  `global_fetch_strictly_public` flag on Cloud and to the bundled workerd's network service on
  self-host; neither implementation is in the repository.
- **Self-host workflow durability.** Self-host uses a wrapped Workflows binding inside a custom
  workerd build; where its checkpoints and timers are stored was not traced.
- **Exact lines of the OAuth claim and write-back statements.** `oauth.ts` is 3,304 lines; the
  two line ranges marked "about" were located by search, not read in full context.
- **The `execute` sandbox.** `packages/mcp/src/implementation/execute.ts` (2,675 lines) was only
  searched for the tool-call limit; how the model's program is isolated and timed was not read.
- **Cloud Git hosting internals.** The Cloud source store talks to remotes on
  `*.artifacts.cloudflare.net`; how that service stores repositories is outside the repository.
- **Whether today's format will be retired.** No deprecation statement for `defineApp` was
  found in the repository's Markdown; the two formats coexist at this commit.
- **App-to-app calls and a local dev loop.** "App-to-app calls and `executor dev` remain
  deferred" (`AUTH/deploy.md:632-633`); no implementation was found to describe.
- **Not read:** `AUTH/integrations.md`, `AUTH/starter.md`, `AUTH/upgrades/*`, the new format's
  `accounts.md`, `webhooks.md`, `testing.md` and `effect4.md` beyond the passages cited, and
  `RemoteMcp.ts`, `McpServer.ts`, `Webhooks.ts`, `Skills.ts` in `packages/apps-next/src`.
