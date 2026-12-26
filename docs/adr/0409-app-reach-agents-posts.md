# 0409. Reach, agents and posts: an app reads and speaks as itself, and agents get its tools through the Tool Gateway

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps, Reach and who approves it), ADR 0015 (the Tool Gateway and approvals), ADR 0043
  (tools on demand and "What you can do"), ADR 0020 (skills), ADR 0053 (who is behind a run, a routine's rule and
  room), ADR 0250 (whose words count), ADR 0251 (how an app's message looks), ADR 0151 and ADR 0202 (who sees a
  channel, a page, a task and a file), ADR 0218 (the inbox), ADR 0128 (the task manager), ADR 0173 (an agent's
  approvals level), ADR 0064 (team actions), ADR 0190 (confidential threads), ADR 0060 (native mode)
- Code: the Building guide (§5) is Markdown in `packages/app/skills/` (`SKILL.md` and a file for each topic that is
  true today; a new topic is a new file), read by `packages/adapters/src/app-sandbox/authoring.ts` and given by
  `packages/engine/src/workspace-apps/guide.ts` to an agent that holds `apps:build`, through `load_skill` and
  `read_skill_file`, which one that may not use skills has for the guide and App skills alone (`readersForApps` in `skill-tools.ts`).
  People read it on the Skills screens (`GET …/building-guide`; web
  `components/skills/BuildingGuidePage.tsx`, phone `features/settings/BuildingGuideScreen.tsx`).
  An app's tools reach agents (§2 to §4) from `packages/engine/src/workspace-apps/`. `offers.ts` holds the first layer
  (table `workspace_app_tools`; `decideAppTool`; `settleAppOffers`, which a new live Version passes) and each tool's
  kind (`appToolKind`, whose `reachesOutside` is what says an app acts outside). The second layer is the grant rows
  of `packages/engine/src/access.ts`. `agent-tools.ts` is the source of the Tool Gateway, `told.ts` the app's line,
  `agent-skills.ts` its App skills, `handles.ts` the handles no app may have. The list of an app's tools is web
  `components/workspace-app/AppTools.tsx` and phone `features/workspace-apps/AppTools.tsx`, the
  Tools tab of the app's manage page (ADR 0401 §5). The second layer is set on the agent, by whoever manages it. The first layer is also a piece of
  the app's request (`reach.ts`, ADR 0401), which a new Version asks again for a tool it adds or widens
  (`askForNewTools` in `requests.ts`). Of §2 to §4 these are not written yet: the caller's language on `ctx`, a Version's page and the builder told of App skills with no grant. Notifications (§11) are
  `packages/engine/src/workspace-apps/notices/`: `ask.ts` keeps what an app raises and resolves (table
  `workspace_app_notices`, by a digest of the app's key) with its receipt in a Step, `deliver.ts` makes the inboxes say so
  in a job, holds the day's two counts and settles them as an app or its audience changes, `push.ts` gives one push a
  minute, `person.ts` is a person's mute and the page they opened (table `workspace_app_notice_people`, the counts too).
  The inbox makes one row of an app's in `packages/engine/src/notifications.ts`. Its words and what it opens are
  `packages/client/src/lib/app-notices.ts`, web `components/workspace-app/AppNotices.tsx`, phone
  `features/workspace-apps/AppNotices.tsx`. Notifying someone beyond the audience is the kind `notify` of `reach.ts`,
  asked with `share_app` and in no Declaration yet. Who was approved is a section of its own in the Reach tab of the app's
  manage page (ADR 0401 §5; web `components/workspace-app/manage/NotifiedBeyond.tsx`, phone
  `features/workspace-apps/AppReach.tsx`), where each is taken back, and with them what the app has open in their inbox. Red counts every notification that waits and names an app in `source.workspaceAppId`, so the one of
  Halted executions (ADR 0405 §6) needs no counter of its own. The Building guide's topic is
  `packages/app/skills/notifications.md`. What a person lends (§8) is written for their own App account (ADR 0408 §7) and
  for a Lent view. What an app asks of whoever opens it, and whether by a card or a strip, is `lendingAsked` in
  `packages/engine/src/workspace-apps/accounts/own.ts`, told with the page (`lending`, `holds` in `page.ts`), and what they
  answered table `workspace_app_lending`, by the piece's name. The inbox item of what comes up later is `accounts/tell.ts`, of the
  kind `workspace_app_account`: `new_host` opens the person's settings, and `new_account` the app, whose card asks. What each app holds of a person is `listLentApps`
  (`accounts/lent.ts`, `GET …/me/workspace-apps`), read by that person alone. Its rules for both apps are
  `packages/client/src/lib/workspace-app-lending.ts`, its queries `src/api/lending.ts`. The card and the strip are drawn by the
  web's `components/workspace-app/Lending.tsx` and `WorkspaceAppPage.tsx`, the tab and an app's own page there, with the
  mute switch of §11, by `LentApps.tsx` and `LentApp.tsx`; the phone's by `features/workspace-apps/{Lending,LentApps,AppScreen}.tsx`.
  No frame is in the page while the card is, so nothing of the app runs yet (`bun run check:app-page` holds it to that).
- Code of the Lent view (§7, and its part of §8): `packages/engine/src/workspace-apps/views/`. `approved.ts` is that the app
  may ask, the kind `view` of `reach.ts` (table `workspace_app_view_reach`, whose row is taken with `viewOut` and asked for
  again with `viewAgain`). `lend.ts` is what a person lends and takes back (table `workspace_app_views`). `reads.ts` counts
  what is read in their name and lets go of it after 90 days (table `workspace_app_view_reads`), and `read.ts` is that list,
  for that person alone. What may be read through one is `places/view.ts`: the workspace's own rules of who sees what
  (`packages/engine/src/task-access.ts`, `wiki-links.ts`), without an administrator's part of them, and what
  `places/never.ts` keeps from every app. Whether it is still lent is asked in the statement of each read, and again each
  second of a file on its way. The code's side is `ctx.workspace.as` and `lent` in `packages/app/src/places.ts`, asked for with
  `lentView` in the Declaration. The routes are `apps/server/src/routes/app/workspace-app-views.ts`. The card, the strip and
  the settings are those of a person's own account, whose files are named above: the web's list of what was read is
  `components/workspace-app/ViewReads.tsx`. The Building guide's topic is `packages/app/skills/views.md`, whose example a test
  builds. Tests: `packages/engine/test/workspace-app-{views,view-lending,view-reads}.test.ts` (their app: `views-app.ts`).
- Code of the places an app reads (§6): `packages/engine/src/workspace-apps/places/`, the one thing that reads the
  workspace for an app. `readable.ts` says what an app may read there and refuses the rest, in SQL, on every way to read;
  `read.ts`, `changes.ts`, `search.ts` and `people.ts` ask it, `ask.ts` answers the code (`packages/app/src/places.ts`), and
  `counts.ts` counts. A place is the kind `place` of `reach.ts`: `approved.ts` what a person gave, `bind.ts` which channel
  or folder it is and who may give it, `held.ts` what the Reach tab shows of them and the private places an
  opened audience would reach, `shown.ts` what a channel's "Apps here" and a file's access dialog show. The migration `workspace_apps` notes what changed with the
  transaction that changed it, so what is told never depends on a clock and is kept 30 days: an app away for longer, or
  given the place anew, is told to start over. "From now on" holds on every way to read: an older message is in no list
  and no search, and its edit or deletion is told to nobody. A confidential message is left out, not shown as a stub.
  So is every file that is, or ever was, on a message of a confidential thread, wherever it went since: what a person
  attaches names its thread nowhere, so the migration's triggers mark each one for good (table `workspace_app_sealed_files`),
  on every server. A channel that turned private between the pick and the approval is refused
  (`workspace_app.private_channel`), for nobody had said who may come to see it.
  An administrator reads a private channel without being in it, and still can't give it to an app. The cards of
  approvals, of secrets and the like are left out too. Web
  `components/workspace-app/{PlacePick,ReadPlaces,AppsHere}.tsx`, phone `features/workspace-apps/{AppRequest,ReadPlaces,AppsHere}.tsx`,
  shared rules `packages/client/src/lib/workspace-app-places.ts`. The Building guide's topic is
  `packages/app/skills/places.md`. Not written of §6: the directory. The
  handler of every new message of a channel it reads, and `on.takenBack` (§13), are `workspace-apps/messages/` (ADR 0406).
- Code of posts (§10): `packages/engine/src/workspace-apps/posts/`. `ask.ts` answers `ctx.needs.<channel>.post`, `reply`,
  `edit` and `delete` (`packages/app/src/places.ts`), `post.ts` writes them, whole or not at all, `copies.ts` copies the files
  (ADR 0415 §7) and `author.ts` says whose a post is now, for every list of messages. The tables are
  `workspace_app_posts` and `workspace_app_posted_files` (`packages/db/src/schema/workspace-app-posts.ts`), the origin
  `workspace_app` in `messages.origin`. A Need says `post: true`; what a person approved is in `places/approved.ts`. The
  answers under a post, as every message of a channel the app reads, reach the code through
  `packages/engine/src/workspace-apps/messages/` (ADR 0406 §6). A post is drawn by the web's `components/workspace-app/PostedApp.tsx` and the phone's `features/chat/PostedApp.tsx`, inside the rows of
  every message. The Building guide's topic is `packages/app/skills/posts.md`. An edit and
  a deletion go the way of a person's (ADR 0336): `followPost` in `packages/engine/src/message-changes.ts` has the quotes, the
  inboxes, the search, the summaries and the forwards follow, but keeps no version, and a deleted post never comes back.
  Tests: `packages/engine/test/workspace-app-{posts,messages}.test.ts` (their app: `posts-app.ts`).
- Code of Assignments (§12, §13): `packages/engine/src/workspace-apps/assignments/`. The first yes is the kind `agent` of
  `reach.ts`: `approved.ts` what a person gave, `bind.ts` which agent it is, how far it may go and who may choose it
  (table `workspace_app_agents`, taken back with `agentsOut` and asked for again with `agentsAgain`). The second is `switch.ts`
  (table `workspace_app_agent_shares`), behind `apps/server/src/routes/app/workspace-app-assignments.ts`. `ask.ts` answers
  `ctx.needs.<agent>.assign` (`packages/app/src/places.ts`) and `give.ts` writes one (table `workspace_app_assignments`) with
  copies of the files it lends. One's row says how it stands, `state.ts` changes it, and one job (`workspace_app.assignment`)
  brings the rest on from there, with a look each minute behind it: `line.ts` begins the next in line, stops the run whose work
  is over and tells the execution that waits. `behind.ts` is what a run may do of the work it is for, read by
  `packages/engine/src/authority.ts` (the reason `assignment`) and held by `packages/engine/src/tools/assigned-policy.ts`.
  `answer.ts` is the tool the agent ends with, `hand_in_answer`, and `fit.ts` weighs the answer against the app's schema, whose
  regular expressions run in the routine scripts' sandbox. `share.ts` is what the Model Gateway asks before each call (table
  `workspace_app_agent_spends`), `settle.ts` reads how a run ended, `outcome.ts` what the app hears, `prompt.ts` what the
  agent reads, and `leave.ts` what goes with a deleted app. Its words are `packages/client/src/lib/workspace-app-agents.ts`. The
  request is drawn by the web's `components/workspace-app/AgentPick.tsx`, the Reach tab's section by `manage/AppAgents.tsx`
  there, the agent's card by `pages/agent/AppWorkCard.tsx`; on the phone they are `features/workspace-apps/{AppRequest,AppReach}.tsx`
  and `features/agents/AppWorkSection.tsx`. The Building guide's topic is `packages/app/skills/agents.md`, whose example a test
  builds and runs. Tests: `packages/engine/test/workspace-app-{assignments,assignment-rules,assignment-limits,assignment-after,answer-fit}.test.ts`
  (their app: `assignments-app.ts`), on a real PostgreSQL `packages/engine/test/app-database/assignments.test.ts`. A Test run's
  mark on one is in `prompt.ts` (ADR 0412 §6). A kept Visit in a brief is `visits/by-agent.ts` and `visits/agent-tools.ts` (ADR
  0411 §10).
