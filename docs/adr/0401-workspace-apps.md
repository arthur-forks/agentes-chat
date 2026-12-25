# 0401. Workspace apps: agents build them, a person approves each widening of their Reach

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0085 (keys, roles and who manages an agent), ADR 0015 (the Tool Gateway and agents' scopes), ADR 0137
  (the settings proposal's card), ADR 0260 (the sidebar's list), ADR 0251 (the app mark), ADR 0079 (Workspace
  limits), ADR 0060 (native mode)
- Code: whether apps run on this server is told to the installation's owner (`GET /api/app/workspace-apps`, ADR 0402).
  Who may ask and who may build is written: the key `build_apps` in `packages/engine/src/permissions.ts`, the scope
  `apps:build` in `packages/engine/src/tools/scopes.ts` (in `NOT_IN_ALL`, and listed nowhere while apps are off), and
  the Draft itself, table `workspace_apps`, in `packages/engine/src/workspace-apps/apps.ts` (`createWorkspaceApp`: its
  owner, its handle, the 5 Drafts). A Draft is its owner's alone. How a new Version goes live (§6) is `submitAppVersion`
  (`versions.ts`), which makes a Draft's live and leaves a shared app's ready unless its owner's switch is on
  (`setGoesLiveAlone`), and `makeVersionLive` (`publish.ts`), the owner's click (ADR 0403 §6). One that asks for a kind
  of Reach that isn't written yet waits. Its page opens at `/apps/<handle>` (ADR
  0410). Which apps a person sees, and at which level, is one rule, `seesAppSql` in
  `packages/engine/src/workspace-apps/seen.ts`, that the page, its open calls and every list ask. Reach is written for the
  kinds that exist, the audience, people to notify beyond it (ADR 0409 §11), the tools offered to agents, the accounts, the workspace's and each person's own, the outside hosts and any public site (ADR 0408), the places of the workspace it reads (ADR 0409 §6), asking people to let it read in their name (ADR 0409 §7), and the agents it gives work (ADR 0409 §12) (§3 to §5): each kind is an entry of `KINDS` in
  `reach.ts`, and what a request does with them is `requests.ts` (tables `workspace_app_audience` and
  `workspace_app_requests`; `changeAppAccess`, `decideReachRequest`), behind
  `apps/server/src/routes/app/workspace-app-reach.ts`. An agent prepares one with `share_app` (ADR 0412). What a person
  ticks and reads is `packages/client/src/lib/workspace-app-reach.ts`, drawn on the web by
  `components/workspace-app/ReachRequest.tsx` and `ShareApp.tsx`, on the phone by `features/workspace-apps/AppRequest.tsx`
  and `AppAccess.tsx`, and it is reached from the conversation, the inbox, the app's page and its manage page. A mark on a
  piece, `anywhere`, starts it unticked, as any public site is. A Version that waits for outside hosts or accounts asks for them as
  it is built, but for one held back, which asks once somebody wants it live. The Version the request names goes live
  once they are approved (ADR 0403 §6). The section of §8 is written on the web: each person's places (table
  `workspace_app_places`, `listWorkspaceApps` and `arrangeWorkspaceApps` in `list.ts`), the section and the page with
  every app in `apps/web/src/components/workspace-app/SidebarApps.tsx` and `AppsPage.tsx`, search and "Go to…" by an
  app's name. On the phone it is one row of the home, `apps/mobile/src/features/chats/HomeApps.tsx`, over the list in
  `features/workspace-apps/AppsScreen.tsx` (`/apps`), with search by an app's name too. Its counts are
  what the app's notifications come to (ADR 0409 §11). The key `manage_apps` is written beside
  `build_apps`. The states of §7 are written but for deleting: whether an app acts and why not is one
  rule in SQL, `standing.ts` in `packages/engine/src/workspace-apps/`, which works every pause out from where its cause
  is kept, and everything that runs, starts, lists or shows an app asks it. What a person does to a state, what the
  platform pauses an app for, who is told, and an owner who leaves (§9: `passApps`, from `organizations.ts`) are
  `states.ts`. The list of every app (§5) is `managed.ts`, behind `GET …/managed-workspace-apps`, with
  `POST …/workspace-apps/{app}/state` (`apps/server/src/routes/app/workspace-app-states.ts`): Settings › Apps shows it, on the web
  `components/workspace-app/AppsMadeHere.tsx` and `AppState.tsx`, on the phone `features/workspace-apps/AppTools.tsx`
  and `AppState.tsx`, its words in `packages/client/src/lib/workspace-app-states.ts`. Each row opens the app's own manage
  page (§5), `/org/<id>/app-manage/<handle>`, with the tabs Reach, Tools, Versions, Activity and Data: on the web
  `components/workspace-app/manage/*`, on the phone a screen for each, `features/workspace-apps/{AppManage,AppReach,AppData}.tsx`,
  its rules `packages/client/src/lib/workspace-app-manage.ts` (`APP_TABS`). The Activity tab is ADR 0405 §11, with the app's own audit entries at its foot (ADR 0414 §12), and "Add me to its audience" on it is
  `joinAppAudience` in `packages/engine/src/workspace-apps/activity/reader.ts`, an audit entry. The Reach tab has a
  section for each kind that is written, each piece with its "Take back": the outside hosts, who can use the app, the
  people it may notify beyond them (web `manage/NotifiedBeyond.tsx`, phone in `AppReach.tsx`) and its tools. A piece taken back
  ends at once what runs on it, a page's call and an agent's (`while-allowed.ts`), as an outside call is cut, while an
  archive or a later Version ends no call that runs (ADR 0402 §7; `offerWhileRunning` in `offers.ts`). A host taken
  back that the live Version still declares is `hostsMissing` of `workspaceAppAccess` (`requests.ts`), and is asked for
  again with `hostsAgain` of `changeAppAccess`, and an account the same way with `accountsAgain`. So are the places an app
  reads, with `placesAgain`, whose section says how often it read each (ADR 0409 §6 and §14). A private one takes a yes of a
  member of the channel, as does opening the app to more people while it reads one. What
  keeps running has its place in the Reach tab and nothing in it yet. None of the rest is written: every
  other kind of Reach (so nobody can approve what the third tier of §6 waits for yet), the Version the platform builds by
  itself (§6), the builder's calls
  with no grant (§2), lent accounts that leave with their owner (§9), and deleting. The limit on how many apps a
  workspace has is `requireAppRoom` in `apps.ts`, asked by a new app and by one that is restored. ADRs 0402 to 0416
  name the rest.

