# 0414. Standing, deletion and the operator for apps: a hold pauses, a deletion is final, the operator reads facts

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (the states of a Workspace app), ADR 0056 (a workspace's standing, the agent hold, the account
  block, the operator API and its reveal door), ADR 0088 (deleting a workspace), ADR 0079 (billing holds and Workspace
  limits), ADR 0055 (the workspace's export), ADR 0274 (product analytics), ADR 0321 (backups), ADR 0060 (native mode)
- Code: the App sandbox's kernel case is in `GET /health` (`appSandbox`, `apps/server/src/operator/orgs.ts`), and beside
  it why the database keeps no apps (`appDatabase`). The tables download and the files' zip are open on a hold and before a purge (§2, §4:
  `packages/engine/src/workspace-apps/download.ts`), a deleted file is restored on a hold and not before a purge (ADR 0415), and a purge deletes each app as §6 does. Of §12,
  each piece of Reach asked, approved, declined and taken back is an entry (`auditReach` in
  `packages/engine/src/workspace-apps/reach.ts`), and so are a Version made live, by whom or by itself, and the owner's
  switch (`publish.ts`). On a hold a piece may be declined and none approved (§2, `decideReachRequest`). Of §1 to §5,
  what pauses an app is one rule,
  `packages/engine/src/workspace-apps/standing.ts` (`APP_PAUSE_REASONS`), over the workspace's own predicate in
  `packages/engine/src/standing.ts` (`appsPauseSql`): the hold, the days before a purge, the platform's reasons and a
  person's pause stand side by side, and each ends with its own cause. Whenever a workspace's standing moves, its apps'
  pages, lists and work hear of it in the same transaction (`enqueueOrgAppsChanged`), so what a hold stopped goes on by
  itself. What §2 and §4 leave open is one table, `apps/server/test/workspace-app-standing.test.ts`, which tries each
  route under a hold, a suspension and a deletion and fails for a route that isn't in it; the agents' building tools have
  theirs in `packages/engine/test/workspace-app-tools.test.ts`. Under a hold an app is paused and archived, a tool may be
  offered with more asking and never with less, and an app is neither resumed nor restored. §3: every server runs and
  builds apps' code through `packages/engine/src/workspace-apps/standing-sandbox.ts`, which starts none of a suspended
  workspace, cuts what runs on that server within a second whichever server was asked, and has the App sandbox end the
  workspace's processes (`AppSandbox.suspend`), telling it again until it was reached. Of §5, a held agent's calls and its
  building are refused by the apps' own tools (`agent-tools.ts` and `tools.ts` there), and a blocked account, or one being
  deleted, is in no audience, also as the app's code reads it (`places/people.ts`). A person's retry or cancel of Durable executions is one entry for
  each decision, with how many it was for (`decideExecutions`), and so is one on the Halted calls of a webhook
  (`decideCalls`). A person's Start, Stop and Restart of a Listener's key are entries (`changeListener`), and its copies
  get their signal and grace on a pause, an archive and a hold, and none on a suspension (§1 to §5, ADR 0407). A webhook paused, by the platform, and resumed, its address and its secret made anew are entries too, and
  an Archived app's webhooks, a suspended workspace's and those of one being deleted answer 404 and keep nothing,
  and so do a held app's
  (`listening` in `packages/engine/src/workspace-apps/webhooks/receive.ts`). An app's states are entries of the audit log (§12), its making by the agent for the person who asked, a
  person's act by its name and a pause of the platform's with its reason. An app is an actor of the
  log (`app` in `packages/engine/src/audit.ts`) for what it notified (how many people, never the words) and for each
  post it made, edited or deleted (in which channel and how many files, never the words), with the person whose call it was
  in when it did, and nobody for a schedule's or a webhook's. A file, a wiki page or a task it made, changed or deleted is
  one too, by its kind and its id alone (`workspace_app.made`, `.made_changed`, `.made_deleted`). Every entry about an app or by one carries its id in
  `audit_log.app_id`, worked out in `recordAudit` from the actor or the target. Whatever is about an app under another target
  gives `appId`, or it is missing from the app's list. That list is `listAppAudit` in
  `packages/engine/src/workspace-apps/audit-list.ts` (`GET …/workspace-apps/{app}/audit`), at the foot of the manage page's
  Activity tab, on the web and the phone. It leaves out every action that starts with `workspace_app.own_`: whatever a person
  comes to lend names its entries so. It names no private channel its reader doesn't know of, and no file they can't
  read. A pause for the day's computing is one entry of the workspace's, not each app's, and an entry from before the
  column is in no app's list. §13 is `packages/engine/src/workspace-apps/product-events.ts`: each event is queued with the change it tells of, and
  `app_used` as a page is given, or once the card that stands before it is answered (ADR 0409 §8), with nobody waiting for it. Each entry and event of what isn't
  written yet comes with it: an App package in and out, who took control of a Visit (ADR 0411), and
  `app_created` from a package. A deleted app's entries stay, for `app_id` is no foreign key, and so does what product
  analytics is still to hear of it. Its posts stay with the name it had
  last (§6: table `workspace_app_posts`), and so do their files. A Sign-in
  client saved, replaced and removed is an entry with its host and its client ID, the operator reads how many a workspace has
  (`counts.signInClients`), and a workspace's reset keeps the ones that are the workspace's (ADR 0408). A person's
  own account lent, lent otherwise and taken back is an entry with the app, the account, the level and the hosts, also
  when it ended because its person left or the app closed to them. A Lent view's entries are the same, with the level
  alone (`packages/engine/src/workspace-apps/views/lend.ts`). Neither is used while its person's account is blocked or
  being deleted (§5). What an app read in a person's name (§8) is table `workspace_app_view_reads`, read by `views/read.ts`
  there for that person alone. An app's open notifications are cleared as it is Archived and go with its row (§6), while what it
  used stays counted (table `workspace_app_usage_days`, ADR 0413 §3). Its sockets live as long as its code does (§1, §3):
  a hold leaves a Listener's its signal and grace, and a suspension closes every one at once. What §9 has the operator
  read of them is counted (`numbers` and `orgs` of `packages/engine/src/workspace-apps/sockets/index.ts`, with no host). §9 is
  `packages/engine/src/operator-apps.ts` behind `apps/server/src/operator/apps.ts`, its events
  `packages/engine/src/workspace-apps/operator-feed.ts`. §10 is `packages/engine/src/workspace-apps/app-hold.ts`
  (`setAppHold`): the hold is one more reason of the rule in `standing.ts` (`app_hold`, before every other), so whatever asks
  whether an app acts stops, `isAppHeld` and `assertAppCanWork` there are what every read and every addition asks, and every
  server cuts what runs and has the App sandbox end the app's processes (`standing-sandbox.ts`, `AppSandbox.endApp`).
  `packages/engine/test/workspace-app-held.test.ts` tries every way in and fails for a new one that isn't on its list, as
  `apps/server/test/workspace-app-standing.test.ts` does for a route. Under it people take away and don't add: they may
  pause, archive and narrow the app and take its data out, and what it notified is hidden until it lifts, then back
  with no push. The page of its Versions and their source stay to whoever looks after it, who has the app to put right,
  and close to who may only have it changed. An archive ends no hold, and a held app can still be deleted, without its
  log-out (§6). Once shown it stays shown, and a silent one may be shown later. §11 is
  `packages/engine/src/operator-reveal-apps.ts` (ADR 0056, addendum of 2026-12-21). The deletion of one app (§6) is
  `packages/engine/src/workspace-apps/deletion/`: `deleteWorkspaceApp` marks it in one transaction, from which nobody
  finds it and its handle is free, has the App sandbox end its processes (`AppSandbox.endApp`) and gives its log-out its
  60 s (`log-out.ts`), and the job `workspace_app.delete` takes the rest away step by step (`erase.ts`): its tables
  (`tables.ts`), every row that is its own, found by their keys in the catalog (`rows.ts`), and what names it with no key
  (`loose.ts`). The bytes of its files are the minute's sweep's. Whatever is left with no job is taken up again each hour
  (`enqueueLeftAppDeletions`), a schema with no app too. A tables download that is being written reads the app as it stood,
  so it asks beside that every second, and ends as the app goes. A zip whose request went first is taken by what its job knows. What goes and what stays is a list in
  `packages/engine/test/workspace-app-deletion.test.ts`, which reads every table and fails for a new one that isn't on it. A purge
  and a reset (§7) go through `removeOrgApps`, with none of an app's code run. Of its log-out, the handlers wait for the
  Versions that may declare one to go live (ADR 0408), and for a sign-in that a person's own account holds the handler gets
  that person's id as its key. None of the rest is written yet: the export of an App package. Where the decision already names a place: the purge in `packages/engine/src/workspace-deletion.ts`, the read-only rule in
  `apps/server/src/routes/app/context.ts` (`readOnlyWhileDeleting`), the operator's reads and events in
  `packages/engine/src/operator*.ts` with their routes in `apps/server/src/operator/` and the committed contract
  `apps/server/test/operator-openapi.json`, the reveal door's closed table (`REVEAL_FIELDS` in
  `packages/engine/src/operator-reveal.ts`), the audit log's words in
  `packages/client/src/lib/audit.ts`, and `productEvent` in `packages/engine/src/product-events.ts`.