- Code of what an app makes (§9): `packages/engine/src/workspace-apps/made/`. `ask.ts` answers `ctx.makes`
  (`packages/app/src/makes.ts`), `files.ts`, `pages.ts` and `tasks.ts` write, `state.ts` holds what the three share (the limits,
  the receipt of a Step and the row that says whose a thing is), `audience.ts` and `settle.ts` say who sees it,
  `author.ts` by what name and `named.ts` what a page may call it. It is the kind `makes` of `reach.ts`, one for each of the three
  (`approved.ts`). The tables are `workspace_app_makes_reach`, `workspace_app_made` and `workspace_app_made_counts`
  (`packages/db/src/schema/workspace-app-made.ts`). A maker is drawn by the parts that drew people and agents: web
  `components/actors.tsx`, phone `features/shared/Face.tsx`. The Building guide's topic is `packages/app/skills/makes.md`. Tests:
  `packages/engine/test/workspace-app-makes{,-shared,-requests}.test.ts` (their app: `makes-app.ts`),
  `apps/web/test/workspace-app-makers.test.tsx` and its twin of the phone.
- What a Test run (§14, ADR 0412 §6) would post, tell or make is written down by `packages/engine/src/workspace-apps/tests/records.ts`.
  Not written of the rest: the caller's language in §1.

## Context

A Workspace app that kept to its own App database would need none of this. The apps people ask for do not. An inbox
for a WhatsApp number posts in a channel and tells whoever is on duty. A regulatory process asks an agent to read a
statement. A second brain reads what the team writes. Each of these crosses from the app into the workspace, and
each crossing is a piece of Reach that a person approves (ADR 0401).

The workspace already has rules for most of what an app would touch. An Integration app posts as itself and reads
the channels it was given (ADR 0251). Only words a person typed teach an agent or grant anything (ADR 0250). A
routine's run has a brief, a room of its own and one policy for what it may do (ADR 0053). A channel, a file, a wiki
page and a task each have a rule for who sees them (ADR 0151, ADR 0202). A connector's tools reach agents through the
Tool Gateway in two layers (ADR 0015, ADR 0043), and skills load on demand (ADR 0020).

One fact shapes what an app may read. An app can copy what it reads into its App database and show it later to
anyone in its audience. So no rule checked at reading time can promise that a person only sees what they could see
directly. The promise has to be made when the Reach is approved.

## Decision

### 1. What an app's code is told about a call

- Code reads who is behind a call from `ctx.caller`: how it was started (`via`: a page, an agent, a schedule, an App
  webhook, a Durable execution, a Listener or an event), the agent's id and name, the person behind it if there is
  one (id and name), and on a page whether that person holds use or edit.
- It is told nothing else about them. More of the directory is a part of the workspace it must be given as Reach
  (§6). It is also given the caller's language, as a page is (ADR 0416).
- The three ways in keep their rules (ADR 0401). A person on a page acts as themselves, checked against the audience
  and the tool's input schema, with no approval card and no team-action check. Code with nobody behind it acts within
  its Reach and asks nobody. An agent's call goes through the Tool Gateway (§2).
- Code runs the app's own tools with `ctx.tools`, in the same call and as the same caller, so a tool's input schema
  and its refusal still apply.

### 2. An app's tools reach agents as a connector's do

- **Written as a read or a change.** A tool is a `query` (a read) or a `mutation` (a change) in the app's source,
  with a description, an input and an output schema, an approval and a title for people. Code and a page name it
  `orders.list`. An agent sees `<handle>_orders_list`. The handle belongs to the workspace's copy (ADR 0403).