## Context

People ask their agents for things an agent cannot make today. An agent cannot add a Connector, nothing gives it a
place for data it can query, and the sidebar's tools are a fixed list in code. So three things a team would ask for
stay out of reach: an inbox for a WhatsApp number, a regulatory process that fans out over clients and portals and
waits for weeks, and a second brain that reads what the team writes.

The word "app" already names five other things here: an Integration app, a Connected AI app, the Person's own apps, a
Connector (which some screens call an app) and a Plugin. None of them is code an agent wrote that the workspace then
keeps and uses.

Writing the code is the small part. Such an app runs with nobody watching, can hold accounts on outside services,
call outside hosts, and show what it read to everyone who uses it. The question this ADR answers is who answers for
what the code may touch: who asks for an app, who lets it grow, who sees it, and what stops it.

## Decision

### 1. What a Workspace app is

- A **Workspace app** is an app a workspace's agents build, that lives in that workspace and that its people use from
  the sidebar. Its code is TypeScript the agent wrote. It runs on the server's side in the App sandbox (ADR 0402), so
  it is up whether or not anyone's computer is connected. The one exception is a Visit, which needs a computer the
  workspace connected (ADR 0411).
- In the first version an app adds four things to a workspace: one sidebar entry with its pages (ADR 0410), tools for
  agents, messages posted to channels as the app, and notifications (ADR 0409). Behind them it has an App database
  (ADR 0404), Durable executions (ADR 0405), schedules and App webhooks (ADR 0406), Listeners (ADR 0407), App accounts
  (ADR 0408) and App files (ADR 0415).
- **One concept.** An app with only tools and an App account plays the part of a Connector an agent made. There is no
  second way for an agent to make a Connector. The connectors screen lists such apps under "Made in this workspace".
