# 0406. Schedules, App webhooks and messages start an app's code unattended; what arrives while it is stopped is kept

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps, Reach, Paused), ADR 0005 (the outbox), ADR 0053 (how routines fire), ADR 0106
  (the routines' webhook), ADR 0251 (how an Integration app is given a message), ADR 0190 (confidential threads), ADR
  0060 (native mode)
- Code: App webhooks are written (§3 to §5, their part of §1 and §7 to §10): `packages/engine/src/workspace-apps/webhooks/`.
  `receive.ts` is the door, with its checks in the order they are made, `signature.ts` and `secret.ts` how a call is
  checked, `answer.ts` what may go out of a `respond`, `address.ts` the address, `run.ts` one try of a kept call,
  `line.ts` the app's two lines in the outbox (job `workspace_app.webhook_call`), `judge.ts` the five in a row,
  `halted.ts` and `decide.ts` what waits for a person, `read.ts` its page, `approved.ts` what a person approved of one
  (the kind `webhook` of `reach.ts`) and `state.ts` the order the locks are taken in. The public route is
  `apps/server/src/routes/app-hooks.ts`, the private one `apps/server/src/routes/app/workspace-app-webhooks.ts`, the
  tables `packages/db/src/schema/workspace-app-webhooks.ts`. The screens are
  `apps/web/src/components/workspace-app/webhooks/` and, on the phone, `AppWebhook.tsx` in
  `apps/mobile/src/features/workspace-apps/`. Schedules are written too (§2, and their part of the same sections):
  `packages/engine/src/workspace-apps/schedules/`. `timing.ts` says when its slots are, over the cron reader it shares
  with the routines (`packages/adapters/src/cron.ts`), `due.ts` takes the slots whose time came, `line.ts` gives them
  their places in the outbox (job `workspace_app.firing`), `run.ts` is one try of a firing, `judge.ts` the five in a
  row, `decide.ts` what a person decides, `halted.ts` what the owner is told, `read.ts` its page and `state.ts` what a
  Version that goes live changes, with the order the locks are taken in. What a try of a firing and of a kept call
  have in common is `handlers.ts` beside them. The route is
  `apps/server/src/routes/app/workspace-app-schedules.ts`, the tables
  `packages/db/src/schema/workspace-app-schedules.ts`, the words `packages/client/src/lib/workspace-app-schedules.ts`,
  the screens `apps/web/src/components/workspace-app/schedules/` and, on the phone, `AppSchedule.tsx`. Messages
  are written (§6, and their part of §7), those of a Lent view among them (ADR 0409 §7):
  `packages/engine/src/workspace-apps/messages/`. The triggers of the migration `workspace_apps` note each message, edit and deletion as it is written (table `workspace_app_heard`). Through which
  places an app hears one is the function `workspace_app_ways` of the database (in the migration `workspace_apps`), which the triggers and `state.ts` ask: a new
  way to hear a message is another `SELECT` there, and what it has a part in besides is listed at `waysSql` in `state.ts`.
  `line.ts` gives them their places in the outbox (job
  `workspace_app.message`), `run.ts` is one try, `judge.ts` the five in a row, `halted.ts` and `decide.ts` what the owner is
  told and decides, `forget.ts` the 7 days, and `taken-back.ts` tells the code of a place it lost
  (`on.takenBack`, ADR 0409 §13; table `workspace_app_taken_back`). The Building guide's topic is
  `packages/app/skills/messages.md`. A firing out of its slot, a made-up call and a made-up message
  (§10) are `packages/engine/src/workspace-apps/tests/runs.ts`. The operator's counts by outcome are in `packages/engine/src/operator-apps.ts` (ADR 0414 §9). A paused webhook, one with Halted calls and a paused schedule are among what needs a person on the app's
  Activity tab, which lists the schedules and the webhooks too (ADR 0405 §11).
  What a call failed with is left out for whoever manages the app and is not in its audience, there and on the
  webhook's page (`readsAll`). Where the decision
  already names a place: the keys `schedules` and `on` of an app's definition in the Authoring package (ADR 0403), the
  outbox (`packages/engine/src/outbox.ts`) and the workers' ticks (`apps/server/src/workers.ts`). The numbers are named
  constants of ADR 0413.

## Context

An app has to work when nobody is calling it. An inbox for a WhatsApp number on Meta's Cloud API receives everything
by webhook, and Meta offers no way to fetch a past message. Meta's documentation asks three things of the address. It
echoes `hub.challenge` on a `GET`. It answers every `POST` with 200 fast, a median of 250 ms, before the work is
done. And it takes bodies of up to 3 MB that carry up to 1,000 updates, signed in `X-Hub-Signature-256` with an
HMAC-SHA256 of the raw body under the Meta app's secret. Any other answer is retried for up to 7 days, so repeats and
calls out of order are normal. A regulatory process starts on a schedule and fans out to hundreds of pieces of work.
A second brain is called for each new message in the channels it reads.

What the server has today starts agents, not an app's code:

- A routine (ADR 0053) fires on a schedule and starts an agent's run. ADR 0317, proposed, lets a scheduled firing end
  as a script inside the server, and it is still one agent's routine that reports as that agent.
- The routines' webhook (ADR 0106) answers 202, takes a `GET` only as an event and never as a challenge, limits a body
  at 256 KB, knows a repeat only by headers Meta does not send, and gives the calls to a model as outside text.
- An Integration app (ADR 0251) is an outside program that the server calls with agents' messages.
- An outbox job that used up its attempts is marked failed and nothing more happens to it (ADR 0005).

An app's code holds a Stand-in in place of a secret (ADR 0408), so it cannot check an inbound signature with one. The
question this ADR answers is what starts an app's code with nobody behind it, how each start is made safe to repeat,
and what is kept while the code cannot run.

## Decision

### 1. Three starts, one kind of handler

- An app's code starts unattended in three ways: a **schedule** fires, an outside service calls an **App webhook**,
  or a **message** arrives in a place the app reads.
- Each is a handler declared in the app's definition, under `schedules`, `webhooks` and `on`, and fixed when a
  Version is built (ADR 0403):

  ```ts
  schedules: {
    nightly: schedule({ cron: "0 3 * * *", timezone: "America/Sao_Paulo" },     // or { every: "15 minutes" }
      async (ctx, firing) => { /* firing = { slot, missed } */ }),
  },
  webhooks: {
    meta: webhook({
      methods: ["GET", "POST"],
      signature: hmac({ header: "X-Hub-Signature-256", prefix: "sha256=", secret: "meta.appSecret" }),
      deliveryId: { header: "X-Delivery" }, maxBody: "1 MiB",
      respond: { GET: async (ctx, call) => ({ status: 200, body: call.query["hub.challenge"] }) },
      handle: async (ctx, call) => { /* call = { method, path, query, headers, body, receivedAt, deliveryId } */ },
    }),
  },
  on: {
    message: async (ctx, message) => {},
  },
  ```

- **A handler runs as the app and asks nobody.** It acts within the app's approved Reach (ADR 0401). Every outbound
  call it makes goes only to approved hosts (ADR 0408).
- **It runs on the live Version**, as a short call into the App sandbox, started on demand (ADR 0402). Its time
  limit is 60 s. Work that outlasts it belongs in a Durable execution, which the handler starts with a start key so
  that a repeat starts nothing twice (ADR 0405). One call can start many. A webhook's handler is also how an outside
  answer reaches a waiting Durable execution: it sends it a named event.
- **A handler may run more than once.** One that throws or runs out of time is tried again: 5 attempts in all,
  waiting 10 s, 1 minute, 5 minutes and 15 minutes between them. What follows the last attempt depends on the kind
  (§2, §5, §6).
- A schedule's handler, a webhook's `handle` and `on.message` return nothing.
- Where a rate would refuse a call with `rate_limited`, a schedule's, a webhook's or an event's start waits in its
  queue instead (ADR 0413).
- The platform calls two more handlers unattended, under the same time limit: `on.takenBack`, when a place or a Lent
  view is taken back (ADR 0409), and an App account's `onChange` (ADR 0408).
- Every number in this ADR is a starting value. ADR 0413 holds the tables and what happens at each limit.

### 2. Schedules

- **Timing is written only in source**: a five-field cron in a named timezone, UTC unless named, or an interval. The
  shortest interval is 1 minute. An app declares at most 50 schedules.
- **The handler is given the slot's time**, to use as a start key, and how many slots were missed.
- **A schedule fires only for the live Version.** A new schedule starts on when its Version goes live, and the
  go-live dialog lists it.
- **The owner or whoever holds `manage_apps` turns a schedule off and on** from the app's manage page, and resumes a
  schedule or an App webhook the platform paused. The setting is kept across Versions by the schedule's name.
- **Each schedule gets a small fixed offset**, so that every workspace's hourly schedule does not fire in the same
  second, as routines are spread over their minute (ADR 0053, addendum of 2026-11-09). The handler is still given the
  nominal slot.
- **Missed slots become one firing.** Slots missed while the server or the App sandbox was down, or while the app or
  the schedule was paused, become one firing when it is back. A schedule a person switched off skips the slots it
  missed and fires next at its next slot.
- **One firing of a schedule runs at a time.** A slot that comes due meanwhile is skipped and counted.
- **A firing that still fails after its attempts is recorded as failed.** The owner is told, grouped as for Halted
  executions (ADR 0405).
- **Five firings in a row that failed, or whose executions all Halted, pause the schedule**, and only the schedule.
  The app goes on (ADR 0401).
- A schedule is never a piece of a request for Reach (ADR 0401).

### 3. An App webhook's address

- Each declared webhook gets **one public address per workspace's copy of the app**. It carries an unguessable
  token, as a routine's address does (ADR 0106). Source holds no workspace ids, so the address is never in the source
  or in an App package.
- **It is live only after `manage_apps` approved it**, and answers 404 before.
- **It stays the same for that webhook's name for the life of the app.** A person who holds `manage_apps` can make a
  new one, and the old one then stops answering at once.
- **Whatever follows the token in the path, and the query, are handed to the handler.** So an app can give each of
  its clients a distinct address by a key of its own.
- **Code can read the address**, with `ctx.webhooks.<name>.url(path)`, to register it with a service itself. The
  platform manages no subscriptions at outside services.
- An app declares at most 20 webhooks.

### 4. A call to an App webhook

- **Two ways to answer.**
  - By default the platform checks the call, keeps it, answers 2xx at once and runs `handle` afterwards from the
    outbox.
  - A method listed under `respond` is answered by the app's code inside the request instead. The code has 5 s, its
    start included, and the caller gets 503 if the code is not reached in time. `respond` returns a status, up to 10
    headers and a body of up to 64 KB.
- **The platform verifies the signature before any code runs**, for the declared common schemes: an HMAC of the raw
  body in a named header (`hmac`), and Standard Webhooks (`standardWebhooks`).
  - The secret is a field of an App account, or one the platform generates for that webhook (`generated()`) and
    shows a person once.
  - A bad signature gets 401 and is counted. Bad signatures are limited to 30 a minute per caller's address.
  - For any other scheme the app's code checks the call itself, with an account field declared readable (ADR 0408).
  - A webhook can declare no signature (`none()`). The request for Reach says so plainly.
  - A signature is checked on every method but `GET` and `HEAD`, which carry no body to sign. Meta's challenge is such
    a `GET`, with a token the code compares. The request for Reach says that these run code for anyone who has the
    address.
- **What the code is given:** the method, the rest of the path, the query, the headers without cookies, the raw body
  bytes, the time received, and the delivery id if the webhook declares one.
- **The body.** A webhook declares its limit, up to 8 MiB, and has 1 MiB if it declares none. A kept call's body is
  dropped once the call is handled or discarded.
- **The record of a call** (outcome, status, bytes, time) is kept 30 days and never holds the body.
- **Repeats.** A webhook can declare which header carries the delivery id. A repeat within 24 hours is then answered
  2xx and not handled again. Without that, refusing repeats is the app's job, with start keys.
- **Rates.** Calls are accepted up to 1,200 a minute per address, 3,000 per app and 6,000 per workspace, then 429.
  There is no limit per caller's address on good calls.

### 5. A call whose handler keeps failing

- After its attempts a kept call is **Halted**, not dropped.
- The owner is told, grouped. The owner or whoever holds `manage_apps` retries it or discards it. A retry runs on the
  live Version, which may be newer than the one that failed.
- A Halted call nobody decides on is dropped after 30 days, and they are told.
- **Five calls in a row that failed, or whose executions all Halted, pause the webhook**, and only the webhook.

### 6. The message handler

- `on.message` is called for a new message in a channel the app reads, a person's or an agent's, and for replies
  under the app's own posts where it may post. Through a Lent view given "also when I'm away" it is also called for
  new messages in that person's channels. What an app may read is ADR 0409's.
- **It is called once for a message**, however many ways the message reaches the app. The same one can come through a
  channel the app reads and through several people's Lent views.
- **What it is given:** the message as an Integration app is given one (id, channel, thread, the author with type
  and name, text, what it replies to, time) and the list of every way it came: each Need, and each person whose Lent
  view it came through. Attachments are named, and code fetches
  them through its reading Reach.
- **Delivery goes through the outbox with the message's id as its key.** The handler may run more than once, and no
  order is promised.
- **It is never called** for the app's own posts, any app's posts, notices, confidential threads or empty messages.
- **It is also called when a message in a place the app reads is edited or deleted**, marked as such, so an app that
  kept a copy can correct or remove it.
- **Messages are the only thing it hears of.** Nothing is called when a file, a wiki page or a task changes. An app
  asks for what changed, usually from a schedule (ADR 0409).
- **A message whose handler keeps failing is skipped and counted**, and the owner is told. Five in a row pause
  delivery, with the place kept.
- An app is delivered at most 600 messages a minute. The rest wait.

### 7. While it cannot run

- **The app Paused, one schedule or one webhook paused, or the workspace on hold.** A workspace on hold is treated
  as every app Paused for its unattended starts.
  - Schedules do not fire, and become one firing afterwards.
  - App webhooks still accept and keep the calls of the default way, up to 10,000 calls or 256 MiB per app. On resume
    they are handled oldest first, at most 10 of one app at once. A call that arrives meanwhile does not wait behind
    them, so it can be handled before older ones, and a handler that needs an order reads the time in the call. Without
    this, live calls waited up to 3 minutes behind kept ones. Past the limit the answer is 503 with `Retry-After`.
    `respond` methods answer 503.
  - The platform keeps no copy of a message. For each place it keeps the id of the last message delivered, and on
    resume it delivers what came after, up to 7 days back. The edits and deletions of older messages made while the
    app was stopped are delivered too, within the same 7 days. Past that the handler is told there is a gap, and can
    read the history itself.
- **The App sandbox down.** Schedules fire once when it is back. App webhooks accept and keep as above, and
  `respond` methods answer 503. Messages, edits and deletions are delivered when it is back, as after a pause.
- **The app Archived or deleted, or the workspace suspended or being deleted.** An App webhook answers 404 and
  nothing is kept. Nothing fires and nothing is delivered. What else those states mean for an app is ADR 0414's.
- **An App hold.** The same: 404, and new calls are not kept.
- **Calls already kept** come back Halted when an Archived app is restored, as its executions do (ADR 0405). After a
  suspension or an App hold they are handled when it lifts.

### 8. Across Versions

- A kept call is handled by the Version that is live when its handler runs.
- When the live Version no longer declares a webhook, its address answers 404 and its calls still waiting become
  Halted. Going back to a Version that declares it brings back the same address.
- A schedule's on-or-off setting and a webhook's address follow the name, not the Version.

### 9. The Declaration and Reach

- The Declaration (ADR 0403) records each schedule (name, timing), each webhook (name, methods, which are
  `respond`, the signature scheme and where its secret comes from, the delivery-id header, the body limit) and which
  Needs the message handler listens on.
- **These need `manage_apps`:** a new webhook, an added method, and a signature removed or changed to none.
- **Schedules never do.** A change of timing is the owner's click, like any other change inside approved Reach (ADR
  0401).

