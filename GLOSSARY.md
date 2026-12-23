# agentes.chat

A workspace where people and AI agents work together. This glossary fixes the words whose meaning is easy to confuse.

## Language

### The kinds of app

**Workspace app**:
An app a workspace's agents build, that lives in that workspace and that its people use from the sidebar. One with only tools and an account plays the part of a **Connector** an agent made.
_Avoid_: Custom app, mini app, executor app

**Reach**:
Everything a **Workspace app** touches beyond its owner: who can use it, the accounts it holds, the outside hosts it calls, the agents that get its tools, where it posts and what of the workspace it reads. A person approves each widening of it; an agent never does.
_Avoid_: Permissions (people's keys), scopes (agents' grants), access

**Lent view**:
What a person lets a **Workspace app** read of the workspace in their name: what they themselves can see, short of direct conversations. It is theirs to take back, and it only reads.
_Avoid_: Access, permissions, impersonation, delegation

**Draft**:
A **Workspace app** whose audience is its owner alone. It may already hold approved accounts; it stops being a draft when its **Reach** takes in anyone else.
_Avoid_: Unpublished app, private app

**Paused**:
The state of a **Workspace app** that does nothing by itself and answers only people's reads. Its owner, a person who manages apps, or the platform for a listed reason sets it; a workspace on hold has every app paused.
_Avoid_: Held, stopped, Halted, suspended

**Archived**:
The state of a **Workspace app** that is stopped and hidden with its data kept, until someone restores it or deletes it.
_Avoid_: Deleted, disabled

**App hold**:
The operator's stop on one **Workspace app**, which nobody in the workspace can lift. Nothing of the app runs or shows; people read it as "Paused by agentes.chat".
_Avoid_: Pause, suspension

**App files**:
The files a **Workspace app** keeps in a store of its own, apart from the Drive. Each is named by a path the app chooses, and a person opens one only through the app.
_Avoid_: Attachments, Drive files, uploads, blobs

**Guard**:
A limit that nobody sets and that is the same on every server (a size, a time, a count, a rate). It may count one **Workspace app**, all of a workspace's apps, or all of the server's.
_Avoid_: Quota, cap, setting

**Instance setting**:
A limit sized to the machine a server runs on, the same for every workspace on it.
_Avoid_: Guard, workspace limit

**Workspace limit**:
A limit on a whole workspace that the operator sets for it. A workspace with none set has none.
_Avoid_: Quota, plan limit, Guard