- **An actor of its own**, a fourth beside a person, an agent and the system. It acts within its approved Reach, is
  told who called it, and never borrows its caller's rights to do more than its Reach allows. A person on its page
  acts as themselves, checked against the audience. With nobody behind it (a schedule, an App webhook, a Durable
  execution) the code acts within its Reach and asks nobody: approving the Reach was the approval. An agent's call
  goes through the Tool Gateway like any tool (ADR 0409).
- It never calls a model provider. It gives an agent work as an Assignment (ADR 0409), so every model call still goes
  through the Model Gateway under that agent's budget.
- It belongs to one workspace, and every row of it carries `org_id`. Its source moves to another workspace or server
  as an App package, which holds no data, no secrets and no Reach (ADR 0403).
- Connectors, Plugins, Integration apps, dashboards and live blocks stay as they are.

### 2. Who builds one

- **People ask.** A new key, `build_apps`, held by every member by default as `create_agents` is. It lets a person
  ask an agent for an app, or import an App package. It sits in the roles screen's tools area, and a migration gives
  it to the `everyone` role of workspaces that already exist, as one did for `create_agents`.
- **Agents build.** A new scope, `apps:build`: off for new agents, granted by whoever manages the agent, and never
  covered by the "all tools" grant. The building tools are listed only to an agent that holds it (ADR 0412).
- **A person is behind every change.** Changing an app needs a person behind the request who owns it or holds its
  edit level (§5). A routine or an unattended run never alters an app's code.
- **The owner is always a person**, whoever asked for it. The agent is recorded only as its builder, which is the
  agent that last built it. Any agent with the scope can continue the app.
- The builder reads the source and calls the tools of any Version, live or not, with no grant, only in a run where
  the person behind it owns the app or holds its edit level.
- One person owns at most 5 Drafts at a time. It is a Guard and a starting value (ADR 0413).

### 3. Reach, and who approves it

There is no single "publish". What a person approves is the app's **Reach**: who can use it, the accounts it holds,
the outside hosts it calls, the agents that get its tools, where it posts and what of the workspace it reads.

- **Each widening is approved by itself**, by a person who holds a new key, `manage_apps`. It is administrators' by
  default and a key of its own, not `manage_connectors`, beside which it sits in the roles screen's tools area. An
  agent never approves Reach.
- **What widens Reach:**
  - anyone beyond the owner using the app, or being allowed to have it changed
  - an App account, or more that an account it already holds may do at its service
  - an outside host to call
  - an App webhook
  - its tools offered to agents, beyond the builder working for the owner, and each tool added later
  - a channel to post in, or people to notify beyond its audience
  - a part of the workspace to read or change (the Drive, search, messages)
  - asking the people who use it for a Lent view
  - giving agents work, which spends their budget
  - a Listener, which keeps running and holds a connection open
  - a browser on a connected computer
- **What does not, and is never asked:** schedules, Durable executions, the App database, a change of code inside
  approved Reach, and any narrowing. A schedule is not a piece of a request: the Reach tab lists an app's schedules
  as facts.
- **Reach is the app's, not a Version's.** Later Versions keep it. The owner or anyone who holds `manage_apps` takes
  any piece back at any time, with effect at once.
- **No standing approvals** in the first version: every widening is asked on its own.
- **What is a person's own to give.** A Lent view and a person's own account are lent by that person, for themselves,
  on a card before the app's page opens, and are theirs to take back in their own settings under "Workspace apps".
  `manage_apps` approves only that the app may ask (ADR 0408, ADR 0409).

### 4. How a widening is asked

- A card in the conversation where the app was built, after the settings proposal's pattern (ADR 0137). It lists, in
  plain words, only what is being added.
- **One card lists every piece.** Each piece is a row with a checkbox, what it is, and its choice beside it (which
  channel, which computer, how far back, whether a tool asks every time, and for an account "Connect now" or
  "Later"). Connecting an account is a separate act after the approval (ADR 0408). Past six pieces they are grouped
  under "Accounts", "Outside addresses", "Webhooks", "Keeps running", "In the workspace" and "For agents". One button
  approves what is ticked, with "Not now" beside it.