### 10. What people see and do

- An app's Activity tab opens with the counts of executions by state, then lists what needs a person, across kinds
  (ADR 0405): Halted executions, a webhook with Halted calls, a Halted Listener key, a schedule the platform paused. A
  section "Schedules and webhooks" follows the executions and Listeners. Each row opens a page of its own.
- **A webhook's page** shows its address, hidden until the person asks for it, with a way to copy it and to make a
  new one behind a confirmation. It says how the call is checked. It lists Halted calls grouped by what went wrong,
  with retry and discard on each group and on the lot. And it holds the record of calls: when, the outcome (handled,
  Halted, refused), the answer, the size, the time it took and one line of why. Never a body.
- **A schedule's page** shows how often it fires, the next firing, and the firings with their outcome and time, each
  with a link to the execution it started. One the platform paused says so, says what happens to the missed slots,
  and can be resumed.
- **The go-live dialog** lists the schedules that start and the webhook addresses that go live.
- **The phone** has a twin for all of it except making a new webhook address.
- The Activity tab keeps the live app's firings and calls apart from those of Test runs. A Test run is also how a
  builder fires a schedule out of its slot, or sends a made-up call or message to a handler, never through the public
  address (ADR 0412).
- A schedule or a webhook paused, a webhook's secret replaced and a Halted call discarded are audit entries. A
  firing and a call are not: they are the Activity tab's. The operator reads webhook calls as counts by outcome (ADR
  0414).