- **Two layers.** A person who holds `manage_apps` approves which of the app's tools may be offered to agents, and
  each tool added later is a new widening (ADR 0401). Then whoever manages an agent grants it some or all of them,
  through the grant rows that exist. "All tools" never covers them. The builder's own calls are ADR 0401's.
- **A tool for the page alone.** A tool marked `agents: false` is never among those agents can be offered.
- **The platform works out each tool's kind**, and the app can only make it stricter. A tool declared a read is a
  read. A tool that changes things is an internal change if the app's Reach has nothing outside. It is external if
  the app holds an App account, calls an outside host or posts to a channel. A person reads the three as "only
  reads", "changes the app's own data" and "acts outside the workspace".
- **A read is enforced while it runs**, not only declared: the App database is read-only for it (ADR 0404) and
  nothing is sent outside that changes anything (ADR 0408).
- **A tool declares its approval** as `"ask"`, `"never"`, or a function that decides at call time and answers
  `"approved"`, `"ask"` or `"denied"`. Left out, the tool never asks by itself, and the Tool Gateway's own ask for an
  outside action still applies. The function runs for every caller: `"denied"` refuses everyone, a page, a schedule
  and a Durable execution included, and `"ask"` matters only when an agent calls. It has 5 s to answer, a starting
  value (ADR 0413).
- **"Never ask" is a person's to set.** A holder of `manage_apps` can set any tool to never ask. It is a setting of
  that tool on the app, made on the request or on the Tools tab (below), and holds for every agent with the tool.
  "Aprovar sempre" on a card keeps working beside it, per agent (ADR 0173). "Never ask" lifts the tool's own ask and
  the gateway's ask for an external call. It does not lift a `"denied"` from the tool's own code, the protection for
  runs fed by outside text, or the confidential lock.
- **As built, "Never ask" doesn't reach an agent set to always ask.** That one still asks for every change it makes
  through an app: its level is about the agent, and the stricter of the two holds. A recommendation, still to be
  confirmed.
- A card that is asked behaves like any other: the reason, the agent's approvals level, the 24-hour expiry.
- **What comes back is outside text.** Everything an app's tool returns to an agent is wrapped as outside text,
  always, and cut at the 50,000 characters of every tool. An agent's call has 60 s, a starting value (ADR 0413).
- **Team actions.** An agent's external call through an app's tool gets the existing check (ADR 0064). The app's own
  unattended work does not.
- **In a confidential thread** an app's tools are refused in the first version. That is what the lock already does to
  a tool that is not on its list (ADR 0190).

**The Tools tab of the manage page**

- The app's manage page has a Tools tab (ADR 0401). It lists the app's tools under "Tools for agents", a row a tool.
- **A row holds** the tool's name, its kind in the three phrases above, a switch that says whether the tool is
  offered to agents, and the choice "Ask every time" or "Never ask".
- **As built, a third choice, "The app decides",** is on the row of a tool whose approval is a function, and there it
  is what stands until a person picks another. Neither of the two says that some of its calls ask and some don't. A
  tool that acts outside never has it, since the gateway asks for every such call. A recommendation, still to be
  confirmed.
- **The switch is the first layer.** A holder of `manage_apps` offers the app's tools one by one, there or on the
  request, whose piece "tools offered to agents" lists each tool with the same kind and the same choice.
- **"Never ask" is set on that choice**, on the tab or on the request. Setting it is an audit entry (ADR 0414).
- **The row also says how many agents have the tool**, and opens the list of them. The tools marked `agents: false` are
  listed below, under "Only for its page". Both only inform.
- **Which agent has which tool is not set there.** That is the second layer, set for each agent in the control
  that gives it a connector's tools. An app with tools and no page has the same manage page, reached from "Manage"
  on the connectors screen (ADR 0408).

### 3. What an agent is told about an app it was given

- **Its tools arrive as a connector's do.** The app's name stands in front of each description. Descriptions are cut
  at 1,024 characters and names at 64. The tools are found on demand with `find_tools` and called with `use_tool`,
  and past 40 tools the app gets a find-and-use pair of its own. A new live Version changes them the way a
  connector's tools change today. A call runs in the Version that is live when it runs: while the app is updating it
  waits as a page's does (ADR 0404 §7) and then answers `updating`, and it is refused if the tool is gone by then, is no
  longer offered, or does more or asks more than when the call was judged. The same holds for asking a tool's approval
  function, whose answer counts only for the Version that gave it. Nothing new is invented for apps. The sizes are a connector's, as the code has
  them, and starting values for an app (ADR 0413).
- **The app's line in "What you can do" is its name and its description**, 300 characters at most, a starting value
  (ADR 0413). A connector is listed by its label alone, and an app's name says too little.
- **Nothing else from an app is always in the prompt.** There is no field of instructions sent on every run.
  Anything longer than the description is an App skill (§4).
- An agent is told which language the app speaks, which the Declaration names (ADR 0416).
- **None of it is Reach.** Changing the description, a tool's description or an App skill is not a widening, and
  goes live as any change that keeps Reach does. In exchange a person can always read it. The "tools offered to
  agents" piece of a request says how many App skills come with the tools and opens them. A Version's page shows
  what agents are told: the app's line, its tools and its App skills. The operator reads any of it only through the
  reveal door (ADR 0414).

### 4. App skills

- **An app can carry skills in its source**, as `skills/<name>/SKILL.md` with files beside it. It is the format the
  workspace's skills use (ADR 0020).
- **Who is told.** An agent that was given at least one of the app's tools, and the builder in a run where it may
  call the app's tools with no grant (ADR 0401). Taking the app's tools away takes its App skills away.
- **How.** They are listed with the agent's other skills under the app's name, as `<handle>/<name>`, and loaded with
  the existing `load_skill` and `read_skill_file`. There is no new tool.
- **Listed only when the app's tools are loaded for the run.** Otherwise the app's line says how many skills it has,
  and a `find_tools` answer that returns one of its tools lists them.
- **Not one of the workspace's skills.** An App skill is not in the workspace's library and is neither the team's
  nor a person's. `update_skill` cannot change it, it has no switch per agent, and it is never promoted, shared or
  left to decay. It changes only when a new Version goes live. Its name and description are fixed in the Version's
  Declaration.
- **Text and pictures only.** No script runs from an App skill, and `run_skill_script` refuses one.
- **Whose words.** It reaches an agent as the app's own text about its own tools, labelled with the app's name. It
  grants nothing and is never learned from as a person's words are (ADR 0250). Where it disagrees with the agent's
  instructions or the workspace's skills, they win. It is not wrapped as outside text, because a person who holds
  `manage_apps` chose to offer this app's tools to agents.
- **In an App package** App skills travel as source with no special handling. The Declaration of the imported build
  lists them, and the importer can read them before offering any tool to an agent (ADR 0403).