## Context

A workspace already has a standing the operator sets: active, on hold or suspended. An owner can delete it, and it
is then read-only for 7 days before it is purged. One agent can be held and one account blocked. The operator API
reads facts about all of it and never what anyone wrote, except through the reveal door. The audit log records
people's changes and the agents' tool calls that matter.

Every one of these rules was written for people and agents. A Workspace app is neither. Its code runs with nobody
watching, keeps rows of its own in a schema the workspace's cascade does not reach, holds sign-ins at outside
services, and carries Durable executions that can stand for weeks of someone's process. Each existing rule needs an
answer for it:

- What a hold, a suspension and the 7 days before a purge do to a page a person has open, to a tool an agent calls,
  to a Listener and to a Durable execution in flight.
- What deleting one app removes, in what order, and what of it stays.
- Which facts about apps the operator reads, whether the operator can stop one app, and what the reveal door opens.
- Which acts on an app are audit entries, and which events product analytics gets.

## Decision

### 1. A workspace on hold has every app Paused

- A workspace on hold (ADR 0056 §8, a billing hold of ADR 0079 included) has every one of its apps Paused, the
  state of ADR 0401 §7.
- A Paused app still answers a tool declared a read when a person on a page is behind the call. A read is already
  held to `select` in a read-only transaction (ADR 0404). Under a pause it also makes no outside call. A read that
  needs one is refused with `paused` (ADR 0408), so a Paused app answers reads from its own data and files only.
  Watches go on for those reads.