### 11. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401, ADR 0060). So there no schedule fires, no
App webhook address answers, and no message is delivered to a handler.

## Consequences

- An inbox on Meta's Cloud API fits. The challenge is a `respond` method, the signature is checked by the platform
  with a secret the code never reads, the `POST` is answered at once, and the updates are handled afterwards.
- An author writes every handler to be repeatable. A call can be handled twice, messages can arrive out of order,
  and Meta sends no delivery id header, so its repeats are refused by the app's own start keys.
- An App webhook is one more public address on the server. Good calls are bounded per address, per app and per
  workspace and not per caller, because a service such as Meta sends everything from a few addresses. Only bad
  signatures are counted per caller.
- A stopped app costs the server kept calls, bodies included, up to the limit. For messages it costs one
  small row each, with no word of them, for 7 days: the message itself is read as it is told.
- A call is never lost without a person being told: it is handled, Halted and then decided on, or dropped after its
  30 days with a notice. The cost is a pile that waits on a person when a handler is broken.
- A webhook the platform paused still accepts calls up to the limit. Past it the outside service gets 503 with
  `Retry-After`, and whether it sends again is its own to decide.
- A slow schedule skips its own slots. They are counted and shown, never queued.
- A person approves that an address exists, once. What the handler does behind it is not reviewed, as for all code
  inside approved Reach (ADR 0401).

