# 0403. Source, Versions and App packages: built by the server, declared once, moved as a file

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps, Reach and the three tiers), ADR 0402 (the App sandbox, where the build runs),
  ADR 0020 (skills: files kept per version in the blob store, the server's zip reader and writer), ADR 0055 (the
  export file a server already writes), ADR 0002 and ADR 0180 (the licenses), ADR 0079 (stored bytes), ADR 0005 (an
  optional service behind an env var), ADR 0301 (a team's package, which this is not), ADR 0060 (native mode)
- Code: the two MIT packages, `@agenteschat/app` (the Authoring package) in `packages/app`
  (`packages/adapters/test/app-package.test.ts`) and `@agenteschat/app-kit` (types only) in `packages/app-kit`
  (`packages/app-kit-runtime/test/package.test.ts`), each held to MIT and to no AGPL code. The build is
  `packages/adapters/src/app-sandbox/build/`: `pipeline.ts` the stages, `source.ts` what a source is refused for before
  any of them, `packages.ts` and `npm.ts` the npm packages and the mirror, `bundle.ts` and `ascii.ts` the bundle,
  `replaced.ts` the packages the platform replaces, `declaration.ts` the Declaration's shape, `types.ts` the types written from it, `ask.ts` what the server gets. Where it
  runs is ADR 0402's (`AppSandbox.build`). Versions are `packages/engine/src/workspace-apps/`: `submitAppVersion`,
  `appVersionFiles`, `appVersionProgram`, `secrets.ts`, `skills.ts` and `makeLive` (`live.ts`); tables `workspace_app_versions`,
  `workspace_app_version_files` and `workspace_app_files`, in the blob store under `workspace-apps/<app>/`. Config
  `APPS_NPM_REGISTRY`. Tests: `packages/adapters/test/app-build-*`, `packages/engine/test/workspace-app-versions.test.ts`,
  and on the real service `scripts/app-sandbox-test.sh build 2g`. Going live and back (§6) is `publish.ts`
  (`makeVersionLive`: the click names the Version and the one that was live as the person looked), what changes between
  two Versions `compare.ts`, what is kept of a build and building one again `builds.ts` (§9: `pruneBuilds`,
  `ensureBuilt`), behind `apps/server/src/routes/app/workspace-app-versions.ts`. What a Version waits for is one rule,
  `waitsFor` in `versions.ts`, read against the outside hosts and the accounts (ADR 0408) and the places of the workspace (ADR 0409) approved by then, so going back to a Version
  whose host or account was taken back waits for it and asks again. The request that names one Version is `requests.ts` beside it:
  a newer build that asks for nothing else leaves it as it is (`askToGoLive`), and an approval opens the named Version
  through `publishVersion`, unless another went live as the person decided or its builder held it back. The Versions of an app and the page of
  one (§13) are `/org/<org>/app-versions/<app>` and `…/<number>`: what both apps say `packages/client/src/lib/workspace-app-versions.ts`,
  web `apps/web/src/components/workspace-app/versions/`, phone
  `apps/mobile/src/features/workspace-apps/AppVersions.tsx` and `AppVersion.tsx`. Tests:
  `packages/engine/test/workspace-app-go-live.test.ts`, and two people at once on a real PostgreSQL in
  `packages/engine/test/app-database/`.
- Built: §1 to §11, §13 and §14, but for what follows. Not built yet: a Need of the kind `directory` (ADR 0409 §6), which is refused by
  name; of a Version's page (§13), "Choose" beside a Need, which is chosen on the app's request; the build's report of
  deprecated names (§7), of which there is none today; the caller's language on `ctx` (§2); taking a Version's source files along when a workspace
  changes its storage, where they stay readable at the old one (§5); and of §10, building against the Authoring package's major before.
- Code of §10: what this release has is `APP_PROTOCOLS` and `APP_KITS` in `packages/adapters/src/app-guards.ts`, and the rest is
  `packages/engine/src/workspace-apps/upgrades/`. `served.ts` says until when an older one is kept: 12 months from the day a
  server of this database first had the next (table `server_tasks`), and only while the release has it at all. `rebuild.ts` builds the
  live Version again from its own source (table `workspace_app_rebuilds`, job `workspace_app.rebuild`), one app at a time on the
  background lane and behind every person's build. It says where its source came from (`workspace_app_versions.rebuilt_of`), counts as made
  when that one was: a Version somebody submitted since is still the newer of the two. What stopped it for a reason that passes is tried again:
  no memory or npm out of reach ten minutes later, a build that ran out of time or memory, or a server that ended in between, a day later, three builds at most. An app that is Archived, held or deleted is left alone, and is built again once it is back. `outcome.ts` is what it came to and
  `tell.ts` the one notice of it (`workspace_app_update`), told again 3 months and 1 month before the end. After it an app of an older number is Paused (`outdated` in `standing.ts`), and one of an older kit has no page (ADR 0410 §9).
  On the web and the phone it stands over the app's Versions. What an older number was promised is held in CI: an app
  built for each number, as the build left it, is in `packages/engine/test/programs/` and runs whole
  (`packages/engine/test/workspace-app-protocols.test.ts`), and what the Authoring package promises is `packages/app/promised.txt`
  (`bun run check:app-kit`). Tests: `packages/engine/test/workspace-app-upgrades.test.ts`.
- To be confirmed, of §10: the 12 months count from each server's own upgrade, so whoever upgrades late has as long as
  anybody. Executions that are in flight on an older Version of a number no longer kept go on where they can and pause nothing, since only the
  live Version does.
- The App package (§11) is `packages/engine/src/workspace-apps/app-packages/`: `format.ts` writes and reads the file
  (over `packages/engine/src/zip.ts`), `export.ts` takes a Version out, `import.ts` looks at one (built, with nothing kept) and
  keeps it (built again, since the server holds nothing of the person's between the two). Its one added file is
  `agentes-app.json`, with `format`, `formatVersion`, `name`, `mark`, `origin` (`id`, `version`) and `declaration`. The
  origin id is made with the app (`workspace_apps.origin_id`, no id of anything else) and every app made from a package
  keeps the package's, a separate copy too: so a later package of the same app is offered to each. The dialog's second step says what
  was built once it is, and not each stage as it runs: the App sandbox doesn't tell them yet. It names the built app, whatever
  the file says of itself, and each of its npm packages. Routes
  `apps/server/src/routes/app/workspace-app-packages.ts`, where a build that takes long answers a 200 that sends spaces until it
  ends, with what refused it in the body (`apps/server/src/http/slow-json.ts`), an agent's tool `import_app` (ADR 0412), the workspace's own export
  `packages/engine/src/exports.ts` (`apps/<handle>-v<number>.zip`), web `apps/web/src/components/workspace-app/packages/`. Tests:
  `packages/engine/test/workspace-app-{packages,package-hostile,package-canary,import-tool}.test.ts`,
  `apps/server/test/workspace-app-packages.test.ts`, `apps/web/test/workspace-app-packages.test.tsx`.

## Context

A Workspace app is TypeScript an agent wrote (ADR 0401). Before any of it runs, four things have to be fixed: what
the source looks like and what it is written against, how the server learns what a piece of source has and needs,
how a change becomes something that runs and can be taken back, and how an app's source leaves one workspace for
another.

What the server has today:

- Skills keep their files per version in the blob store, and a new version shares the files it did not change (ADR
  0020). The server reads and writes zip archives itself (`packages/engine/src/zip.ts`).
- The server builds no code while it runs and downloads no npm package. The one kind of agent-written code it runs
  is a routine's script, in QuickJS inside the server (ADR 0317, proposed).
- It keeps no Git repository. The image carries Git only for the wiki's sync, which works on a temporary bare
  repository for each operation (ADR 0319).
- A team can be installed from one `.agentes` file, which ADR 0301 (proposed) calls a package with a `manifest.json`.
- `packages/setup` is the one MIT package. Everything else is AGPL-3.0-only (ADR 0002, ADR 0180).

The shape of an app's source follows Executor, an open-source app host under MIT. Its source was read at one commit
and none of it was run. Its present format is a `defineApp` call with plain Promise-based builders: tools as `query`
and `mutation` in a `router`, a workflow made of `step.do`, schedules, webhooks, numbered `.sql` migrations and a
React page. That authoring shape depends on nothing of the host under it. The host does: everything that runs there
is workerd on Cloudflare's services, source is a Git repository per app, a build does not type-check, and what an
app declares is evaluated afresh on each use.

## Decision

### 1. What an app's source is

- **One root `index.ts`** whose default export is `defineApp({...})`, built from plain Promise-based builders after
  Executor's present format. The product's own words are used where `GLOSSARY.md` has one (`durable`, not
  `workflow`). Source compatibility with Executor is not a goal.
- **The source tree:** `index.ts`, an optional `page.tsx`, an optional `package.json` with its lockfile, App
  migrations as `migrations/0001_name.sql` (numbered from 1 with no gaps, ADR 0404), App skills as
  `skills/<name>/SKILL.md` with files beside it (ADR 0409), and the app's own modules.
- **The definition's keys:**

  | Key | Holds | Its shape is in |
  | --- | --- | --- |
  | `name`, `description`, `mark` | what people and agents read of the app; `mark` is its color | §12, ADR 0409 |
  | `needs` | the things of the workspace the source asks for | below, ADR 0409, ADR 0411 |
  | `accounts`, `hosts` | App accounts, and the outside hosts called with and without a credential | ADR 0408 |
  | `tools` | a `router` of `query` and `mutation` | §2, ADR 0409 |
  | `durable` | Durable functions | ADR 0405 |
  | `schedules`, `webhooks` | what starts code unattended | ADR 0406 |
  | `listeners` | Listeners | ADR 0407 |
  | `on` | the handlers the platform calls: `message`, `takenBack` | ADR 0406, ADR 0409 |

- **Source never holds a workspace's ids.** It names what it needs as a Need. Under `needs` that is `need.agent`,
  `need.channel`, `need.person`, `need.browser`, `need.folder`, `need.wiki` or `need.directory`, each with a `label`
  the approval shows. A person binds each of these to a real one when approving Reach. Code reaches the bound thing
  as `ctx.needs.<name>` and never sees its id. A Need with nothing bound throws `not_bound`.
- **An App account is a Need with a key of its own.** Source names it under `accounts` with `account(...)`, not
  under `needs`, and code reaches it as `ctx.accounts.<name>`. Its Reach is approved as any other piece is.
  Connecting it to real credentials is a separate act after that approval, by whoever holds them (ADR 0408).
- **An Assignment** has its brief, the schema of its answer and its cap written inline in the Step that makes it,
  addressed to a Need (ADR 0409).
- **The page** is at most one entry, `page.tsx`, exporting one React component. It declares no routes: the host
  hands it the rest of the address and it draws its own navigation. A notification or a post links to a path inside
  the app. An app with no `page.tsx` has no sidebar entry (ADR 0410).
- **What an app imports is MIT.** The Authoring package, `@agenteschat/app`, is new code under MIT. The page is
  compiled against `@agenteschat/app-kit`, a types-only MIT package that describes the App kit. The kit itself stays
  AGPL-3.0-only and the platform supplies it when a page loads. So an app's source and its App package contain and
  import only MIT code.
- Code is written against the Workers runtime's web-standard APIs with Node compatibility, with no Bun APIs and no
  native addons (ADR 0402).

### 2. What the code is written against

The names below are the contract. The types of `@agenteschat/app` are written from them, an agent reads those types
through its building tools (ADR 0412), and the Building guide does not restate them (ADR 0409).

- **What is imported** is only builders, `z` and the error classes: `defineApp`, `router`, `query`, `mutation`,
  `durable`, `schedule`, `webhook`, `listener`, `account` with `secrets`, `secret`, `plain`, `certificate`, `oauth2`
  and `held`, the signatures `hmac`, `standardWebhooks`, `none` and `generated`, `need`, `publicWeb`, `z`,
  `AppError` and `PlatformError`. Everything the platform does for code hangs off `ctx`. `fetch` and `console` stay
  the runtime's globals.
- **A tool** is `query(options, handler)` for a read or `mutation(options, handler)` for a change, inside
  `tools: router({...})`, nested at will. Code and a page name it `orders.list`. An agent sees
  `<handle>_orders_list`.
- **A tool's options** are `description`, `input`, `output`, `approval`, `title` (its name for people) and
  `agents: false` (a tool for the app's own page, never among those agents can be offered). There are no MCP hints.
- **Approval** is `"ask"`, `"never"`, or `(ctx, input) => "approved" | "ask" | "denied"`. The function runs for
  every caller: `"denied"` refuses everyone with the code `denied`, and `"ask"` matters only when an agent calls. Left out, a tool never
  asks by itself, and the Tool Gateway's own ask for an outside action still applies (ADR 0409).
- **Context first, everywhere:** a tool is `(ctx, input)`, a schedule `(ctx, firing)`, an App webhook
  `(ctx, call)`, a Listener `(ctx, run)`, a Step `(ctx)`. A Durable function's body is `(step, input)` and gets no
  `ctx`, because it reaches nothing outside a Step.
- **Schemas are Zod 4**, exported by the Authoring package as `z`: one copy, the package's own.
- **`ctx` knows what the app declared.** `ctx.accounts.meta` exists in the types only if the app declares that account,
  and the same holds for Needs, Listeners, Durable functions and the app's own tools, with no annotation written by the
  author. The build writes these names from the Declaration into a file the check reads (§7). The type checker cannot
  work them out of `defineApp` by itself.
- **`defineApp` takes one object**, with each handler inside its builder. Two arguments, or a builder returned by a
  first call, left some names unknown and cost the author something.
- **Who is behind a call** is `ctx.caller = { via, agent?: { id, name }, person?: { id, name, level? } }`. `via` is
  one of `"page"`, `"agent"`, `"schedule"`, `"webhook"`, `"execution"`, `"listener"` and `"event"`. `level` is
  present only on a page. `ctx.signal` fires when the call must stop.
- **The caller's language** is given to code, as the viewer's is given to a page (ADR 0410). Its name on `ctx` is
  not chosen yet. Recommended: `ctx.caller.language`, since it is the caller's and not the app's (`defineApp`'s
  `language`).
- **An app's own tools** are called as `ctx.tools.<path>(input)`. One runs in the same call, as the same caller, so
  its `"denied"` and its input schema still apply. Another app's tools stay out of reach.
- **What comes back:** a schedule's handler, an App webhook's `handle` and the two `on` handlers return nothing.
  `respond` returns `{ status, headers?, body }`. A Durable function's return value is the execution's result,
  small JSON.
- **Durations** are a number of milliseconds or words such as `"30 seconds"`.
- **The rest of `ctx`** belongs to the ADR of its area:

  | On `ctx` | Area | In |
  | --- | --- | --- |
  | `sql` | the App database | ADR 0404 |
  | `durable`, `execution` | Durable executions | ADR 0405 |
  | `webhooks` | an App webhook's address | ADR 0406 |
  | `listeners` | Listeners | ADR 0407 |
  | `accounts`, `openSocket` | App accounts and outbound sockets | ADR 0408 |
  | `needs`, `workspace`, `notifications` | what the app reads, posts and tells; Assignments | ADR 0409 |
  | `needs.<browser>` | Visits | ADR 0411 |
  | `files` | App files | ADR 0415 |

- The Building guide says how to keep the types true: name the type of a row a statement returns, declare `output` on a
  tool whose answer a page reads, send dates as text (`z.iso.datetime()`), read what a Listener is sent before using it,
  and say in a tool's description what a `refine` checks, because whoever calls the tool does not see it.
- The types and the Building guide tell an author two things the runtime does at its edge. A connection opened in a
  tool, a Step or a handler is closed when that call is over, so only a Listener keeps one. A process may be stopped for
  a moment or ended, and code sees none of it except a call that is retried (ADR 0402).

The frame, in one file:

```ts
import { defineApp, router, query, mutation, durable, need, z, AppError } from "@agenteschat/app";

const Statement = z.object({ id: z.string(), month: z.string(), filedAt: z.iso.datetime().nullable() });

export default defineApp({
  name: "Fiscal desk",
  description: "Collects each client's statements and files them.",
  language: "en",
  mark: { color: "teal" },

  needs: {
    results: need.channel({ label: "Where results go", post: true, read: "from_now" }),
  },

  tools: router({
    statements: router({
      list: query(
        { description: "A client's statements.",
          input: z.object({ clientId: z.string() }), output: z.array(Statement) },
        async (ctx, input) =>
          (await ctx.sql.exec<z.infer<typeof Statement>>(
            "select * from statements where client_id = $1", input.clientId)).rows,
      ),
      collect: mutation(
        { description: "Fetch a client's statement now.", input: z.object({ clientId: z.string() }) },
        async (ctx, input) => {
          if (ctx.caller.person?.level !== "edit")
            throw new AppError("not_an_editor", "Only editors start a collection.");
          return ctx.durable.collect.start(input, { key: `collect:${input.clientId}` });
        },
      ),
    }),
  }),

  durable: {
    collect: durable({ input: z.object({ clientId: z.string() }) }, async (step, input) => {
      await step.do("tell", async (ctx) => {
        await ctx.needs.results.post({ text: "Statement filed.", link: `/clients/${input.clientId}` });
      });
    }),
  },
});
```

### 3. The errors code meets

- **`PlatformError`** is thrown by a call on `ctx` and by the global `fetch`. It carries a `code` from one closed
  list, plus `what`, `reason` and `retryable`. Code may catch any of them. Catching does not undo the refusal.
- **`AppError`** is thrown by the app: `throw new AppError("window_closed", "The 24-hour window closed")`. A page
  reads it as `app_error` with `appCode`. An agent reads the code and the message.
- Anything else thrown is `failed`, and its message goes to the app's log only.
- In a Step an `AppError` is final at once: it is never retried, and it reaches the body as `step_failed`. Any
  other throw is retried by the Step's policy. Only a failure the body does not catch leaves the execution Halted
  (ADR 0405).
- The closed list is the one a page reads (ADR 0410). A tool that lets a code escape hands it to the page under the
  same code. The codes that code can meet beyond a page's own are:

  | Area | Codes | In |
  | --- | --- | --- |
  | Reach | `not_bound`, `host_not_approved`, `needs_reconnect`, `read_only` | ADR 0408, ADR 0409 |
  | Data | `sql_refused` with `what`, `sql_error`, `ambiguous_columns`, `store_full` | ADR 0404 |
  | Durable | `step_failed`, which the body can catch | ADR 0405 |
  | Listeners | `not_running`, which an event sent to an execution that ended meets too (ADR 0405), and `stopping` | ADR 0407 |
  | Sockets | `too_many_sockets`, `redirected`, `handshake_failed` | ADR 0408 |
  | Certificate | `scheme_refused` | ADR 0408 |
  | A Visit's page | `navigation_stalled`, `insecure_address`, `element_not_found`, `field_masked` | ADR 0411 |
  | A Visit's browser | `visit_expired`, `no_browser` | ADR 0411 |
  | Limits | `rate_limited` with the seconds to wait, `limit_reached` with which limit | ADR 0413 |

### 4. The Declaration

- **The build runs the bundle once**, with no network and no accounts, and records what it declares with the
  Version. That record is the Declaration.
- **Nothing is evaluated afresh later.** No tool is discovered at call time and there is no async factory.
  Executor's `dynamicRouter` is left out of the first version.
- **It records** what the definition holds: the app's name, description and mark, its one language (`language`, which
  every app must name, ADR 0416), each tool with its kind, its input and its `output` as JSON Schema, its Needs, its
  accounts and hosts with each account's fields and which of them code may read, its Durable functions with their input,
  its schedules and App webhooks, its Listeners and which are keyed, the Needs its message handler listens on, and the
  names and descriptions of its App skills. The ADR that owns each key says what is recorded for it.
- **A sign-in in the Declaration** names its authorization and token addresses and its scopes, and may name the
  service's discovery address. It never names a client (ADR 0408).
- **A new Version's tier** comes from comparing its Declaration with the app's approved Reach (ADR 0401). Running
  code is never asked what it needs.
- The run that reads the Declaration has a time limit of 5 s, a Guard and a starting value (ADR 0413). An app that
  calls `fetch` while it loads is refused by the runtime itself and is still read. The app's start is part of the 5 s, so
  an app that never stops loading is refused by the same limit.

### 5. A Version

- **Immutable, and numbered 1, 2, 3 per app.** The list of Versions is the app's history.
- **It holds:**
  - the source files, the lockfile and the fetched npm packages
  - the built server bundle, the page's script, the module of the Authoring package's runtime part that the bundle
    imports first (ADR 0402), and a source map
  - its Declaration
  - the protocol number it speaks, which copy of the Authoring package it was built with, the App kit major its
    page was built for, the workerd compatibility date and the Node compatibility flag, named explicitly (ADR 0402)
  - who made it (a person, or an agent and for whom), its message, the Version it was made from and when
- **Source is files kept per Version in the blob store**, as skills are, with unchanged files shared between
  Versions. There is no Git on the server.
- **There is no working copy on the server.** A change is a set of file edits submitted against a base Version. If
  it builds, it becomes a new Version. If it fails, nothing is kept and the errors go back. If the base is no longer
  the newest Version, the change is refused. An agent on a computer edits a folder there and submits it. An agent
  without one reads and edits files through tools (ADR 0412).
- **Any number of built Versions can exist without being live.** A Test run names the Version it uses (ADR 0412).
- A Version whose source holds secret-like text is refused, with the line named and what it holds left out. Such text is
  a key by its known format anywhere, or a name that says password, secret, key or token set to letters with digits among
  them, 8 or more. In code and styles only what stands in quotes counts, since there the same names carry types and
  variables. A placeholder is none.
- **A file is stored once per app**, whatever its role and however many of its Versions hold it, and counts once toward
  the workspace's stored bytes.

### 6. Making a Version live, and going back

- **An app has one live Version.** Which tier a new one falls in, and that any Version can be held back, is ADR
  0401's.
- The owner's click names the Version that goes live, which is not necessarily the newest. A request to
  `manage_apps` names one Version, and a newer build does not replace it in that request. Where a later Version is
  live by the time somebody decides, approving opens that one, and the request says so and tells what that one tells. Automatic go-live, where
  the owner switched it on, applies to the newest Version that needs no wider Reach.
- **Going live is a dialog.** It says what changes in words, what the person approves by it, the changes to the
  shape of the data that going back will not undo, how many Durable executions are in flight with the choice to
  leave or move them, the schedules that start, the App webhook addresses that go live and the Listeners that
  restart. The source is one link away. It opens from a "Version N is ready" strip on the app's page and from the
  Versions tab. People who hold the edit level see the strip without "Make it live", and it leads them to the
  Version's page (§13).
- **A go-live is refused if the live Version changed since the person looked**, and says to look again.
- **Going back is making an older Version live again**, under the same tier rule. It reverses no data and nothing
  done outside. Approved Reach the live Version no longer uses stays until a person removes it, and the app's manage
  page points it out.
- What a go-live does to the App database, to executions in flight, to Listeners and to the old Version's process
  belongs to ADR 0404, ADR 0405, ADR 0407 and ADR 0402.
- Nothing is built and no Version goes live while the workspace is on hold (ADR 0414).
- An Archived app takes no Version until it is restored, and its Versions can still be read. An app Paused by itself
  takes one and stays Paused for whatever still pauses it: a new Version is how a pause for needing an update ends (ADR
  0401 §7).

### 7. The build

- **The server always does the build.** A local build is promised to nobody.
- **It runs in the App sandbox**, each stage as a short-lived confined process of its own, never in the server and
  never in a process that runs apps (ADR 0402). A build runs the app's code, since a macro in the source runs inside
  the bundler, which is why it is confined as an app is.
- **Four stages:**
  1. **Install**, when the app brings npm packages (§8).
  2. **Bundle.** Bun's bundler makes the server bundle for workerd and the page's one script, which is minified. The
     page is compiled against React and the App kit as the host puts them on the page, so its script carries only its
     own code. The script runs in a scope of its own and the platform writes the document around it (ADR 0410).
  3. **Run once**, to read the Declaration (§4). The supervisor then writes the types of `ctx` and of the page from it.
    4. **Type check**, with the TypeScript version the repository uses, on one thread, with settings the supervisor
       writes. The app's code and its page are checked one after the other, each with the names of the place it runs in:
       it takes the same time as one check and less memory. The packages' own types are not checked.
- **Only the install has a network**, and only one port to the server. The other three stages have none.
- **Every build type-checks**, and a type error refuses the Version with the compiler's own message handed back, in its
  long form with the line of source, which names the field where the short form often does not. The check stays in every
  build: it was the most expensive stage in every app measured, and at 1.8 s for the two heaviest it is not too high.
- **The bundle is fitted to the runtime by the build**, not by the app: a module address, a rule that turns a
  `require()` of a Node built-in into a module that asks the runtime for it, a list of built-in names, the
  platform's own aliases, and the runtime part of the Authoring package beside the bundle. ADR 0402 holds these and
  who answers for gaps in Node compatibility.
- **The server bundle is written in plain ASCII and not minified.** Every other letter becomes its `\u` form, in the
  text Bun's bundler printed and not in the source, since a plain search and replace is wrong after a backslash. The
  code means the same, but for `String.raw` and other tags that read `.raw`, a regular expression's `.source` and a
  function's `toString()`, and a variable whose name needs a letter beyond the basic plane does not load. The Building
  guide names these. The reason is memory (ADR 0402).
- **The date** a new build is made for is a constant of the server release, not the day of the build, so two servers on
  one release build alike (ADR 0402).
- **A build is refused**, naming what, for: a type error, `@ts-nocheck` or a `.d.ts` file of the app's own, which hide
  mistakes without a word, a schema that has no JSON Schema (a date, a map, a transform), by its tool and field, a
  bundle that fails to load, a page that imports `react-dom`, secret-like text, a dependency or a native addon that §8
  refuses, a path that is not portable (a case collision, a name Windows refuses), and a limit of §14. A bundle over its
  limit is refused with the largest npm packages in it, and a check ended for memory names the memory.
- **A failed build keeps nothing** and hands back the errors as the compiler, the installer or the runtime wrote them. A
  build that succeeds answers with a short report (ADR 0412), which also names each package an alias replaced and each
  use of a deprecated name. Those names are read through the compiler's own interface for programs, since its command
  line does not print them. Its makers call that interface unstable, so the image pins the compiler.
- **A source map is kept with the Version** and never served to a page, so later errors name source lines.
- **A stage's memory limit** is the supervisor reading its memory and ending it, as for a running app. A limit on
  the process's data segment does not work for a build: the bundler aborts under a limit several times its real use.
- The compiler and React's and Node's type declarations become real dependencies of the image for the App
  sandbox's role. The image is built with production dependencies only, and today they are development ones.

### 8. npm packages

- **An app may bring packages from the npm registry.** Adding one needs no approval, and the approval screen lists
  them. An npm package runs in the same App sandbox with the same Reach as the app's own code.
- **The server fetches them.** The install stage runs `bun install` as a confined process whose one port leads to a
  mirror in the server, and the mirror is the only thing that talks to the registry.
- **A lockfile with integrity hashes is kept in source**: `bun.lock`, text, one sha512 hash per package. The server
  takes its own address out of each entry, so the lockfile names no server and brings back the same packages on
  another one.
- **Lifecycle scripts never run.** The installer is told not to run them, and the confinement refuses to run any
  program but Bun.
- **The server itself refuses**, before the install, a dependency that is not a registry package (a tarball
  address, a GitHub repository, a git address, `file:` or `link:`) and a lockfile that names another server. One that a
  package asks for is refused in the same way, by its name, once the install meets it: the install reaches nothing but the
  mirror. After
  it, the server refuses a native addon, found in the installed tree by its `.node` files and `binding.gyp`. The
  installer does none of this by itself.
- **The registry's address is an env var**, so a self-hoster can point it at a mirror or turn packages off.
- The fetched packages are kept with the Version.

### 9. What is kept, and who reads source

- **Source and lockfile are kept for every Version** until the app is deleted (ADR 0414).
- **Built output and fetched packages** are kept for the live Version, for any Version a Durable execution is still
  on, and for the 5 newest, a Guard and a starting value (ADR 0413). For the rest they are dropped, and making one
  live again builds it again.
- All of it counts against the workspace's stored bytes (ADR 0079).
- **Who reads source:** the owner, the people who hold the app's edit level, anyone who holds `manage_apps`, and
  the agent building for the owner or for an edit-level person. People who only use the app do not.

### 10. The promise across server upgrades

- **The words** are "the Authoring package" and "the protocol number".
- **A server bundle carries its own copy of the Authoring package** and speaks a numbered protocol to the server.
  The server keeps older numbers working. This number is the Authoring package's own, apart from the number of the
  protocol connected computers speak.
- **Source never pins the Authoring package.** A build uses the server's copy and the Version records which.
- **Inside a major the Authoring package only grows**, held by the same check as the App kit (ADR 0410). A retired
  name is marked deprecated with what replaces it, and the build reports each use. The server keeps the major before
  buildable for 12 months, so a fix does not force a move.
- **A protocol number keeps working at least 12 months after its successor.** Before it is dropped its apps are
  flagged and built again from the same source as a ready Version, which is offered to the owner and never goes live
  by itself, a Draft's included. Their owners are told again at 3 months and at 1 month.
- **After that** an app still on it is Paused with the reason "needs an update" (ADR 0401).
- **A page never carries the App kit**, so the kit does not break a built page within a major. A page records the
  major it was built for and the platform serves that one (ADR 0410).
- The 12 months and the two reminders are starting values.

### 11. The App package

- **What it is.** A `.zip` of one Version's source tree as it is, plus one file with the format number, the app's
  name and mark, an origin id and version number, and its Declaration.
- **What it does not hold:** built output, fetched packages, data, App files, accounts or secrets, Reach, people or
  workspace ids. It carries no Sign-in client. The lockfile's hashes bring back the same packages. App skills travel
  as source with no special handling.
- **It is not ADR 0301's package.** That one is a team: agents, skills, wiki pages, a board, tasks and routines
  described by a `manifest.json`. The server checks it and creates what a person keeps of it, and a script inside it
  stays data. An App package is one app's code. The server builds it, and what the file says about itself is shown
  and never trusted.
- **Who exports:** the owner and anyone who holds `manage_apps`. Export is a dialog from the Versions tab and from
  a Version's page. It asks which Version (the live one preselected from the tab, that Version from its page), says
  what the App package holds and what stays here, and says that an App package is not signed.
- **Who imports:** a member who holds `build_apps`, or an agent with `apps:build` on a person's ask.
- **How it arrives:** as a Draft owned by that person, with empty Reach and no Need bound.
- **The import is the ordinary build** with every ordinary check, at the importing server's date, so the age of an
  App package does not matter. The App package's own Declaration is shown and never trusted. Before approving
  anything the person sees what the built Version declares and its npm packages, and can read its source, App
  skills included. The approval says whether the workspace already has a Sign-in client for each service the app
  signs in at (ADR 0408).
- **Importing is a dialog in three steps:** the file, the build with what it declares, and where it goes.
  - The second step shows the build's stages and then every piece the built Version declares, grouped, with the
    ones that reach anywhere marked. It says the list inside the App package is not the one shown.
  - The third step says what arrives: a Draft only the importer uses, with nothing approved and nothing bound.
- **A newer App package of an app already here.** When its origin id matches an app the importer owns, they are
  offered "a new version of that app", which goes through the tiers and keeps the app's data, or "a separate copy".
  Anyone else gets a separate copy.
- **A server that cannot build it** refuses in the dialog and keeps nothing. A server with npm packages turned off
  refuses an App package that needs them.
- **App packages are not signed** and no publisher is verified. Whoever imports one reads it and approves
  everything again.
- A workspace's own export carries each app as its App package, made from the live Version's source. While a
  workspace is on hold, export stays open and importing waits (ADR 0414).

### 12. Name and handle

- **The name, mark and description are in the definition.** They travel in an App package and change by Version.
- **The handle** prefixes tool names (`<handle>_<tool>`) and sits in the address. It belongs to the workspace's copy
  of the app: unique in the workspace, proposed from the name, changeable only while the app is a Draft, and chosen
  again by the importer on a clash.

### 13. Reading a Version

- **A Version is one page read from the top:**
  1. what changed against the live one, in words, with the one thing that needs approval first and the changed
     files under it
  2. what it needs: each Need with what it is bound to, and "Choose" on one that is not
  3. what agents are told: its line, its tools and its App skills
  4. its npm packages
  5. its source by folder
- A file opens as a page of its own with a way back, read "Against version N" or "As it is". Lines wrap.
- A folder of hundreds of files shows its first files and a count, and a file is found by name. "Changed only"
  narrows the source.
- **On the phone** a Version is its parts as rows that push, and a file is found by name. Importing and exporting
  an App package are left out there.

### 14. The limits on source and builds

Each is a Guard and a starting value. ADR 0413 holds them with every other limit and says what happens at one. A
limit met while building fails the build and names the limit.

| Limit | Starting value | What was measured |
| --- | --- | --- |
| A Version's files, source bytes, bytes in one file | 4,096, 16 MiB, 2,000,000 | nothing: Executor's own caps |
| Of those, TypeScript | 4 MiB, about 50,000 dense lines | 16 MiB of it needs 2.4 GB to check and never passed, 4 MiB 704 to 1,040 MB |
| npm packages per app, unpacked, and as the registry packs them | 100, 512 MiB, 128 MiB | the largest app tried brought 89, unpacking to 199 MB |
| The server bundle, as written in ASCII | 12 MiB | one of 12 MiB lived through 25 minutes of heavy load, five times over (ADR 0402) |
| The page's script, besides the App kit | 2 MiB | the pages built were 1 to 12 kB |
| One source map | 32 MiB | a bundle at its limit had one of 9 MiB |
| One file a stage writes | 64 MiB | nothing |
| A build's time, and its memory | 120 s, 1.5 GiB or what the container has free | the heaviest app took 3.4 s and 822 MB, 4 MiB of TypeScript 1,040 MB (ADR 0402) |
| Builds at once | 1 per workspace, 2 per instance, each once 900 MB can be freed for it, given up after 5 minutes | two of the largest app at once took 1.6 GB |
| Builds | 60 an hour per app, 300 per workspace | nothing |
| An App package's file, the file it adds, and its source as shown before it is kept | 24 MiB, 2 MiB, 4,000,000 characters | nothing: a source at its limits with room for the archive's own entries |
| App packages one person has built at once, each server | 3 | nothing: the server holds the file and the source of each while it is built |
| Versions that keep built output besides the live one | the 5 newest | nothing |

### 15. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401). The build runs in the App sandbox,
which is absent there, so no Version is built and no App package is imported.

## Consequences

- An agent gets the compiler's answer in seconds. A build is fast enough to run on every submit, so a wrong name or
  a wrong field is refused before anything is kept.
- What a Version has and needs is known before it runs and does not change afterwards, so its tier is worked out
  when it is built. The cost is that an app cannot grow tools from its data: every tool is in the source.
- A Version is never changed, so going back brings back exactly the code that ran. It reverses nothing that code
  did, and the old code then runs against the newer shape of the data. Agents are taught to change that shape in two
  Versions (ADR 0404).
- The server gains its first build at run time and its first download from the npm registry. A self-hoster who
  turns npm packages off cannot import an App package that needs them.
- An npm package an app brings can do whatever the app can, no more. Nobody reviews it: the approval lists it, and
  the App sandbox and the app's Reach are what hold it.
- The image grows by the compiler and two sets of type declarations.
- The server carries each older protocol number for at least 12 months after its successor.
- The repository gains two MIT packages, which `CLAUDE.md` and `CONTRIBUTING.md` name as each is added.
- Source for every Version stays until the app is deleted, and counts against the workspace's stored bytes.
- "Package" now names two things in the product, which `GLOSSARY.md` holds apart: a team's package (ADR 0301) and
  an App package, always written with both words.

What was measured: the build ran in the product's image (Bun 1.4.4, TypeScript 7.0.2, x86_64, 4 CPUs), each stage as a
confined process, with stubs in place of the Authoring package and the App kit. From a lockfile it took 0.24 s for an
app with one small package, 2.2 s with an unofficial WhatsApp library and 3.4 s with `googleapis` (89 packages, a 27 MB
bundle). A first install adds 0.2 to 3 s, most of it the registry. The same build ran on arm64, whose image carries the
compiler too. The type check peaks highest, at 92 MB, 348 MB and 818 MB for those three, and on one thread it took the
same time or less than on four and far less CPU. Not checking the packages' own types does not make them free: 3.0
million lines of declarations were still read for `googleapis`. The lockfile is 324 bytes for one package and 18 kB for
89, and with the server's address taken out an install from it gave the same files. The run that reads the Declaration
answered with the app's name, its tools with their kind and input, its accounts with their hosts, its Listeners and its
schedules. A tarball with one bit changed was refused by the installer. From inside the install, the mirror's port was
reached and nothing else. Reading a Version and importing an App package were each drawn on the kit in three variants,
at 1280 and 390 wide, with a Version of four hundred files and an App package that declares twenty pieces. With the
types written from the Declaration a sketched app of 700 expressions had none left untyped, 38 mistakes of 38 were
caught, and the compiler's long form named both the mistake and what was expected in 37. Writing them takes a few
milliseconds. 200 tools with a page at its limit are checked in 2.9 s, with a peak of 456 MB when the code and the page
go apart. Two builds of the largest app at once took 2.8 s where one took 2.2. Not yet measured: a page that bundles npm
packages of its own; 4 MiB of TypeScript together with a large library; the installer's cache kept between builds or
shared between apps. The 12 months of a protocol number, the 5 Versions that keep built output and the build's rates are
chosen values that nothing has tried.

## Alternatives turned down

- **Running Executor's apps as they are, or its newer format.** Everything that runs them is workerd on
  Cloudflare's own services. Its newer format, an Effect program with HTTP routes of its own, hands code the real
  token where the present one hands a sealed handle. Only the authoring shape of the present format is followed.
- **A Git repository per app**, as Executor keeps. The server keeps no repository, and skills already keep files
  per version in the blob store. The list of Versions is the history.
- **The type check as a step apart from the build.** It was to move out only if it cost too much. It costs 1.8 s
  for the heaviest apps tried.
- **A build with no network at all.** Resolving a dependency tree needs the registry's metadata. The install stage
  gets one port to the server's mirror, and the other stages get none.
- **Leaving the refusals to the installer.** A tarball address, a git address and a lockfile naming another server
  failed in the measurement only because nothing but the mirror could be reached, and native addons installed
  without complaint.
- **A larger server bundle.** One of 48 MiB idles at more than a process may hold, and one of 16 MiB came within 26 MB
  of the limit (ADR 0402). Raising the limit later breaks no app, and lowering it would.
- **`defineApp` with two arguments, or a builder.** See §2.
- **esbuild as the bundler.** Its native binary bundled a small app in 112 to 135 ms. Bun's own bundler did it in 67 ms,
  in process, with nothing to install.
- **The Authoring package under AGPL-3.0.** An app's source and its App package would then import code under it.
- **Trusting the Declaration inside an App package.** Anyone can write that file. The import builds the source and
  shows what the build found.
- **Reading a Version as a tree beside the opened file.** At 390 wide the opened file lands under the whole tree.

## Not in the first version

- Tools an app discovers at call time (Executor's `dynamicRouter`, an async factory).
- Tests written in an app's source that every build runs. The build loads the bundle once, and the real paths are
  tried in a Test run (ADR 0412).
- Running an app's code anywhere but the App sandbox, a local build included.
- Moving an app's data between workspaces. An App package holds none.
- Signed App packages and verified publishers (ADR 0401).
- A team's package (ADR 0301) that brings an App package with it.
- Publishing the two MIT packages to the npm registry. An agent reads their types through its building tools.
- Importing and exporting an App package on the phone.

## Not decided here

- The name on `ctx` for the caller's language. It is this ADR's to give and was not chosen:
  `ctx.caller.language` is recommended (§2), and it isn't built.
- Whether a page may bring npm packages of its own. It was not measured.