- Everything else is refused with the reason, an agent's call included. The page is told the app's standing
  (`standing {state, reason}`) and shows a notice. A call that changes something answers `paused` with the reason,
  which is the listed word of the pause, from the list that ends this section.
- Work in flight when the hold lands is treated as when one app is paused, with one difference, the Assignment at
  the end of this list:
  - Steps and handlers that are running finish within their own time limit, and no new Step starts (ADR 0405).
  - Durable executions that sleep or wait stay as they are, and events that arrive for them are kept.
  - Every Listener gets its signal and its grace, 10 s as a starting value (ADR 0407, ADR 0413).
  - A socket lives as long as its code does: an ordinary call's until the call ends, a Listener's through its
    signal and its grace (ADR 0408).
  - Schedules become one firing afterwards, and App webhooks keep their calls (ADR 0406).
  - A Visit finishes the command in flight and is refused the next. A kept Visit lets go of its browser and keeps
    its profile (ADR 0411).
  - When one app is Paused, its Assignments in flight go on (ADR 0409). A workspace's hold also stops the
    workspace's agents (ADR 0056 §8), so here an Assignment can be cut off. An Assignment cut off because the hold
    stopped its agent is given again when the hold lifts.
- An app a person had paused before the hold stays Paused after it.

**The reasons an app is Paused.** This ADR holds the list. Who pauses and who resumes is ADR 0401 §7's.

- A person paused it: its owner, or someone who holds `manage_apps`.
- The platform paused it, for one of six reasons:
  - the workspace's apps reached the day's computing limit, until the day turns or the operator raises the limit
  - its code kept being ended
  - it needs an update, because it was built for a protocol number the server no longer keeps
  - it is a Draft whose owner left, is blocked or is deleting their account
  - its database failed the server's safety check (ADR 0404). It resumes by itself when the check passes
  - its live Version's files are missing from the storage and can't be built again from its source. The server looks
    every hour, and it resumes by itself once they are back (`packages/engine/src/workspace-apps/files.ts`)