What was measured: nothing here was run against an outside service. Meta's requirements come from its documentation,
read, and no call from Meta has reached an address. An app's process that is not running starts in 29 to 45 ms (ADR
0402), which the 5 s of a `respond` method have to cover. The webhook's page was drawn with 1,000 Halted calls, and
grouped by what went wrong they are three rows. 10,000 kept calls were caught up in under 2 minutes with a handler of 50
ms and in 17 with one of a second, and 256 MiB of them took 91 to 266 MB of table (ADR 0413). Of 50,000 schedules in one
database, a look that finds none due took 3 ms, and one that wrote down the firings of 5,000 due at once 1.5 s. Not yet measured, and
chosen: the 60 s of a handler, the 5 attempts and their waits, the 5 s of `respond`, the body limits, the rates, the 30
days, the 600 messages a minute and the 7 days of catch-up. What hearing adds to posting a message is below, under "Decided
as messages were built". Meta's documentation also left open a deadline in seconds
for an answer, the exact bytes it signs, and whether an address set for one number is signed with the same secret.

## Alternatives turned down

- **The routines' webhook for apps.** It cannot be registered at Meta as it is: it never answers the challenge, it
  answers 202 where Meta wants 200, its 256 KB is below Meta's 3 MB, and it knows a repeat only by headers Meta does
  not send. It also turns each call into text for a model's run, where an inbox needs each one stored by code
  whether or not any agent runs.