- **Sizes**, each a starting value (ADR 0413): 20 App skills an app, a name of 64 characters and a description of
  1,024 (the prompt's list shows it cut at 300), a body of 50,000 characters, and 40,000 characters for one read of
  a file, as today. An App skill's files count toward the limits on the app's source.
- An App skill is in whatever language its builder wrote (ADR 0416).

### 5. The Building guide

- **A skill that comes with the server.** It is the first skill that belongs to the server and not to a workspace.
  It is read-only, the same everywhere, and changes only with a server upgrade.
- **A short body and topic files.** The body says how to work and is held to about 100 lines by a test. It points to
  topic files read as needed: tools, data, accounts, pages, schedules and App webhooks, Durable executions,
  Listeners, Visits, asking agents and posting, Reach with the words a person will read on the request, App
  packages, and what the code runs on (ADR 0402). The topic files follow the areas of the Authoring package. One
  more file for each major of the App kit says what was renamed or removed and what replaces it (ADR 0412).
- **Who gets it.** Only an agent with the scope `apps:build`, the same on every brain.
- **Where the text lives.** Markdown under `skills/` in the Authoring package, read by the server from there. The
  same files are the source of the public documentation, and an agent that edits an app's folder on a computer has
  them beside the types (ADR 0412).
- **It does not restate the contracts.** The types of the Authoring package and of the App kit are the contract, and
  the guide tells the agent to read them. It holds what types cannot say: how to work, the rules of the data and of
  a Visit, the Guards an author meets, and the words of the request. Each ADR of the set names what its own topic
  must say.
- **It says what a person will read.** A person reads the request in plain words, and a piece that reaches anywhere
  is approved by itself (ADR 0401). The guide tells the builder so, and to write everything people read in the
  language of the person who asked unless they say otherwise (ADR 0416).
- **Where apps are off** it is listed to no agent and on no screen.
- **People can read it.** The workspace's Skills screen lists it as coming with agentes.chat. Nobody edits or removes
  it, and its name is reserved. A workspace's own rules for its apps are an ordinary workspace skill, which the guide
  tells the agent to load too.
- **English only**, like the rest of what the server tells agents.

### 6. What of the workspace an app reads

- **What exists for an app**, each a piece of Reach: a channel's messages, the Drive's files, the wiki's pages,
  tasks, people and agents by name, and search over what it may read.
- **What never does**, whatever is approved: direct conversations of any kind, a person's own with an agent
  included; confidential threads, whose messages are left out; agents' memory and anything an agent learned about a
  person; the Vault, the audit log, approvals, routines, agents' instructions and other apps' data.
- Anything that is on neither list, the calendar for one, is not offered in the first version.

**Named places, read as the app itself**

- A holder of `manage_apps` approves named places. The app reads them as itself, the same for every caller and with
  nobody behind it. Nothing narrows a read to what the caller may see.
- The source asks for a place as a Need, and a person binds it to a real channel, folder or place (ADR 0403). Code
  reads through the Need (`ctx.needs.<name>.history`, `.list`, `.read`) and never sees the id. A Need with nothing
  bound throws `not_bound`.
- **Approving a private place says in plain words** that everyone in the app's audience may come to see it through
  the app, that whoever manages apps can download the app's data (ADR 0401), and that copies may remain after it is
  taken back. Widening the audience later lists the private places
  the app reads, says how many more people will see what it shows from them, and waits for a tick from a member of
  those places.
- **A private channel is approved only by a holder who is a member of it.**
- **A check for the app's own use.** Code can ask whether a person may see a channel, a file or a page
  (`ctx.workspace.canSee`), so an app can narrow what it shows when it wants to.
- **What changed.** Every list an app reads (a channel's history, a folder, the wiki's pages, tasks) can be asked for
  what changed since a moment. The answer holds what is new, what was edited, and the ids of what is gone: deleted, or
  no longer in the place. That is how an app keeps its copies right, from a schedule (ADR 0406).
- An app holds at most 50 named places and makes at most 600 reads a minute and 50,000 a day, starting values (ADR
  0413).

**Channels**

- For a channel in its Reach an app gets the history with thread replies, authors by id and name, and the files
  attached to messages. A voice message is its words. A deleted message is gone. A confidential one is left out.
- A handler in its code is called when a new message arrives, a person's or an agent's (ADR 0406).
- **History is a choice** made when the channel is approved or a view is lent: "from now on", the default, or "with
  its history". One read returns at most 100 messages, a starting value (ADR 0413).
- **A channel shows its members which apps read or post in it.** "Apps here" sits above the members in the
  channel's details, each app with what it does there. For a view lent "also when I'm away" it names the app and the
  person who lent it. A view lent "while I use it" shows nothing there.
- **A channel that turns private** stops that piece of Reach until a holder of `manage_apps` who is a member lets it
  read again or takes the piece back. Read again, it is as it was given, so what was said meanwhile is read too, which
  the dialog says. The approver leaving a private channel changes nothing. A channel archived or
  deleted ends that piece of Reach.
- Reading marks nothing as read and shows no presence.

**The Drive and the wiki**

- **The Drive.** An approval names a folder, or "files shared with everyone".
- **Sharing one file with an app.** Once an app has any Drive Reach, a person who may share a file can share it with
  the app in the file's own access dialog (`AccessDialog`). The app is a row beside people and agents, marked "App"
  with its owner. "Can view" is the only level: an app never edits a workspace file.
- **The wiki.** One approval covers the pages open to every member. A restricted page is reached only through a Lent
  view.
- A workspace file is read as a stream, and it is copied into the app's App files without passing through code (ADR
  0415).

**Tasks, people and search**

- **Tasks.** An app reads the tasks tied to a channel in its Reach, and through a Lent view the tasks that person
  sees.
- **People and agents with no approval.** The people in its own audience (id, name, handle, picture) and the agents
  it may give work to.
- **The whole directory is one piece of Reach**: names, handles, roles and time zones. Email addresses are a
  separate piece. Presence and status are never given.
- **Search covers exactly what the app may read**: as itself its named places, and for a person who lent their view
  that person's view. It returns messages, files, wiki pages and tasks, never agents' memory. There is no search of
  the whole workspace.

### 7. A Lent view

- **The second way to read.** A holder of `manage_apps` first approves that the app may ask people for a Lent view.
  This holds for an owner's own view of their own Draft too. Each person then says yes for themselves.
- **What it covers.** The channels the person is in, and the files, wiki pages and tasks they may see. Never direct
  conversations or confidential threads.
- **Two levels, chosen by the person.**
  - "While I use it": the app reads as them only during a call they are behind, from a page or through an agent
    working for them.
  - "Also when I'm away": also from a schedule or a Durable execution, and its handler is called for new messages in
    their channels. (Whatever else runs with nobody behind it counts as away too.)
- **It only reads.** An app never posts, creates or changes anything in a person's name.
- **It ends** when the person takes it back, leaves the app's audience or leaves the workspace. While an account is
  blocked what it lent is not used (ADR 0401).
- Code reads through it with `ctx.workspace.as(personId)` and asks whether a person lent one with
  `ctx.workspace.lent(personId)`. A read for a person who lent nothing is refused with `not_lent`, which a page
  shows as "Not shown" (ADR 0410).
- An app holds at most 200 Lent views, a starting value (ADR 0413).

### 8. What a person lends, where they find it and how they take it back

- **One card before the app's page opens.** It is the same kind of card a holder of `manage_apps` answers (ADR
  0401): a row a piece with a checkbox, plain words and its choice beside it, and one button for what is ticked.
  The platform draws it from the Declaration alone.
- **The Lent view's row** carries the two levels, and "From now on" or "With its history". It says what is read, what is
  never read, that the app may keep what it reads where its other users can see it, that whoever manages apps can
  download the app's data, and that copies may remain after it is taken back. The row of a person's own App account is
  ADR 0408's.
- **Nothing on a person's card starts unticked**, and the card holds only what needs consent.
- **After "Not now"** the app opens. A strip with "Review" stays on every visit, the card never comes back by
  itself, and the parts of the page that need what is missing stay empty.
- **What comes up later** is a card or a strip on the app's page, when a new Version asks for something new. A
  person who lent "also when I'm away" also gets an inbox item, since only then does something wait while they are
  not there. A new host on an account the person lent, and an account that needs reconnecting, are ADR 0408's.
- **Where a person finds what they lent.** Settings, their own account, a tab named "Workspace apps": a list of
  apps with a line on what each holds, a search, and filters for the apps that hold something and the muted ones.
  Each app opens a page with the view, the accounts, the mute switch and what it read. The app leads there itself
  through "What it holds of yours", in its sidebar menu and its header.
- **Taking back is one short dialog.** It says what stops now and that copies may remain where the app kept them.
  Afterwards the page states the fact and the time. Lending again happens from the app, through the strip.
