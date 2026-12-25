---
name: building-workspace-apps
description: How to write a Workspace app on agentes.chat and change it later. Read it before create_app or change_app.
---
A Workspace app is a small tool a workspace has for itself, written by you for the person who asked. Its code lives on
the server, not on your computer: you read it with `read_app` and change it with `change_app`, and the server builds it.

## Before you write

1. Know what the person wants the app to do for them, who will use it and in which language. Ask one short question
   where the answer changes what you build. Otherwise decide, and say what you decided.
2. Look for a skill of this workspace about its apps (a name like `app-rules`) and load it too. Where it and this guide
   disagree on taste, it wins.
3. Read the types. `read_app` with no app lists them. `@agenteschat/app/types.ts` and `@agenteschat/app/index.ts` are
   what `index.ts` is written against, and `@agenteschat/app-kit/…` what a page is. They are the contract. This guide
   doesn't repeat them, and what you remember of other frameworks is not in them.
4. Before the app brings an npm package or imports one of Node's modules, read `what-code-runs-on.md`. The code doesn't
   run on Node: some packages build and then fail in use, and that topic says which, and what to do instead.

## What the server does for an app today

The types show the whole product. This server serves a part of it so far:

- It checks an app, builds it and keeps every Version. The app's owner and whoever it is shared with can open its page,
  on the web and on the phone, and the page calls the app's tools as them. For anyone else the app isn't there.
- A Draft's new Version is live as soon as it is built. Once an app is shared, its new Version waits for the owner, or
  someone who manages apps, to make it live. They can also let new ones go live by themselves (`versions.md`).
- An app is shared, and its tools are offered to agents, once a person who manages the workspace's apps approves it.
  `share_app` prepares that request, and only when the owner asks you to.
- An agent calls the app's tools once they are offered and the agent was given them. You can't do either, and building
  an app doesn't give you its tools (`tools.md`).
- An app's tools are given `ctx.caller`, `ctx.signal`, `ctx.tools`, `ctx.sql`, `ctx.durable`, `ctx.accounts`,
  `ctx.notifications`, `ctx.webhooks`, `ctx.listeners`, `ctx.files`, `ctx.makes`, `ctx.needs` and `ctx.workspace`. What
  it has to remember goes in tables of its own, which its migrations make (`data.md`). Work that waits, repeats or takes
  longer than a call goes in a Durable function (`durable.md`).
- With `fetch` an app calls the outside hosts it declares, once a person approved them. A Version that declares a new one is
  kept and waits for that (`outside.md`).
- It signs in to a service with an account it declares, whose password or key a person fills in, or that a person connects
  by signing in at the service. The code never sees the secret, unless the app has to sign in by itself, as with a phone
  paired by a code. One is shared by the workspace, or each person's own (`accounts.md`).
- `ctx.notifications` tells people in their inbox what waits on them or what happened (`notifications.md`).
- An app with tools, an account and no page is a connector to a service that nothing else connects (`connector.md`).
- An outside service calls the app at an App webhook's address, once a person approved it. The server checks who calls,
  keeps the call and has the app handle it (`webhooks.md`).
- The app's code runs by itself at the times its source says, with nobody there (`schedules.md`).
- A Listener is code the server keeps running, to stay connected to a service, once a person let it (`listeners.md`).
- `ctx.files` keeps files far larger than the app's memory: it takes them from a service, makes a zip of them and sends
  them on. A page shows them small, opens them in the product's viewer and takes new ones from people. It
  plays and takes recordings too, and `ctx.files.words` tells what one says (`files.md`).
- With `ctx.needs` and `ctx.workspace` it reads the channels, folders, wiki and tasks a person gave it, and searches only
  those (`places.md`). Its code runs when somebody writes in one of those channels, and when a place is taken back
  (`messages.md`). A person who uses it may also let it read what they see themselves, in their name (`views.md`).
- It posts in the channels a person gave it for that, as itself, with files and a button to its page. It changes and
  deletes its own posts, and hears what is answered under them (`posts.md`).
- It gives an agent of the workspace a brief and gets one answer back, once a person picked the agent and whoever manages it
  switched the app on (`agents.md`).
- `ctx.makes` puts files in the Drive, writes wiki pages and gives people tasks, under the app's name, each once a person
  approved it. It changes and deletes only what it made (`makes.md`).
- `ctx.openSocket` opens a WebSocket to a host the app declares, while the code that opened it runs (`outside.md`).
- A Version that declares `need.person`, `need.browser` or `need.directory`, or a kind of account that `accounts.md` says
  can't be connected yet, is kept and does not go live: nobody can be asked for those yet.

Tell the person plainly when what they ask for needs one of these. Never write a stand-in that looks as if it worked.

## How to work

1. `create_app` with a name people will read. It makes an empty Draft that only the person who asked can use. One person
   has at most 5 Drafts, so change the one they have when they mean that one.
2. `change_app` with every file of the first Version in one call, and no `base_version`. One call is one build.
3. Read what comes back. A failed build means nothing was kept: mend what it names and send the call again. Failed
   migrations mean the Version is kept and not live, and the answer says whether to mend the file or to try again as it
   is. A report means the Version is kept, with its number, and says whether it is live.
4. Try it with `test_app` before you say that it works. Calls to outside services are real even in a test, so read
   `testing.md` first.
5. For a later change, `read_app` the files you will touch, then send only what changes, with `base_version` set to the
   Version you read. `replace` takes a text that is in the file exactly once, so give enough of what is around it.
6. `share_app` when its owner asks for it to be shared: name only whom they named, and `edit` only for someone who should
   have the app changed too. It opens nothing by itself, so don't say the app is shared. Say that it was asked.
7. When the base is stale, someone changed the app since you read it. Read the newest Version and make the change there.
   Never send your old files over it.
8. `publish_app` when the person asks for a Version that isn't live, or to go back to an older one. Read `versions.md`
   first.

Start with the smallest app that does the one thing asked. Add to it when the person asks for more.

## What people read

- Write every word people read in the language of the person who asked, unless they say otherwise: the app's name, its
  description, titles, labels, errors, and the `message` of each change. There is no translation later.
- `language` in `defineApp` names that language (`"en"`, `"pt-BR"`). It is required.
- Use the words the person uses for their own things. Short sentences, and buttons that start with a verb.
- `message` is read in the app's list of Versions: what changes for the people who use the app, not what you edited.

## Rules that hold everywhere

- Never put a password, a key or a token in the source, and never ask for one in the chat. A build refuses what looks like
  one. What the app signs in with is an account (`accounts.md`).
- Never invent data for a real app to show. An empty app says what will be there.
- Tell the person what you built and what it can't do yet, in their words. The card on your reply already says whether
  the app is live and who can use it, so don't repeat that. Where a tool's answer says that no card shows, say both.

## Topics

Each is a file beside this one, listed under this text. Read one with `read_skill_file` when you come to it.