- **A routine as an app's schedule.** A routine fires an agent's run. An app's schedule runs the app's code, which
  never calls a model (ADR 0401). Routines stay as they are.
- **The app's code checking every signature.** Code holds a Stand-in, which the server swaps only on the way out, so
  it cannot check an inbound call with one. A secret declared readable is in the app's hands. So the platform checks
  the common schemes, and a readable field is left for the rest.
- **Doing the work before answering.** Meta retries whatever is not answered fast, and one call can carry 1,000
  updates and files to fetch. The default is to keep, answer and handle afterwards.
- **Dropping a call after its attempts**, as an outbox job that failed is left. A service that only calls has no way
  to be asked again, so the call waits for a person as Halted.
- **Keeping copies of messages for a stopped app.** The messages are still in the workspace, so only the place is
  kept and they are read again from it.
- **A handler for files, wiki pages and tasks.** Each would need a kept place and a catch-up of its own. A read that
  answers what changed since a moment does the same job from a schedule (ADR 0409).
- **A limit per caller's address on good calls.** A service such as Meta sends everything from a few addresses.
- **An address in the source, or one per Version.** Source holds no workspace ids (ADR 0403), and the service that
  calls was given the address once.
- **Pausing the whole app when a schedule or a webhook keeps failing.** ADR 0401 turned it down: one failing
  schedule would stop an inbox people are using.