- **Changing a level** opens the same card with today's choices set, to raise and to lower.
- **On the same page** a person's own App account is listed and disconnected (ADR 0408). A computer whose browser
  the app uses is named in the app's line and switched on the computer's own page (ADR 0411).
- **"What it read in your name".** A list by place and time, with a search and a filter by kind (channels, files,
  wiki, tasks). Each row says how much, whether the person was using the app or away, and for a read while away what
  started it. Only that person sees it. It is one count per app, person, place and day, kept 90 days, a starting
  value (ADR 0413, ADR 0414).
- **On the phone** the card fills the screen where the app's page would be, the same list pushes a screen for each
  app, taking back is a sheet from the foot, and a channel's details show "Apps here".

### 9. What an app changes in the workspace

- An app creates files in the Drive, wiki pages and tasks, shown as made by the app. Each is its own piece of Reach.
- It edits and deletes only what it created. It never edits a person's or an agent's file, page, task or message.
- A file it makes is shared with its audience by default, and the app may share it more narrowly. One of its App
  files becomes a Drive file made by the app the same way (ADR 0415).
- It creates a task for a person in its audience, or tied to a channel it may post in. A task is never assigned to
  an agent: giving an agent work is an Assignment (§12).

### 10. Posts

- **Each channel is a widening.** Any holder of `manage_apps` approves a public channel. Only a holder who is a
  member approves a private one. An app never posts in a direct conversation: to reach one person it notifies them.
- **The same approval lets the app hear replies** in the threads under its own posts, without reading the rest of
  the channel. The request says "posts in this channel and reads replies to its posts".
- **A post looks as an Integration app's does** (ADR 0251): the app's mark, its name and an "App" tag. The name
  opens the app. It holds text, files and a link to one of the app's pages. It has no buttons and no live blocks.
- **A post's files are copies.** Each is copied at posting into an ordinary workspace file of that channel, shown as
  made by the app, so whoever reads the channel can open it (ADR 0415). A post takes at most 10 files of 256
  MiB each, a starting value.
- Code posts through the channel's Need (`post`), and may `reply` in a thread under its own posts, `edit` them and
  `delete` them. What repeats a post's words follows both, as for a person's message (ADR 0336). A deletion is for good.
- **A post wakes no one.** A mention of an agent or of a person in it is plain text. The router and a channel's
  responsible agent do not act on it. It notifies no one beyond the channel's ordinary unread mark.
- **A post carries an origin of its own**, apart from an Integration app's, and is never a person's own words: an
  agent that reads it treats it as outside text (ADR 0250).
- An app posts at most 30 times a minute and 2,000 times a day, an Integration app's limits, and a post is at most
  100,000 characters, as a person's message. They are starting values (ADR 0413).
- Integration apps stay as they are.

### 11. Notifications

- **One new kind in the inbox**, with the app's mark and name: a title, one line, a link to one of the app's pages,
  and a flag that says whether it waits on the person or only informs. A title is at most 80 characters and a line
  200, starting values (ADR 0413).
- **Addressed** to named people by id, to the whole audience, or to everyone who holds one level. People in the
  audience need no further approval. Anyone else is a widening (ADR 0401), and gets the text with no link. An app
  never notifies an agent. No email is sent in the first version.
- **The app gives each notification a key of its own.** Raising the same key again updates it
  (`ctx.notifications.raise`). Resolving the key clears it for everyone it went to (`resolve`).
  That ends it for whoever had marked it done too: raised after that, it is news to them again. While it isn't
  resolved, raising the same words again brings nothing back to them.
- **When one clears.** One that only informs also clears when the person reads it in the inbox or opens the page it
  links to. One that waits clears only when the app resolves it or the person marks it done in the inbox.
- **In the inbox's summary of the day** (ADR 0218) an app's notifications stand like any other.
- **The sidebar's two counts are derived from these** (ADR 0401), with no counter for the app to set. Red is that
  person's open notifications from the app that wait on them. Quiet is their unread ones that only inform.
- The platform's own notice that Durable executions are Halted counts as red on that app's entry, for the owner and
  the people who hold edit only, and clears when they are retried or cancelled (ADR 0405).
- **Against noise:**
  - only a notification that waits pushes to devices
  - several open ones from one app show as one row in the inbox, which opens to the list
  - each person can mute any app, which stops its pushes and banners and hides its quiet count, while the inbox
    keeps everything and the red count stays. The platform's own notices about the app, as the one of Halted
    executions, are not the app's and go on as they are
  - past 20 a day that only inform, for one app and person, the rest merge into one row and the owner is told once
  - those that wait on the person have a count of their own, 200 a day, and do the same past it, so a person on duty
    hears of each conversation that waits
  - pushes to one person from one app come at most one a minute, and the next one says how many wait
  - the 20, the 200 and the minute are starting values (ADR 0413), and the day turns at midnight UTC as every Guard's
    does
  - a chat app outside the product that a person linked (ADR 0234) hears of an app's only while they wait and it isn't muted
- **Mute** is a switch on the person's page for that app (§8) and an entry in the app's sidebar menu, a long press
  on the phone.

### 12. Assignments

An app never calls a model provider (ADR 0401). It gives an agent work as an Assignment.

**Making one**

- Only from a Step of a Durable execution (ADR 0405): `ctx.needs.<agent>.assign({ brief, files, answer })`. The
  Durable execution waits for the answer with its one wait, and the answer arrives as that event. A page or an App
  webhook that wants an agent's work starts a Durable execution that asks.
- The Step's stable key makes its Assignment once: a repeat of the Step finds the same Assignment.
- A brief is text and data. It may lend the agent files from the app's App files, for that Assignment only: at most
  10 files of 50 MiB each, a starting value (ADR 0415). Everything in a brief is outside text.
- An Assignment may carry a kept Visit, which the agent drives for that run only (ADR 0411).

**Which agents**

- Per named agent, in two layers. A holder of `manage_apps` approves "this app may give work to this agent" and
  chooses its level, "Only look and tell" or "May act".
- Then whoever manages the agent switches it on, in the agent's Settings: a card per app with a switch, the share of
  the agent's monthly budget the app may spend, and the level. The manager can make the level stricter, never
  looser. A freshly approved app arrives switched off and says it waits.
- The share is a choice of 5, 10, 25, 50 or 100%, and 10% is the default. They are starting values (ADR 0413). 100%
  is for an agent that does nothing but one app's work. Use against the share shows as a meter.
- An app never picks "any agent".

**What the agent may do**

- **The routine's rule** (ADR 0053), not the rule for a run an Integration app's message starts. The agent works
  within its own permissions at the level chosen. With "May act", a write to a connected app and any sensitive
  action still ask a person.
- It posts nowhere, messages no one and asks no other agent. Its only output is its answer.
- A card it raises goes to the person behind the Durable execution if there is one, otherwise to the app's owner, in
  their inbox.
- **Each Assignment starts fresh.** The agent sees this brief and its files, nothing of the app's earlier
  Assignments and none of the app's other files. It can read its own memory and the workspace's wiki, and learns
  nothing lasting from an Assignment. If it was granted the app's tools it can call them like any other tool.
- **The authority it carries** (changed as it was built, see the end of this ADR: it acts for nobody). A person's, marked relayed, if a person was behind the Durable execution, and
  "unattended, started by an app" otherwise. It is never upgraded, and the rule above holds for both. An app's
  words never teach an agent or grant anything (ADR 0250).
- **The run serves that one Assignment** and nothing else joins it (ADR 0053, addendum of 2026-12-10). Another
  Assignment of the same app, or of the same Durable execution, is another run.

**Budget and numbers**

- An Assignment spends the agent's own budget, under the share its manager set, so every model call still goes
  through the Model Gateway. An Assignment may state a smaller cap of its own. An agent on a plan keeps its plan's
  own pauses.