- **A piece that reaches anywhere starts unticked.** "Fetch any public site" and its like carry a mark and a warning,
  and neither "tick all" nor the main button takes them in: the person ticks each by itself.
- The requester decides on the card if they hold `manage_apps`. Otherwise the card sends the request to the holders'
  inbox, and names the owner or "someone who manages apps" as who to ask.
- A request names one Version and never expires. When a later Version asks for something else, the earlier card says
  so and leads to the new one.
- A holder may approve the Reach of an app they own. It is an audit entry like any other approval (ADR 0414).

### 5. The owner, the audience and who sees an app

- **The audience** is everyone, roles or named people, chosen in the existing access dialog (`AccessDialog`), at two
  levels: **use**, and **edit**, which may have the app changed.
- **Agents are not in the audience.** Which agents get an app's tools is granted per agent, after `manage_apps`
  approved that the tools may be offered (ADR 0409).
- **An outside collaborator** (ADR 0191) is in an audience like any member, and never owns an app: asking for one
  and importing an App package are refused to them, and an app that would pass to one passes to the workspace's
  longest-standing owner instead.
- **Inside the audience** a person finds the app by its name, in search and in "Go to…", and that opens its page.
- **Outside the audience** a person does not see the app in the sidebar or in search. A direct link says the app is
  not open to them and names the app and the owner to ask, and nothing else.
- **Whoever holds `manage_apps` sees every app that exists**, Drafts included, in one list: its mark, name, state,
  owner, live Version and a one-line count of what it reaches. They can pause or archive any of them. An app's pages
  and data still open only to its audience, and a holder adding themselves to an audience is an audit entry. There
  is one exception: a holder may download an app's tables (ADR 0404) and its files (ADR 0415), and each download is
  an audit entry.
- Managing one app is a page with the tabs Reach, Tools, Versions, Activity and Data, reached from "Manage" on the
  app's own page. It is for the app's owner and whoever holds `manage_apps`, and so is every act on it: retrying or
  cancelling what is Halted, starting a Listener, switching a schedule. What each tab holds is the subject of the
  ADR that owns it.
- **The edit level asks and tests.** A person who holds it asks for changes, reads the source and opens a Version as a
  test (ADR 0412). They do not open "Manage". They see the "Version N is ready" strip on the app's page, without "Make
  it live", and it leads them to that Version's page.

### 6. Versions go live in three tiers

A new Version's tier comes from comparing its Declaration with the app's approved Reach (ADR 0403).

- A Draft's new Version goes live at once.
- A new Version of an app other people use goes live when its owner says so in one click, or by itself if the owner
  switched that on.
- A Version that widens Reach waits for `manage_apps`, for the widening alone.
- A Version the platform builds by itself, for a new protocol number or a new major of the App kit, is offered to the
  owner and never goes live by itself, a Draft's included (ADR 0403, ADR 0410).
- **A Version can be held back** in any tier, a Draft's included, to be tried first on a Test database (ADR 0412).
  The agent makes a held-back Version live only where its tier is live at once. Anywhere else a person decides.

### 7. The states

- **Draft.** An app whose audience is its owner alone. It may already hold approved accounts. There is no "published"
  state: an app stops being a Draft when its Reach takes in anyone else.
- **Paused.** The app does nothing by itself and answers only people's reads: a tool declared a read, called from a
  page with a person behind it. A read that needs an outside call is refused too, so a Paused app answers from its
  own data and files. Everything else is refused with the reason, an agent's call included, and its page carries a
  notice with that reason (ADR 0414).
  - The owner or anyone who holds `manage_apps` pauses and resumes it, whoever paused it. Resuming an app the
    platform paused because its code kept being killed starts that count over. The pause of the
    day's computing limit is lifted by the day turning, or at once when the operator raises the limit.
  - The platform pauses it for six reasons, each a word from a list in the code. The workspace's apps reached the day's
    computing limit. The app's code kept being killed at a limit: five kills in a row leave its Listeners Halted
    together, and an app with no running Listener, or one killed five more times after that, is Paused (ADR 0407). The
    app was built for a protocol number the server no longer keeps. It is a Draft whose owner left, is blocked or is
    deleting their account. Its database failed the server's safety check, and then it resumes by itself when the
    check passes (ADR 0404). Or the storage lost files of its live Version that can't be built again, as after a restore
    without them, and then it resumes by itself once they are back. The numbers are starting values (ADR 0413).
  - The platform does not pause a whole app for failing. A schedule or an App webhook whose firings keep failing is
    paused by itself (ADR 0406).
  - A workspace on hold has every app Paused. An app a person paused before the hold stays Paused after it.