- Its workspace is on hold.

Each reason is a word from a list in the code, never text. The notice on the app's page says it in the person's
language (ADR 0416). The Bridge's `standing` carries it to the page (ADR 0410), a refused call's `paused` carries
it, and the operator reads it (§9).

### 2. During a hold people take away, and do not add

- **Open:** taking a piece of Reach back, narrowing an audience, pausing, archiving, deleting, the tables download,
  the download of the app's files as a zip and the restore of one it deleted (ADR 0415), and the export of an App package.
- **Waiting until the hold lifts:** building, a Version going live, importing an App package, approving Reach,
  connecting an App account, and resuming an app.

### 3. A suspended workspace: all app code is killed, and nothing is cancelled

- All app code is killed at once. Listeners get no signal, and every socket closes at once.
- Nothing of an app is read or managed. An App webhook answers 404 and keeps nothing (ADR 0406).
- Nothing is cancelled. Durable executions freeze where they were, and a Step killed midway counts as not run.
- This differs from agents' runs, which a suspension cancels and which stay cancelled (ADR 0056 §8). An execution
  can stand for weeks of someone's process, so it is kept.
- A browser a Visit holds is closed at once and its profile kept.
- When the suspension lifts, apps come back as from a pause.

### 4. The 7 days before a workspace's purge

- The workspace's read-only rule applies (ADR 0088 §3). People's reads on an app's page stay as under a pause, and
  nothing else of an app runs.
- Only the tables download, the files' zip and the export of an App package are open.
- An App webhook answers 404 and keeps nothing (ADR 0406).
- Restoring the workspace brings its apps back as from a pause.

### 5. A held agent and a blocked account

- **A held agent** (ADR 0056 §9). Its calls to an app's tools are refused. An
  Assignment to it that is in flight stops and answers `unavailable`, and a new one gets the same answer. It is the
  one word for an agent taken back, held, switched off or deleted (ADR 0409). A held agent cannot build.
- **A blocked account** (ADR 0056 §9). The person is out of every audience. What they lent, a Lent view or an
  account, is not used while they are blocked, and nothing is removed. Apps they own keep running if they have an
  audience, and a Draft that only its owner uses is Paused. Lifting the block brings all of it back.
- **An account in the 7 days before its own deletion** (ADR 0088 §10) is treated as a blocked one, and restoring it
  brings all of it back.
- **A deleted account** follows the rules for an owner who leaves (ADR 0401 §9).

### 6. Deleting one app: at once and for good

The owner or anyone who holds `manage_apps` deletes an app (ADR 0401 §7). There is no wait and no restore: Archived
is the state that can be undone.

- **Gone:**
  - the App database, its Test databases and its Step receipts, which hold a write's returned rows
  - every Version: its source, its built output and the npm packages it fetched
  - its App accounts with their secrets
  - the calls its App webhooks kept, and their records
  - its Durable executions and their logs
  - its schedules and its Listeners' keys
  - its browser profiles on the computer
  - its App files, deletes kept for their 7 days included (ADR 0415)
  - its Reach and the grants of its tools to agents
  - its open notifications
  - what each person lent it, and the list of what it read in their name (§8)
  - a Sign-in client that is the app's own, or that it registered by itself (ADR 0408)
- **Stays:**
  - its posts, marked as from a deleted app with the name it had. A post keeps its files, because a post's files
    are copied at posting into ordinary files of the channel (ADR 0415).
  - the files, wiki pages and tasks it created in the workspace
  - its audit entries, with the name it had
  - its usage totals
  - what a computer that was off has yet to delete of its browser profiles, until it says that it did (ADR 0411 §7). It
    outlasts a reset of the workspace too
- **Its code is killed at once**, Listeners and sockets included.
- **"For good"** means gone from the live database at once, and from backups when they age out. That is 14 days by
  default for the daily dumps, and 7 for continuous backups (ADR 0321).
- **Step by step.** Each step is a transaction of its own, and a failed step is tried again: the app is marked deleted
  first, then the tables of each Test database and the live tables, in batches, the roles, the app's records, and the
  Step receipts in batches. The room the receipts took is used again and is not given back to the disk. The order and
  the batches are ADR 0404's.