- The rule that holds work nobody asked for after ten runs in a stretch (ADR 0089) does not apply. The limits are
  the budget share and the number of one app's Assignments one agent works on at once: 3, a starting value (ADR
  0413). The rest wait in line, and that time counts against the wait's time limit.

**Where it runs and who sees it**

- A background run in a hidden room of its own, one per app and agent. Nothing shows in any channel.
- It is in the task manager for the agent's managers and the app's owner, who can stop it there (ADR 0128). The Step
  that made it links to it in the view of Durable executions.
- **It can wait when the server is busy**, as all background work does. A question asked on an app's page is an
  Assignment, so the page shows that it waits. The quick way to ask is an agent in chat that was granted the app's
  tools (§2).

**The answer**

- The app may give a schema. The agent ends by handing in an answer. The platform checks it against the schema and
  tells the agent to fix it if it does not fit, twice at most, a starting value (ADR 0413). Without a schema the
  answer is text.
- An answer may carry files, which are copied into the app's App files (ADR 0415).
- The app's code receives an outcome whose status is one of: `answered`, with the answer and its files; `failed`,
  with a reason; `stopped`, when a person stopped that run; `out_of_budget`; or `unavailable`, when the agent was
  taken back, held, switched off or deleted, before or during.
- A wait that runs out returns nothing. When it does, or when its Durable execution is cancelled, the Assignment is
  stopped, and the agent's run with it.

### 13. When something is taken back or changes

- **A view or a place is taken back.** Reading stops at once. What the app already copied into its App database
  stays, and the card that grants the Reach says so beforehand. The platform calls a handler in the app
  (`on.takenBack`), so a well-made app deletes what it kept. The platform does not check that it did. It tells the owner
  when that code failed. When it is called, and how often, is in ADR 0406.
- **A channel to post in is taken back.** The app can no longer post there or edit what it posted. Its earlier
  posts stay.
- **Something it makes is taken back**, files, pages or tasks. What it made stays, and it can no longer change or delete it.
- **An agent is taken back**, its manager switches the app off, or the agent itself is held or deleted. Assignments
  in flight are stopped and answer `unavailable`, and new ones get the same answer.
- **The app is Paused.** Assignments in flight go on and their answers are kept for the Durable execution. Open
  notifications stay.
- **The workspace goes on hold.** Every app is Paused, and the hold also stops the workspace's agents (ADR 0414). An
  Assignment cut off because the hold stopped its agent is given again when the hold lifts. The agent starts again from
  the brief, its time limit starts over, and it is told that an earlier run was cut off and may have done part of the
  work, so it checks before it acts. The same happens after a suspension. It does not answer `unavailable`, which is for
  an agent that is itself taken back, held, switched off or deleted.
- **An administrator pauses every agent (ADR 0340).** The app goes on, and its agents' work waits: what one works on
  stays where it was, nothing more begins, and a pause longer than a run may be held gives it again, as after a hold.
- **The app is Archived.** Assignments in flight are stopped and its open notifications are cleared. Its posts stay.
- **A person leaves the audience.** Their open notifications from the app are cleared, and their Lent view ends.
- What a hold on the workspace does to the rest of this, and what the deletion of an app does, are ADR 0414's.

### 14. What is recorded

- **An agent's calls** into an app stay in the audit log as the agent's tool calls, now naming the app.
- **"App" as an actor** writes only what the app does to the workspace itself: a post, a notification, a file, a
  page or a task it creates or changes, and work given to an agent (ADR 0414). What it does inside its own App
  database, and its outside calls, stay in the logs of its Durable executions (ADR 0405).
- **Its reads are counts**, per place and day, never content. The app's Reach tab shows them under "Places it
  reads": today's count, the last seven days in words, and fourteen daily bars.
- **What a person grants** (lending a view, changing its level, taking it back) is an audit entry with the person
  as actor, which never says what was read (ADR 0414).
- **In a Test run** posts and notifications are recorded with their content and not delivered. An Assignment, where
  approved, is really made, with its brief marked as a test (ADR 0412).

### 15. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401, ADR 0060). So nothing of this ADR runs
there. No app reads the workspace, posts, notifies or gives an agent work. No agent is offered an app's tools or an
App skill. No person is asked for a Lent view, and the "Workspace apps" tab of a person's settings has nothing to
list.

## Consequences

- A person who approves a place approves more than a read. The app may keep what it read and show it to its whole
  audience, and taking the place back does not remove the copies. The request and the lending card say both before
  anything is read, which is the only place the promise can be made.
- A person inside an app's audience may see, through the app, what a private channel holds without being a member
  of it. That is why a member approves a private channel and ticks again when the audience widens.
- An app's post cannot start work. An app that wants an agent's work gives it as an Assignment, so the agent, its
  level and its budget share were each chosen by a person, and nothing an app writes reaches an agent as a person's
  words.
- An agent learns about an app from three things of fixed size: one line, the tools' descriptions and App skills it
  loads when it needs them. A longer manual costs nothing until it is loaded. The cost is that an App skill is read
  as the app's own text, not as outside text, on the word of the person who offered the app's tools.
- What agents are told changes without an approval. A person can always read it, and the audit log records what
  changed when a Version goes live (ADR 0414).
- Giving an agent work takes two people's yes when they differ: the one who manages apps and the one who manages the
  agent. A freshly approved app gives no work until the second one switches it on.
- The server gains a skill of its own for the first time, and the Authoring package carries text the server reads.
- A channel's details, a file's access dialog, an agent's Work tab, the inbox and a person's settings each gain a
  part for apps. Each is a change on the web and on the phone, except that sharing a file with an app and the full
  read list stay on the web at first.

What was measured: the person's side was drawn in the real web app in three forms, with made-up apps, a request of seven
pieces and worst-case names, in 94 pictures at 1280 and 390 wide. The card before the page, the list in Settings and the
page per app were chosen from them. The read list, an app's row in a file's access dialog, a channel's "Apps here", the
counts on the Reach tab and the card on an agent's Work tab were each drawn once. The Tools tab was drawn once too, for
a holder of `manage_apps`, with three made-up tools. The phone was drawn by hand at 390 wide, not from the phone's kit.
Drawing them found two faults in the kit that are not fixed here: at 390 wide the remove button of an `AccessDialog` row
drops under a long second line, and a message with a 90-letter name wraps its time. Not yet measured: every number here
is a chosen value that no real workspace has tried. The posting limits are an Integration app's and the sizes of a
tool's name and description are a connector's, taken as they are. Nobody has measured what an app's line and its App
skills add to an agent's prompt, how long an Assignment waits in line behind two others, or whether 20 notifications a
day that inform and 200 that wait are too many or too few. No Assignment has run, and no app has read a channel.

## Alternatives turned down

- **Narrowing every read to what the caller may see.** An app can copy what it reads and show it later to anyone in
  its audience, so a rule checked at reading time promises nothing. The app is given the check to use when it wants
  to, and the promise is made in words when the Reach is approved.
- **An App skill wrapped as outside text.** A person who holds `manage_apps` chose to offer this app's tools to
  agents, and the skill is the app's text about those tools. It still grants nothing and loses to the agent's
  instructions and the workspace's skills.
- **A guide that restates the contracts.** The types are the contract, and the agent is told to read them. The guide
  holds what types cannot say.
- **The rule of a run an Integration app's message starts, for an Assignment.** Under it every read beyond the
  public web asks a person (ADR 0252). An Assignment follows the routine's rule at a level a person chose.
- **A sheet when the page needs the thing.** It needs a sentence saying why that only the app can write, inside a
  consent the platform draws, and seven pieces become seven sheets.
- **An inbox item for the first ask.** It sends a person to the inbox for something they already stand in front of.
- **What a person lent in a panel beside the app's page.** It does not hold forty apps.
- **One page by kind** (views, accounts, computers, notifications). It answers "who has my calendar", which the
  list's search answers too, and two places would have to agree.