## Not in the first version

- A schedule per person, and timing a person sets on screen. Timing is written only in source.
- The platform registering an address at an outside service, or keeping a subscription there.
- A signature scheme checked by the platform beyond an HMAC of the raw body in a header and Standard Webhooks.
- A handler called when a file, a wiki page or a task changes.
- A button to fire a live schedule by hand. An app that wants one offers a tool on its page.

## Decided as App webhooks were built

- **The address** is `/api/app-hooks/{token}/<rest>` under the server's public address (`PUBLIC_URL`). The token is an
  id and an HMAC of it under the server's secret. Nothing of it is kept, one that was made up is refused before the
  database is asked, and a new server secret changes every address, as it does a routine's.
- **The order of the checks**: the token, what the workspace, the app and the webhook stand at, the method, the size it
  says it has, the rates, the body as it comes in and is cut off at the webhook's limit, and then the signature. Up to
  there nothing is written but a line in the record. Every refusal of the first two is the same bare 404.
- **Its rates are its own.** They do not count in `WEBHOOK_LIMIT_PER_WORKSPACE`. A call with a bad signature gives its
  place in the rates back, so a stranger who has the address cannot use them up.
- **A kept body** is in a table of its own that no list and no sweep reads, with what the app keeps counted in one row
  by the same statement that lets a call in. The room is taken before 2xx is said and in the same transaction as the call.
- **A kept call is work of the background lane**, each a job, in two lines of ten for each app: what was kept while it was
  stopped, and what arrives as it runs. An app has at most twenty of its calls in the outbox at once, so a flood waits in
  its own table and holds up nobody else's jobs.
- **A call answered by `respond` is not kept**, and one that failed is not tried again: the service heard 500 or 503. It
  does not count toward the five in a row, or whoever has an unsigned address could pause the webhook. What the code wrote
  before it failed stays written.
- **What `respond` answers can never act as a page of ours**, though it comes from the server's own address. The status is
  200 to 299 or 400 to 599, so never a redirect. Of its headers only a list of plain ones goes out, never a cookie or a
  policy. The type is one of a list that no browser runs (anything else is `text/plain`), and the server adds
  `nosniff`, a policy with `sandbox` and nothing allowed, no framing, and no storing or indexing.
- **A repeat that arrives while the first is still being taken** hears 503 and comes again, so that nobody is told 2xx
  for a call that isn't kept yet.
- **A delivery id counts only among calls checked alike.** A `GET` has no signature, so an id that one carries never makes
  a signed call a repeat.