- **Archived.** The app is stopped and hidden with its data kept, until someone restores or deletes it. The same
  people who pause it archive and restore it. It keeps its handle, its audience, what agents were given of it and a
  person's pause, so a restored app is as it was, but for its executions (ADR 0405 §9). Its link says that it is
  Archived to whoever could open it. A change that was still being built as the app was archived isn't kept, and App
  migrations that had not begun don't run. Restoring a Draft needs room among its owner's Drafts.
- **Deleting** is a separate act of the owner or of someone who holds `manage_apps`, at once and for good (ADR 0414).
- **App hold.** The operator's stop on one app, which nobody in the workspace can lift. Nothing of the app runs or
  shows, and people read it as "Paused by agentes.chat" (ADR 0414).
- The number of apps a workspace may have is a Workspace limit: Drafts and Paused apps count, Archived ones do not.
  At the limit a new app is refused and existing ones are untouched (ADR 0413).

### 8. In the sidebar and on the phone

- **Apps are a section of the sidebar's list**, after the inbox row: rows under a "Workspace apps" heading that folds as
  Canais does. The section's menu leads to a page that lists every app the person can use.
- **One entry per app**, and none for an app with no page. The product draws no navigation between an app's pages:
  how they are reached is the app's own to draw, in its page (ADR 0410).