- **Nothing is called at an outside service** for a Sign-in client that goes with the app.

**The app's own log-out.** Some sign-ins are held by the app's own code, such as a paired device (ADR 0408).
Deleting an app first runs each account's `onChange` handler with "removed", so the code can log out before its
rows go.

- It is the only app code a deletion runs.
- The handlers get 60 s in all for the whole app. It is a starting value, chosen and not yet measured (ADR 0413).
- Whatever did not finish is dropped anyway. The dialog says that those sign-ins may stay listed at the outside
  service.
- For an Archived app the handlers run on its last live Version.
- If the App sandbox is down, the workspace is on hold or the app is under an App hold, the deletion goes ahead
  without the log-out and says so.

### 7. The workspace's purge, its reset, and its export

- **The purge** (ADR 0088 §6) drops each app as §6 does, its schema and its role before the workspace's rows go.
- **A reset** (ADR 0201) deletes every app the same way, for good, and runs no app code either. The workspace stays,
  and so do its connectors and the Sign-in clients that are the workspace's.
- **A sweep** removes any App database's schema left without an app.
- **A purge runs no app code**, so no log-out. Destroying the secrets ends any use of them, and what an outside
  service still lists is left to expire there.
- A Sign-in client that is the workspace's goes with the workspace, and nothing is called at the service.
- **The export** (ADR 0055 §6) gains each app as its App package: the live Version's source (ADR 0403). Imported,
  each arrives as a Draft with empty Reach, like any App package.
- **Data does not travel** in the export. The tables download is how a person takes an app's data out.

### 8. What an app read in a person's name

A person's own page lists what each app read through their Lent view (ADR 0409).

- The list is one count per app, person, place and day.
- It is kept 90 days, a starting value that is chosen and not yet measured (ADR 0413).
- Only that person sees it.
- It stays when they leave the app's audience, until it ages out.
- It is deleted when they leave the workspace, and when the app is deleted.

### 9. What the operator reads: facts

The operator API keeps its rule (ADR 0056): a number, an id, a time, a yes or no, or a word from a list in the
server's own code.

- **Per app, under the workspace:**
  - its id, its state, its pause reason as a listed word, its owner's id, its live Version's number and the size of
    its audience
  - bytes for its database, its files and its source
  - a count of each kind of Reach
  - Durable executions by state, with failures by listed error class
  - App webhook calls by outcome
  - Listener keys by state, with endings by listed reason
  - Visits as counts, minutes and failures by listed error
  - App sandbox starts, CPU time, memory and kills by listed reason
  - refusals by listed reason
- **Per workspace and for the instance,** on apps' outbound sockets: sockets open, closings by listed reason, and
  bytes the relay holds (ADR 0408).
- **Per workspace:** a count of its Sign-in clients, and the two new Workspace limits with their meters: the number
  of apps, and the App sandbox's CPU seconds its apps may use in a day (ADR 0413).
- **For the instance:** which case of the kernel floor the App sandbox runs under (ADR 0402 §4). The App sandbox
  reports it to the server's log as well.
- **Events** in the operator's feed: an app created, its Reach changed, a Version live, the app paused, the app
  deleted, a limit reached.
- **Never:** a name, a description, a host, a table's name, a tool's or a Step's name, a Listener's key or a log
  line.
- The per-app readings are also what the app's owner sees, as counts (ADR 0413).
- An app that fails the App database's own check of its confinement is Paused, and the operator reads it in the event
  of an app paused, with that reason (ADR 0404).
- **The report on the database's health** names an app's table or index by the app's id, never by its own name.
- A process that vanishes without the supervisor ending it is the platform's fault, and the operator is told
  (ADR 0402).

### 10. The App hold

The operator can stop one app, as it can hold one agent (ADR 0056 §9). The stop is shown or silent, the two notices
a workspace's standing has (ADR 0056 §8).

- Nothing of the app runs or shows, people's reads included. The page shows only the notice, because the page
  itself may be the harm.
- Its code is killed at once, and its sockets close at once.
- Nobody in the workspace can lift it.
- People read it as "Paused by agentes.chat". When it is shown, the owner and whoever holds `manage_apps` are told,
  and the notice says that the owner was. A silent one says nothing more.