- **What was approved of a webhook stays approved**, as a host does: its methods, and calls nobody checks once a person
  allowed those. So going back to an earlier Version asks for nothing. Taking the webhook back clears all of it.
- **On a request a webhook has a heading of its own**, "Webhooks", between "Outside addresses" and "Keeps running" (ADR
  0401 §4), for it is neither an address the app calls nor code that runs all the time.
- **The record keeps the newest 100,000 calls of an app** within its 30 days, or one busy address could fill the
  server's database. Refused calls are one row for each minute, method and reason.
- **Two more Guards (ADR 0413) bound what one process of the server holds of bodies on their way in, and how long one
  may take to come. A slow or a large sender hears 503.
- **A webhook's rows open a page of their own** from the app's Reach tab, and the notice of a Halted call or of a paused
  webhook leads there. Taking one back and asking for it again are done on that page.

## Decided as schedules were built

- **A slot is a moment the timing names; a firing is one row that stands for it.** A slot is taken in one transaction, which
  writes the firing down and moves the schedule to its next slot. So of two servers one takes it, and a server that ends
  between taking and running leaves a firing that another one runs. The database holds one firing of a slot and one going
  firing of a schedule, whatever the code does.
- **The next slot is kept in the database**, with the moment it is to be looked at, under an index of its own. A look costs
  what is due and not what there is. The schedules of an app that does nothing are put aside until it acts, so they
  aren't looked at each second either.
- **The offset is up to a minute**, chosen once for each schedule and never again. It delays the look and changes nothing
  that the handler is told.
- **An interval counts from midnight UTC of 1 January 1970**, not from when the app went live: every app's "15 minutes" is at
  0, 15, 30 and 45 past. It is a whole number of minutes, up to 365 days, so that it can be said to people as it is.
- **Where the clocks change**, a cron's hour that doesn't exist comes as soon as they went on, and one that comes twice
  fires once, as a routine's does. A cron is therefore quiet in the second pass of that hour. An interval isn't.
- **One firing for what was missed is the last of those slots**, and `missed` counts the ones before it. A slot that is
  over a minute late while a firing is still open wasn't missed because that one was slow: nothing could run. It is owed
  one firing, and isn't counted as skipped.
- **A firing that waits for its next try** stays while its schedule is paused, and goes on once it is resumed. It is given
  up, and says why, where nothing would run it any more: the schedule was switched off, the live Version has none of
  the name, or the app was archived and restored.
- **When it fires next is said only where it will**: of a schedule that is stopped, or whose app is, no next time is shown.
- **Switching off forgets the failures**, and a pause with them: a person who does so has looked at it. Resuming starts the
  count of five over.
- **A Version that gives a schedule another timing** has it go on from the next slot of the new one. A slot of the old one
  that nothing fired for is owed to nobody. A schedule that a Version drops keeps its row, so the switch a person set and
  what it did are there again if a later Version has the name.
- **A firing that only started executions** is judged once they all came to rest: failed if every one of them Halted.
  Until then it stays in the record, however old. Executions that an archive and a restore cut say nothing of the code: such a
  firing, or a webhook's call, is shown Halted and counts for neither.
- **The owner is told of failed firings in the notice of what is Halted**, grouped by schedule. It waits for nobody, for there
  is nothing to decide, and it goes with the next firing that goes well. A paused schedule does wait for them.
- **A firing is work of the background lane**, ten of one app at a time, beside the ten of its executions.
- **The record keeps the newest 1,000 firings of a schedule** within 30 days.
- **The Reach tab lists the schedules as facts** (ADR 0401 §5), with nothing to approve or take back. The switch is on the
  schedule's own page, which the Activity tab, the Reach tab and the notices open.
- **People read how often in words**: "Monday to Friday, at 9:00 (Brasília time)". A cron that a sentence would tell wrong,
  such as one with a day of the month and a day of the week, is shown as it is written.

## Decided as messages were built

- **What is answered under a post is noted by the transaction that writes it**, by triggers of the database, whichever part
  of the server writes the message. So nothing is missed between a message and its delivery, and no part of the server
  has to remember the apps. A message in a channel that no app was given costs the one look that says so.