- **Mute on the lending card.** The card holds only what needs consent.
- **One count for every notification.** At 20 a day an inbox's person on duty would stop hearing of new conversations
  before noon.

## Not in the first version

- A part of the workspace that is on neither list of §6, the calendar for one.
- Email for an app's notification.
- An app's tools in a confidential thread.
- On the phone: sharing a file with an app and the full list of what an app read. Both stay on the web at first.

## Not decided here

- How the Declaration names the pieces of Reach that have no Need in the first draft of the Authoring package:
  reading tasks, "files shared with everyone", and notifying people beyond the audience. The Needs drafted are an agent,
  a channel, a person, a browser, a folder, the wiki and the directory (ADR 0403).
- How long the ids of what is gone can still be asked for (§6), and what an app that asks later is told.

## Decided as the Lent view was built

These are recommendations, still to be confirmed.

- **The Declaration asks with `lentView: { label }`**, once for the whole app: a view is lent as a whole. The label says
  what the app does with it and stands on the request and on each person's card. Until it is approved the Version waits, and
  so does an owner's own Draft.
- **A view is another person's only while they are away.** In a call that somebody is behind, the code reads in that person's
  name and no other's, also of somebody who lent away. Else one person's press would show them what another sees.
- **"From now on" begins as the person says yes**, and holds on every way to read: a list, a search, a file by its id. Going
  from "With its history" to "From now on" begins anew that day.
- **The messages of a public channel the person isn't in** are not read, for the view covers the channels they are in. Its
  files, pages and tasks are, for they may see those. Nor are the messages of an archived channel read; what it left in the
  Drive and among the tasks is, as long as the person sees it there.
- **What lives in a direct conversation is not read either**: its files and its tasks. A file that was shared with the person
  by itself, or a task limited to people they are among, is theirs to see wherever it was asked for, and is.
- **There is no `changes` in a view.** What is new comes to the message handler.
- **One card for all that an app asks of a person.** The view's row comes first, then the accounts. With both, the card's title
  is "What {app} asks of you".
- **Taking the piece of Reach back ends every view of the app**, and each is asked for anew if it is approved again. So does an
  app that closes to a person, or that is deleted. A blocked account keeps what it lent, unused.
- **Whoever looks after the app reads how many people lend it a view**, and neither who nor what was read. The entries of
  who lent are in the workspace's audit log, for `view_audit`, and not in the app's own list (ADR 0414 §12).
- **"Apps here" names whoever has an app read there while they are away**, to the people of that channel. It doesn't name
  somebody whose view is read only while they use the app.
- **A read that found nothing is not listed.** A message told to the handler counts in the list of each person it came
  through, under "A new message". It names the files that one of them has the app read, and no other. What the app's code
  reads as it is told of anything else, such as a view it lost, stands under "The app".
- **What is said while an account is blocked** waits, and is told once it isn't, as what is said while an app is paused.
- **An app that is closed to a person stays in their settings** while it has a list of theirs to show, with that list alone.
- **On the phone the list of what was read is at the foot of the app's page**, with the same search and filter. What started a
  read is on a sheet from the foot.

## Decided as posts were built

- **A post is a message of the author type `app`**, as an Integration app's, with the origin `workspace_app` and with
  `meta.app.workspace` beside the app's id and name. The name people read, and whether it opens the app, is looked up
  as the message is read, so a renamed app's posts have its new name and a deleted app's the last one it had.
- **It is written by a path of its own**, not the one a person's message takes. That path starts one job, the one that puts
  the post in the search, so there is no router, no mention, no push and no email to turn off one at a time.
- **An edit says the whole post again.** A file or a link that is left out goes, and a file that is the same stays the same
  file.
- **A deleted post that somebody answered leaves its place**, with "This message was deleted.", so that the answers stay
  where they are. One with no answer goes whole.
- **A file that leaves a post goes to the Drive's trash**, for its 30 days, unless a person changed it, shared it or put it in
  a folder. Then it is theirs and stays.
- **An answer written in the same moment waits for that deletion**, or the deletion for it. When the deletion came first,
  the post's place comes back empty, so no answer is left under nothing.
- **A post that a person moved into a thread of theirs** is still the app's to edit and delete there. The app can't answer
  it, because its answer would stand in a thread that isn't the app's.
- **A thread a person archived takes no answer** from the app, and one that became confidential (ADR 0190) is closed to it:
  it neither answers there, nor edits, nor deletes, nor hears what is said.
- **A post may link to any web address**, in Markdown, as a person's message may. The server opens none of them, so none
  has a preview. The post's own `link` is a page of the app and nothing else.
- **Its words pass the check of the app's accounts first** (ADR 0408), as a notification's do: a secret is masked, and a
  post that can't be checked isn't made.
- **A file whose name holds such a secret isn't posted**: the post is refused, because a name with a part masked is another
  file's.
- **Edits and deletions together are held to 30 a minute too**, apart from the posts. A post that was deleted still counts
  in its minute and its day.
- **`reply` takes any post of the app's own**, an answer included: it goes to that post's thread.
- **A memory can't rest on a post.** What an agent or the daily reflection learns from a conversation needs a person's or an
  agent's words, or a tool's result. One that cites a post beside those is untrusted, and replaces nothing that is trusted.
- **Whoever follows a thread has nothing new there** when the app answers. Only the channel's own unread mark says so.
- **An agent reads a post as the app's outside text wherever it reads the conversation**, also in the short looks beside
  its task: after a pause, as it answers quickly, as it reacts, and as the router decides who answers.
- **Taking the approval back closes the channel both ways**: the app hears nothing more there either. What it posted stays.

## Decided as Assignments were built

These are recommendations, still to be confirmed.

- **The run acts for nobody.** §12 gave it a person's authority, marked relayed, when a person was behind the execution. It is
  unattended in every case, with the reason `assignment`, because the app reads the answer: a run that saw what that person
  sees would hand it to the app, which is what a Lent view asks for. The person behind is carried beside it. They are asked
  what the run may not do by itself, they are told, and the audit log names them.
- **Who is asked.** The person behind the execution while they are a member, else the app's owner, else whoever looks after the
  agent. Whoever may not know of a private agent is passed over. The card is in that person's conversation with the agent and in their inbox. An administrator may decide it too.
- **What it may do is a list of tools by name.** A new tool of ours that changes something is refused in an Assignment until its
  name is on the list. "Only look and tell" also makes a file for the answer, which nobody else sees. With "May act" the agent
  also changes what people here can undo: files, documents and wiki pages. What it does in its browser asks, for the browser
  keeps its sign-ins. Whatever is asked is asked each time, also of an agent that never asks and for a kind
  of action somebody approved for good, for the brief may be anybody's words. An agent that always asks does so for every
  change here too.
- **It makes and changes no task**, at either level. The people of a task are told of it, and one that is done starts the
  agent of the next, so it would message people and set agents to work. The answer says what should be done.
- **The card is in the agent's Settings**, beside what it does that nobody asked for, since an agent's page has no Work tab. It is
  there only once an app was approved for the agent. The share and the level change only while the app is on.
- **No agent switches an app on**, by a tool or through a person's connected AI app. It is a hand of whoever manages the agent.
- **A list of its own for the agents** isn't there: the ones an app may give work to are in the Reach tab's section "Agents", with
  the tools it offers them.
- **What nobody takes has ended as it is made.** `assign` never refuses because an agent is off, away or gone: it gives an
  Assignment that has ended as `unavailable`, so the app's code hears that where it hears every other answer.
- **A body waits only for work of its own execution**, and one that ends without waiting stops what it asked for.
- **The last words of a run count as its answer** when it handed none in and they fit. If they don't, it is asked for the answer
  once more and then it `failed`.
- **A reason starts with one of four words**: `answer_does_not_fit`, `no_answer`, `run_failed` and `confidential`. The last is for
  an agent that read a confidential result (ADR 0190): nothing of that conversation goes to an app.