- **An entry shows** the app mark Integration apps already use (a color and the name's initial), the name, a red
  count for what waits on the person, a quiet count for what is only unread, a "Draft" tag, and a mark when Paused.
  No icon is chosen per app in the first version.
- **The arrangement is each person's own**, as the sidebar's tools are: each app is in sight, in "More apps" or
  hidden, in an order the person sets. The first six start in sight, a starting value.
- **By state.** A Draft shows only to its owner, tagged, with a strip over its page that offers to share it. A Paused
  app stays in the sidebar, dimmed. An Archived app leaves it.
- **With no apps**, someone who may build sees one row that offers to ask an agent. Anyone else sees no section.
- **On the phone** the home gets one row, which a person can hide and reorder like its other parts, and which pushes
  a screen listing the apps. An opened app is a pushed screen (ADR 0410).
- **In a personal workspace** (ADR 0159) the section sits after "Group conversations" and before "More".
- **On the shrunk sidebar** the apps in sight show as their marks with their counts, after the inbox, as channels
  show by their initials.

### 9. When a person or an agent leaves

- When the owner leaves, the app passes to an heir as their agents do (ADR 0085, `heirOf`). There is always one:
  whoever removes the person when they are an administrator, else the workspace's longest-standing other owner. The
  app keeps running if it has an audience and is Paused if only its owner used it, with a notice that names the new
  owner, who can resume it. Accounts the leaver lent in person are removed, so the parts that used them stop.
- An app with no owner at all (a deleted account) is treated as owned by whoever holds `manage_apps`.
- A blocked account is out of every audience, and what it lent is not used, until the block lifts. An account in the
  7 days before its own deletion is the same (ADR 0414).
- When the builder agent is deleted, nothing happens to the app.

### 10. Native mode

In the first version there are no Workspace apps in native mode (the server as Bun with the built-in database, ADR
0060), nor on the desktop app's own server. Apps are off wherever the App sandbox's address is not set, and the App
sandbox runs on Linux only (ADR 0402). Where they are off the building tools are listed to no agent, the operator's
lists are empty, and the screens that would hold apps say that apps are off. A self-hosted server on the default
compose file has them, with every Guard on and no Workspace limit.

## Consequences

- A member gets a working app without asking anyone. A Draft with nothing approved reaches nothing beyond its owner
  and its own App database, which is why its Versions go live at once.
- An administrator approves what an app may touch, never its code. A new Version inside approved Reach needs no
  administrator, so fixing an app is fast. The cost is that what the code does inside its Reach is not reviewed by
  the person who approved it. An app that reads a place may copy it into its App database and show it to its whole
  audience, so the request says that in words when it is approved (ADR 0409).
- Asking each widening on its own means more cards than one "publish" would. That is accepted for the first version.
- Whoever holds `manage_apps` sees that an app exists and what it reaches, not what it holds. Reading its pages
  takes joining its audience, and taking its data out takes a download. The audit log records both.
- The sidebar gains its first section whose entries are not known in code. The tools' places are saved per tool
  from a fixed list, so the same three places and an order have to be saved per person for each app.
- "App" now names six things, which `GLOSSARY.md` holds apart. On screen it is "Workspace apps" in the sidebar and
  wherever other kinds are near: Settings, the roles screen, the audit log, the Vault (ADR 0416).

What was measured: the sidebar was drawn in the real shell with made-up apps from none to forty and worst-case names
(90 characters, one letter, Arabic, Japanese, counts past 99), and a row keeps its count and tag beside a name cut
with the sidebar's own ellipsis. The request was drawn with one to twenty pieces: twenty are about 1,900 px tall at
1280 wide. Not yet measured: the 5 Drafts, the six entries in sight and the six pieces before grouping are chosen
values that no real workspace has tried.

## Alternatives turned down

- **One "publish" step and a published state.** An app's risk is not one thing. A wider audience, an account and an
  outside host are different questions with different answers, and one switch would approve them together and still
  need asking again whenever any of them grew.
- **`manage_connectors` as the approving key.** An app reaches more than a Connector does: audiences, channels,
  agents' budgets and parts of the workspace. With a key of its own a workspace chooses who answers for that.
- **Reach approved per Version.** Every fix inside what was already approved would wait for an administrator.
- **The agent as owner, or agents in the audience.** Someone must answer for an app and be asked about it. Agents get
  an app's tools through their own grants, where the person who manages each agent decides.
- **"All tools" covering `apps:build`.** Building puts code on the server's side, so it is granted by name, as
  running code and the computer scopes are.
- **Pausing a whole app after repeated failures.** One failing schedule would stop an inbox people are using. The
  failing schedule or App webhook is paused by itself, and the app only at a limit.
- **Embedding an existing app host.** The shape of an app's source follows an existing open-source one (ADR 0403),
  but none of its code is a dependency and running its packages unchanged is not a goal.
- **Apps as tiles in the tool column.** A name and a state show only in the hover tip, and two apps with one initial
  and color look the same.
- **One "Apps" tool that opens a list.** Every app is two clicks away, and inside one the channels and direct
  conversations leave the list.
- **Navigation between an app's pages drawn by the product** (rows under the app's row, or tabs over the page). An
  app with 14 pages pushed the rest of the list away.
- **The request one piece at a time, or a card per piece.** In steps nothing is seen together and twenty pieces are
  twenty clicks. A card per piece repeats its buttons, and "approve all" hides what is approved.
- **Managing an app on one long page, or in a panel beside its page.** The long page was 2,600 px tall, and the panel
  was too narrow for nine pieces of Reach.

## Not in the first version

- One app calling another app's tools. It needs Reach between apps and a rule for whose authority travels.
- A public catalog of apps, and signed App packages, which only a catalog would need.
- Pages for people outside the workspace: everyone who uses an app's page is a member.
- Other places an app could add to: home widgets, message actions, new file kinds, slash commands.
- An icon chosen per app, and pinning an app to the strip of the phone's home.
- Finding what is inside an app from the workspace's search. Only the app itself is found, by its name.

## Not decided here

- The words of the row that offers to ask an agent, of the strip over a Draft's page, of the page that lists a
  person's apps and of the phone's row. They are written with the screens, under the rules of ADR 0416.
- An agent can be owned by a role (ADR 0085, addendum of 2026-11-21). An app's owner is a person here, and whether
  a role could own one is left open.