- The tables download, the files' zip and the export of an App package stay open to the owner and to whoever holds
  `manage_apps`.
- A silent one leaves no entry in the workspace's audit log, as a silent standing leaves none.
- The operator cannot delete an app or change its Reach. Those remain the workspace's.

### 11. The reveal door

The door keeps its rules (ADR 0056, addendum of 2026-11-16): one field of one record a call, each read on record
before any text is read and told to the workspace, and a safety review told afterwards. Its bounds hold as they are
today: at most 2,000 characters a read, and 100 reads of one workspace in 24 hours.

- **Fields added** to its closed table:
  - an app's name and its description
  - a tool's name and its description, and an App skill's text
  - an approved host
  - a line of a Durable execution's log, and a Step's error
  - the record of a call an App webhook kept
  - a Version's source, one file by a range of lines
- **Purposes:**
  - `fault`, for a Durable execution that failed or is Halted, in its last 14 days. That is the window the door
    already gives a run.
  - `trust_safety`
  - `member_request`, when the member's request names the app. A problem reported from an app's page names it
- **Never:** a row of an App database, a field of an App account, the body of a kept call, or what a Visit saw.
- What an app tells agents (its description, its tools' descriptions, its App skills) is not Reach and changes with
  a Version (ADR 0409). A review reads it only through this door.

### 12. The audit log

The log gains a fourth actor type, `app`, beside `person`, `agent` and `system`. An entry names the person behind
the app where there is one.

- **Entries:**
  - an app created, and an App package imported or exported
  - a Version going live, with counts of what changed in what it tells agents, as
    `connector.tool_definitions_changed` counts today
  - each piece of Reach requested, approved, declined or taken back
  - a change of audience, and a holder of `manage_apps` adding themselves to one
  - an App account connected, replaced or disconnected, never a value
  - a Sign-in client saved, replaced or removed, with its host and client id, never the secret
  - a tool set to never ask
  - the app paused and resumed, by whom, or by the platform with its reason
  - a schedule or an App webhook paused, and an App webhook's secret rotated
  - the app archived, restored and deleted
  - a download of the app's tables or of its files, and a deleted file restored
  - a Durable execution retried or cancelled by a person, and a Halted call discarded
  - an App hold that is shown
  - the "Apps" switch on a computer's page (ADR 0411), and an app's browser profiles that a person deletes there
  - a person's Stop, Start and Restart of a Listener's key (ADR 0407)
  - each Visit, with the app, who is behind it, the sites, how long it took and how it ended, and each time a
    person takes control of an app's browser (ADR 0411)
- **Not entries:** a build that did not go live, which the Version list holds, and each page call, firing, App
  webhook call, Durable execution and Step. Those are the Activity tab's.
- **What a person grants.** Lending a Lent view or an account, changing its level, taking it back and agreeing to
  a new address are entries with the person as actor. Each records the app, the kind and the level, never what was
  read.
- **Who reads them.** An app's manage page shows that app's own entries to its owner and to whoever holds
  `manage_apps`, without `view_audit`. People with the edit level do not see them. What each person lent is left
  out of that list: those entries are for the holders of `view_audit` and for the person themselves.
- **No expiry**, as for the rest of the log. Entries outlive the app, with the name it had.

### 13. Product analytics

The events are the workspaces' own (ADR 0274), sent from the server. They carry ids, counts and choices only, never
a name, a host or a description.

- `app_created`, from an agent or from an App package
- `app_live`, for the first Version or a later one
- `app_reach_approved`, with the kind
- `app_shared`, when the app stops being a Draft
- `app_used`, once per person, app and day, with the surface
- `app_archived` and `app_deleted`
- `first_app_created`, `first_app_shared` and `first_app_used`, once per workspace

Page views already come from the apps' tracker, by route template.

### 14. Native mode

In the first version there are no Workspace apps in native mode, nor on the desktop app's own server (ADR 0401
§10). So none of this applies there. A hold, a suspension and a purge meet no app, the operator's lists of apps are
empty, the reveal door has no app to open, and the audit log and product analytics get no entry or event for one.

## Consequences