- **A message is one row until it was told**, whatever happens to it meanwhile. One that was edited before it was told is
  told once, as it is by then. One that changes while the code takes it is told once more, marked `edited`.
- **One message is one call because a row is a message, never a way it came.** The ways are looked up as it is told, so one
  that was taken back meanwhile isn't among them, and with none left the message is let go of.
- **A message that was deleted before it was told is told as deleted** to an app that reads the channel, which may have read
  it there meanwhile. One that only hears the answers to its posts never saw it, and is told nothing.
- **An edit or a deletion of an older message is told where the app could have read it**: of a place given with its history
  any, of one given from now on none from before.
- **A deletion is told without the words.** The code gets the message's id and that it is gone.
- **A message is work of the background lane**, ten of one app at a time, beside its executions, its firings and its calls.
- **It has the tries of every handler**: five, after 10 seconds, 1 minute, 5 minutes and 15 minutes. Then it is skipped and
  counted, and nobody can have it told again, for there is nothing left of it but the message itself. The owner is told in
  the notice of what is Halted, which goes with the next message that goes well.
- **Five skipped in a row pause the app's messages**, and nothing else of the app. "Resume" is on the Activity tab, under
  "Needs a person", and what came meanwhile is told from there on.
- **What waits, waits 7 days**, whether the app is Paused, its messages are, or the workspace is suspended. Past them it is
  let go of, and the next message of that channel says `gap: true`.
- **An Archived app that is restored catches up as after a pause**, the same 7 days back. So does one whose channel turned
  private, once a person lets it in again. While a channel is private the app is told nothing of it.
- **What waits for an app that is stopped is never looked at.** The look of each second goes from one app and channel to the
  next by an index, and works out which of them may be told before it reads a message.
- **An app knows a channel by its Need, never by an id** (§6 lists one). `ways` names each Need, and every method takes the
  Need. An id would be of no use to the code and would name a place that nobody may have meant to show.
- **The place that is kept of a stopped app (§7) is one row for each message that waits**, with its id and never its words,
  for edits and deletions of older messages have to wait too. The words are read as it is told.
- **A take-back is told by itself.** `on.takenBack` is called once for each Need a person took back, or gave another channel
  or folder for. The app is owed that for as long as it takes: one that is Paused, held or Archived, or whose App sandbox is
  down, is told once it acts, also after more than 7 days.
- **What the code deletes then is all there is.** A message its code had already begun on may write down a copy a moment
  later, on another server too. So the app is told of the take-back once none is with its code any more, and is given no
  other message meanwhile, which can take a minute. No message comes by that Need until the code took it, also after five
  failed tries: a new channel's would be deleted with the old one's by the next. A page's call or an execution that had read
  the place before may still write after it. It can read there no more.
- **A channel that turns private, is archived or is deleted takes nothing back.** The app reads nothing there, and a person may
  still let it in again. Its copies are to go once a person takes the place back.
- **When `on.takenBack` fails** it is tried five times, as every handler. Then the owner is told that the app may still keep
  copies, and "Needs a person" on the Activity tab says why. It is told again when they press "Try again" there or when
  another Version goes live, and let go of after 30 days. Until then the app hears nothing by that Need, and nothing else of
  the app is paused for it.
- **A thread that turns confidential after its messages were told** (ADR 0190) is not told either: nothing of such a thread
  ever is. `changes` lists its messages among what is gone.
- **What it costs whoever posts**, on a real PostgreSQL of two processors, one message at a time, half of them under: 0.56 ms
  with no app in the channel, as before; 0.66 ms with one app that hears it, 0.76 ms with three and 1.12 ms with ten, where
  those channels took 0.51, 0.58 and 0.79 ms before anything was heard. With eight people posting at once in one channel, it
  took 5,200 messages a second with no app, 2,300 with three that hear it and 1,300 with ten.
- **What the line costs**: with 312,000 messages waiting, 300,000 of them for apps that are stopped, the look of each second
  takes 5 ms and filling one app's ten places 7 to 13 ms.
- **It hears from the moment the piece was approved.** An answer written before is never told, nor its edit or its deletion.