- **Nothing is given to the agent by itself**: no memory, wiki page or notebook is put in its prompt. It looks them up with its
  tools. Nothing it did there is learned from, nor counted when the workspace learns what works.
- **The files it is lent are copies**, which that run alone opens, with its Drive tools, and which go when the work ends. An agent
  without the Drive can't open them.
- **A Paused app's line stands still.** What runs goes on, and nothing new begins.
- **Up to 1,000 of an app's Assignments stand in line for one agent.** One more is refused with `limit_reached`, which a Step tries
  again.
- **An agent on a plan spends nothing of the share**, which is an amount of money. Its plan's own pauses hold it, and the card says
  so. An Assignment's own `maxCostUsd` holds nothing there either, which the guide says.
- **A schema that asks for what the platform doesn't check is refused** as the work is given, by the word that asks for it. So
  no answer passes unlooked at.
- **Once it read something of the workspace, whatever it reaches outside asks a person, each time.** The brief may hold a
  stranger's words, and an address, or the words of a search, can carry out what the agent read. Until then it reads the web
  unasked, as a routine does. From then on a search, a public page (in its browser too), a picture from the web put in a file
  and a connected app's read that is given an address each wait for a yes, whatever the agent's own level (`goesOutside` in
  `packages/engine/src/tools/assigned-policy.ts`).
  - Every answer of a tool counts as something of the workspace, but for the web's own, the help pages' and the tool
    directory's: `readHere`, by the marks that a stranger's email has (`saysNothingInside`). A page its browser opened counts
    too, since that browser may be signed in somewhere.
  - The brief doesn't count. It is the app's own text, and the app holds it already. So an app that writes what it read of
    the workspace into a brief beside a stranger's words can still have the agent carry it out: the guide says to lend such
    text as a file, whose reading counts.
  - The page an app lends with the work is left as it is: it goes only where a person let that app go.
- **The agent isn't told of a stop**, as §12 had it. Its run ends there and it starts fresh the next time, so there is nobody to tell.
- **The app's owner sees the run in the task manager** with the tools it uses by name, and not what the agent read or wrote. To whoever
  may not know of a private agent, a Step calls it by the app's own name for it and the app's audit list doesn't name it.
- **The right hand can't be given work.** It belongs to one person and reads what they read.

## Decided as what an app makes was built

These are recommendations, still to be confirmed.

**Asking and naming.**

- **The Declaration asks with `makes: { files, pages, tasks }`**, each with a label that says what the things are for. A
  person approves and takes back each by itself. Until all that a Version declares are approved it waits.
- **What an app made is told by a row of its own** (`workspace_app_made`), and the statement that changes or deletes a thing looks
  for that row with the app's id. An id of anything else is a mistake in the code, said without a word of what it names.
- **It has the app's name of now, and the last one it had once the app is gone.**

**Who sees it.**

- **The app's audience is written on the thing**, as the workspace's own sharing: the Drive's, the wiki's, a task's. So
  every list, search and agent that already reads those rules holds to it, and none had to learn of apps.
- **It follows the audience, both ways.** When the audience changes, a job writes the new one on each thing the app made.
  Whoever may use the app from then on sees it, and who no longer may loses it, somebody who leaves the workspace too. In
  the moments before the job runs the old sharing stands.
- **`sharedWith` names fewer people, as the thing is made and never after.** One of them who leaves the audience loses the
  thing, and has it again if they come back. If none is left, the app's owner doesn't step in: the thing is seen by nobody but
  who the workspace's rules always let see it.
- **What a person shared since is theirs, for good.** A later change of the audience adds nobody to it, also when the two
  happened to be the same in between. It takes away only the people and roles who had the thing from the app. Whom that person
  added keeps it, also one who came to the app later and left it. Of a thing the app showed to everyone, those a person named
  keep it.
- **A page in a folder that few may read is read by no more than they**, whatever the app's audience. It never follows the
  folder: when the folder is opened again, the page goes back to the app's audience and not to everyone.
- **An app's audience of more than 200 people that isn't everyone** can't be written on a task, whose list holds 200. Whoever has
  the task sees it, and the app's owner.

**Files.**

- **A file is a copy**, from store to store, of the one at that path. The app may change or delete its own and the Drive's
  stays. It counts once more in the workspace's storage, and what there is no room for isn't copied.
- **It has no place in a folder of the Drive.** A person may put it in one, and an update leaves it there.
- **`delete` puts it in the trash**, for the Drive's 30 days. In the trash it is no longer the app's to touch.

**Tasks.**

- **A task is for one person, or in a channel** the app posts in, and then for somebody who reads the channel. One for an agent
  can't be written: the list of who may have it holds people alone.
- **Nothing starts from it.** No agent is told, no routine that starts on tasks runs, and a task that waits for one of the
  app's to be done stays as it is until a person moves it.
- **Nobody is notified of it.** The app does that itself (§11), so that a task and its notice aren't two.
- **Who had it from the app and leaves the audience has it no more**, also in a channel, or where a person opened the task to
  everyone. Whom a person put on it stays, and goes on seeing it.
- **`delete` removes one that nobody else touched.** One with somebody's words or work in it, a label for one, is canceled and
  stays.

**What stands against it.**

- **An app that doesn't act makes nothing**: Paused, held, Archived, or in a workspace on hold, suspended or waiting to be
  deleted. Nor does a call that only reads.
- **A thing that became confidential** (ADR 0190) is closed to the app, as a post's thread is: a file on a message of such a
  thread, and a file or a task whose own conversation is one.
- **Its words pass the check of the app's accounts first**, as a post's do.
- **An agent reads it as the app's outside text**, and what it learns in a turn that read it is untrusted.
- **At most 60 of these changes a minute and 2,000 things made a day**, counted for the three together (ADR 0413).
- **The app's page may show the name of what it made** only while that name is the app's own. Once a person calls it
  otherwise, the app learns nothing of it.

## Decided as a second brain was built on it

`docs/examples/second-brain` is an app written only with what the Building guide teaches. It writes up two channels at night
and answers people's questions from them. `docs/examples/whatsapp-inbox` gives a customer's messages to an agent, whose draft
a person sends. The first is held by `packages/engine/test/second-brain{,-built}.test.ts` and the second by
`whatsapp-drafts.test.ts`. These are recommendations, still to be confirmed.

- **Neither needed anything new of the platform.** What was missing was in the guide, and is there now: what was made of a
  message goes when the message does, a thread that turns confidential is told by `changes` alone, `canSee` throws for a
  channel that turned private, a Step doesn't ask `changes`, a statement takes no named arguments, a page of long messages
  doesn't fit one, a brief is cut after it is laid out, and an agent's answer is read in the execution.
- **What the brain makes comes of one place each.** A note is of one channel, so who may see it is who may see that channel,
  asked at every read. An answer may rest on several, and shows while its asker may see all of them.
- **An answer isn't made of a Lent view.** What a person sees is searched live beside the answer and kept nowhere: the agent
  that answers may be read by others than that person.
- **The agent's draft reaches the composer and no further.** The tool that sends an answer asks a person when an agent calls
  it, and the ones that ask for a draft aren't offered to agents.
- **Still open: the platform keeps an Assignment's words longer than the app does.** The brief, the answer and the agent's
  conversation stay after an app forgot what they were made of, and the app's owner reads the answer in Activity for 30 days,
  also of a channel they can't read. Clearing the brief and the answer once the execution took it, and showing a Step's
  result of an Assignment to the person behind the execution alone, is what we recommend.
- **Still open: a Need that is given another channel answers for it at once.** `canSee` says who may read the new channel
  while the app still holds what came of the old one, until it hears of the change, seconds later. The app can't tell the two
  apart. Holding the app's calls that ask about that Need until `on.takenBack` ran is what we recommend.
- **Still open: a Need can't be optional.** A Version that adds one waits for its request, so an inbox that works today
  can't go on without an agent until somebody picks one.