**Durable execution**:
A piece of a **Workspace app**'s work that the platform carries through restarts, retries and waits. What it stands for in an app, and what the app calls it, is the app's own.
_Avoid_: Run (an agent's turn of work), process run, workflow, case

**Durable function**:
The function in a **Workspace app**'s code that a **Durable execution** is one call of. It is made of **Steps**.
_Avoid_: Workflow, job, process

**Step**:
A named part of a **Durable function** whose result the platform records, so that it is not done again once it has succeeded.
_Avoid_: Task (a piece of an agent's work), activity, action

**Halted**:
The state of a **Durable execution** that stopped at a **Step** which kept failing, of a call an **App webhook** kept whose handler kept failing, or of a **Listener** that kept ending. It waits for a person to retry or to cancel or discard it, and never goes on by itself. A halted **Listener** is started again by a person, or when a new **Version** goes live.
_Avoid_: Failed (an ending), held (a workspace's standing, a run with no room), stuck (a run going in circles), stopped (a task a person stopped), stalled

**Assignment**:
A piece of work a **Workspace app** gives an agent, with a brief, answered once. The agent's only output is its answer.
_Avoid_: Hand-off (a routine's report), consultation (one agent asking another), task (any piece of an agent's work), prompt

**Listener**:
A function of a **Workspace app** that the platform keeps running so it can hold a connection to an outside service open. The app runs it once, or once for each key it names (a phone number, a mailbox). Only one copy runs for a key at a time, it is started again when it ends, and only the live **Version**'s runs.
_Avoid_: Daemon, worker, service, background process, socket

**App sandbox**:
The place a **Workspace app**'s code runs: apart from the server, holding none of its secrets, and reaching the outside world and the workspace only by asking the server.
_Avoid_: Runtime, runner, worker, container, executor

**Version**:
One immutable build of a **Workspace app**'s source. An app has one live Version at a time.
_Avoid_: Release, deploy, revision, build

**Authoring package**:
What a **Workspace app**'s code imports and is written against. Each built **Version** carries its own copy and speaks a numbered protocol to the server.
_Avoid_: SDK, framework, runtime

**Declaration**:
What a **Version** says it has and needs, recorded when it is built and never read again from running code.
_Avoid_: Manifest, requirements, config

**Need**:
A named thing of the workspace that a **Workspace app**'s source asks for. A person binds it to a real agent, channel, place or account.
_Avoid_: Slot, binding, dependency (an npm package)

**App package**:
A **Workspace app**'s source as a file, to import into another workspace or server. It holds no data, no secrets and no **Reach**.
_Avoid_: Package alone (a team installed from one file), bundle (a migration's file, a build's output), export, archive

**App skill**:
A skill written in a **Workspace app**'s source that tells agents how to use the app's tools. An agent has it while it has one of the app's tools, and it changes only with a new **Version**.
_Avoid_: Skill alone (the workspace's own, which people and agents edit), instructions, notes

**Building guide**:
The skill that comes with agentes.chat and teaches an agent to build a **Workspace app**. It belongs to the server, not to a workspace, and nobody edits it.
_Avoid_: App skill (an app's own), manual, authoring docs

**App conversation**:
The conversation a **Workspace app** owns, where its owner and the people who may have it changed ask its builder for changes. The builder is the agent that last built the app.
_Avoid_: App channel, feedback thread, file conversation (a live file's)

**App account**:
The credentials for one outside service that a **Workspace app** uses, kept by the platform for that app alone. It is the workspace's, or one person's own that they lend. Where the app's own code makes and holds the sign-in (a paired device), the platform keeps the account's record and state, and the app keeps the secret.
_Avoid_: Connection (a connector's), credential (an AI provider's key), Vault item

**Sign-in client**:
What an outside service knows a workspace by when someone signs in there for a **Workspace app**. It is the workspace's for that service, or one app's alone.
_Avoid_: OAuth app, own OAuth app (a connector's), **Integration app**, client (alone)

**Stand-in**:
What a **Workspace app**'s code holds in place of a secret. The server swaps it for the real value only on the way out to that **App account**'s hosts.
_Avoid_: Handle (the name that prefixes an app's tools), token, placeholder

**App webhook**:
A public address of a **Workspace app** that an outside service calls. The platform checks and keeps a call before the app's code handles it.
_Avoid_: Hook (a routine's), callback, endpoint

**App database**:
The tables a **Workspace app** defines and its code reads and writes. One per app, shared by everyone who uses the app and open to no other app.
_Avoid_: Store (an "app store" is a catalog of apps), storage (files and bytes), schema

**Test run**:
A run of one named **Version**'s code that a builder starts by hand to try it: a tool, a handler, a **Listener** or a page. Nothing starts one by itself. On the live Version it is simply using the app.
_Avoid_: Preview, dry run, staging, sandbox run

**Test database**:
The empty **App database** a **Test run** of a **Version** that is not live works on, so a test never touches the app's real data.
_Avoid_: Staging, sandbox (the place code runs), scratch store

**App migration**:
One numbered change to the shape of an **App database**, written in the app's source and applied when a **Version** goes live. It only goes forward.
_Avoid_: Migration alone (the server's own), schema change

**Visit**:
One session in which a **Workspace app**'s code drives a browser on a connected computer, with no model deciding. It can be handed to an agent or a person and taken back.
_Avoid_: Session (a sign-in), browser run, scrape, automation

**Integration app**:
An outside program that posts and reads messages in the channels it was given, with a token of its own.
_Avoid_: Bot, workspace app

**Connected AI app**:
A person's own AI program (Claude, ChatGPT, Cursor) signed in to the workspace to use it on their behalf.
_Avoid_: Client app, integration

**Person's own apps**:
The desktop programs on a person's connected computer that an agent may drive for them.
_Avoid_: Desktop apps, local apps

**Connector**:
An outside service a person connected to the workspace once, whose tools each agent gets a subset of.
_Avoid_: App, integration

**Plugin**:
A program or bot installed on one agent's computer from the connectors store.
_Avoid_: Extension, workspace app

### An app's pages

**Bridge**:
The messages between a Workspace app's page and the product around it. A page reaches its app's tools, and nothing else, through it.
_Avoid_: API, SDK

**Watch**:
A read a page asks the platform to keep fresh: it runs again whenever the app's data or the state of one of its **Durable executions** changes, and the page hears the answer only when it differs.
_Avoid_: subscription, live query, polling

**App kit**:
What the platform puts in every app's page before the app's own code: the product's look, a chosen set of components drawn by the product's own, and the Bridge. An app never carries a copy.
_Avoid_: design system (the product's whole kit, of which a page gets a part), SDK