- A hold stops apps from acting and leaves people reading. A team whose workspace is on hold, for billing or for a
  review, still sees what its apps hold and can take its data out.
- A suspension and an App hold cut work midway. A Step killed then counts as not run and starts again from its
  beginning, so one that is not safe to repeat can act twice at the outside service.
- Durable executions outlive a suspension where agents' runs do not. An execution's view says that nothing was
  cancelled and which Step was cut (ADR 0405).
- Deleting an app cannot be undone. The dialog says its data is deleted now and for good (ADR 0416). The data
  still stays in backups until they age out. The dialog says so without a number of days, since the server does not
  always know its operator's.
- A deletion that could not log out leaves sign-ins listed at the outside service, and the dialog says so.
- A workspace's purge now does work the cascade cannot: each app's schema and role are dropped by steps that are
  their own transactions. A purge that stops midway leaves an app marked deleted and partly dropped until the step
  is tried again.
- The operator learns how much each app uses and how it fails, and never what it is called or what it talks to.
  Telling two apps apart takes their ids. Reading a name takes the reveal door, which the workspace sees.
- An App hold closes an app's page to everyone, its owner included, and still lets the owner take the data out.
- The audit log gains entries from a new actor. The operator's read of a workspace's log lists them as it lists
  any: the action, the actor and the target's id, never the details.
- Product analytics counts apps by id. It cannot tell what an app is for.

What was measured: an App database's permanent deletion, its functions, its schema dropped as the app's role and then
the role, took 1.7 ms on PostgreSQL 18. A schema of 5 GB and 500 tables dropped in 0.6 s, with the disk back at that
commit. A million Step receipts took 2.0 to 3.4 s to delete, and their room was reused and not returned. Deleting an app
and its Test databases in one transaction ran out of lock room at about 14,000 locks, and another app's statement failed
with it, which is why the deletion goes step by step. The page's states under a pause, a hold, an App hold, a workspace
being deleted and a suspension were drawn on the App kit's real parts (ADR 0410). Every number this ADR names is a
starting value. Not yet measured: the 60 s of the log-out, and whether a real service's log-out fits in it; the 90 days
of the list of reads; a hold or a suspension landing on real work in flight; and what the operator's per-app reads cost
on a server with many apps.

## Alternatives turned down

- **Cancelling Durable executions at a suspension, as agents' runs are.** An execution can stand for weeks of
  someone's process. Frozen, it goes on when the suspension lifts.
- **An App hold that still answers people's reads, as Paused does.** The page itself may be the harm, so under an
  App hold it shows only the notice.
- **A wait before an app's deletion, or a restore after it.** Archived is the state that can be undone.
- **The operator deleting an app or changing its Reach.** Those remain the workspace's.
- **Running app code in a workspace's purge, to log out.** Destroying the secrets ends any use of them. What an
  outside service still lists expires there.
- **An app's data in the workspace's export.** Data does not travel. The tables download is how a person takes it
  out.
- **Deleting an app in one transaction.** It ran out of lock room at about 14,000 locks, and another app's
  statement failed with it.
- **An audit entry for each page call, firing, App webhook call, Durable execution and Step.** Those are the
  Activity tab's, and a build that did not go live is in the Version list.
- **An audit entry of its own for what an app tells agents.** It changes only with a Version, so the go-live entry
  carries the counts, as a Connector's changed tool definitions are counted today.

## Not in the first version

- Moving an app's data between workspaces or servers, in the export or in an App package.
- A field for apps in the reveal door's investigation reads (ADR 0056, addendum of 2026-11-21).

## Not decided here

- The paths and the field names of the operator's reads, the type names of its events and the route of the App
  hold: written since with the contract, `apps/server/test/operator-openapi.json`.
- The words in the code for the reasons an app is Paused (§1): written since, `APP_PAUSE_REASONS`.
- How the operator is told that a process vanished: written since as a count in `GET /health` (`appSandbox.vanished`)
  and an error in the server's log (`apps/server/src/app-sandbox.ts`).
- When the sweep of §7 runs, and whether it takes a role and Test databases with the schema. Only that it removes
  a schema left without an app is decided.
- What the operator's database health read (`GET /db-health`) shows of a statement on an app's table: written since,
  the app's id and the counts, with neither the text nor a fingerprint of it (§9).
