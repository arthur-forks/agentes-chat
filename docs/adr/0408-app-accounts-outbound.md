# 0408. App accounts and outbound calls: code holds a Stand-in, and the server adds the secret on the way out

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Reach and `manage_apps`), ADR 0402 (the App sandbox has no internet sockets), ADR 0403 (Needs
  and the Declaration), ADR 0007 (sealed values), ADR 0016 and ADR 0099 (Connectors' sign-in, their accounts and the
  renewal lease), ADR 0144 (the Vault), ADR 0019 and ADR 0210 (the outbound guard and the operator's allow-lists),
  ADR 0237 (the lent-internet relay, whose two marks the socket relay starts from), ADR 0194 (registered hosts),
  ADR 0060 (native mode)
- Code: §4, §5, §6, §9 and §10 are written, with the first four rows and the last two of §12, and of §1 to §3 and §7 the account the
  workspace shares (`scope: "app"`) and each person's own (`scope: "person"`), whose fields a person types
  (`secrets(...)`) or that they sign in to (`oauth2(...)`), and §8, below. How a host is written is `packages/adapters/src/app-sandbox/hosts.ts`, read as the Version is built. The way out is
  `packages/engine/src/workspace-apps/outbound.ts` (`createAppOutbound`, behind `answerApp` in `ask.ts`), over the hosts
  of `hosts.ts` beside it (table `workspace_app_hosts`; `letOut`: declared by the Version that runs and approved, both)
  and `publicHttpsFetch`. What was called is kept in `workspace_app_outside_calls`: the host, the method, the status, the
  bytes, the time and the Step, never the rest of the address, a header or a body. A host and "any public site" are the
  kinds `host` and `web` of `reach.ts` (ADR 0401). Which of them a Version adds or drops is a line of what changes in it
  (`compare.ts`), and which still wait is `waitsFor` in `versions.ts` (ADR 0403 §6). The Building guide's topic is `packages/app/skills/outside.md`. Tests:
  engine `workspace-app-outbound.test.ts` and `net-guard.test.ts`.
- Code of the accounts: `packages/engine/src/workspace-apps/accounts/`. What a person approved of one is
  `workspace_app_account_reach` (`approved.ts`, the kind `account` of `reach.ts`), and what somebody connected is
  `workspace_app_accounts` with a row a field in `workspace_app_account_fields`, sealed, or a pointer at a Vault item
  (`connect.ts`: who may, the check call, and `over`, the connection the person saw, so that of two people at once the
  second is told). A running call gets them through `service.ts`, the Stand-ins and the mask are `stand-ins.ts`, put in and
  taken out in `outbound.ts`, and why one needs reconnecting is `state.ts` (`ACCOUNT_BREAKS`), told by `tell.ts` (notice
  `workspace_app_account`). `keep.ts` looks every minute for an item lost by a way that tells nobody, and as the server
  starts for values that no longer open. In the app's process `ctx.accounts` is `packages/app/src/accounts.ts`. Routes
  `apps/server/src/routes/app/workspace-app-accounts.ts`; what both apps say `packages/client/src/lib/workspace-app-accounts.ts`;
  the dialog on the web `components/workspace-app/ConnectAccount.tsx`, on the phone `features/workspace-apps/ConnectAccount.tsx`,
  opened from the manage page's Reach tab, the card in the chat, the app's page and, once approved, the request. The Building
  guide's topic is `packages/app/skills/accounts.md`. Tests: engine `workspace-app-accounts.test.ts` and `workspace-app-outbound.test.ts`, one contract for
  the fake and the service `packages/adapters/test/app-build-contract.ts`, web and phone `workspace-app-accounts.test.tsx`.
- Code of the sign-ins (§6): `packages/engine/src/workspace-apps/sign-in/`. A Sign-in client is a row of
  `workspace_app_sign_in_clients` (`clients.ts`: pasted, listed, replaced, removed, with `stopAccountsOf`), found by
  `clientFor` over the exact addresses (`service.ts`: `isFor`), or one an app registers (`register.ts`). Going to the service
  and coming back is `flow.ts` over `workspace_app_sign_in_states`: `startAppSignIn`, `arriveAppSignIn` (the return address,
  which trades nothing by itself), `finishAppSignIn` and `appSignInOutcome`, read by the person who started it alone. A renewal
  is `renew.ts`, under the lease of `connectors/lease.ts`, where a request needs the token; what an account signed in with
  is `workspace_app_account_sign_ins`. Every request to a service is `wire.ts`. Routes
  `apps/server/src/routes/app/workspace-app-sign-in.ts`; what both apps say `packages/client/src/lib/workspace-app-sign-in.ts`;
  web `components/workspace-app/{SignInAccount,SignInClientForm,SignInClients,SignInReturn}.tsx`, phone
  `features/workspace-apps/{SignInAccount,SignInClients}.tsx`, where one is read and removed and none is pasted. Tests:
  `workspace-app-sign-in.test.ts` of the engine and of the server, against a stand-in service, and `.test.tsx` of the web
  and of the phone.
- Code of the Connector an agent made (§11): it is an app like any other, so what is of its own is where it shows and how
  an agent comes to make one. "Made in this workspace" lists what a person looks after (`managedApps` in
  `packages/engine/src/workspace-apps/managed.ts`) and, to whoever may only use them, the apps without a page
  (`usableConnectors`, behind `GET …/workspace-app-connectors`), on the web `components/workspace-app/AppsMadeHere.tsx` and
  on the phone `features/workspace-apps/AppTools.tsx`. The whole row is the way to its manage page, and a row that opens
  nothing is what the others read. An app with a page is on its people's own list, so somebody who may only use it isn't
  told of it here a second time. A new agent's setup gives its tools with the control of a Connector
  (`appsForAgents` in `packages/engine/src/access.ts`, behind `GET …/workspace-app-offers`), and gives none until a person says so.
  An agent that looks for a service is told by `offer_connect_app` and `find_tools`, in this order (`connector.ts`,
  `tools/directory.ts`): a Connector, one made here already that the person who asked may use, one that the agent makes
  where it may build apps, else who may.
  The Building guide's topic is `packages/app/skills/connector.md`. Tests: engine `workspace-app-connector.test.ts`, the whole
  way over the fakes, web and phone in the tests of the tools, the Reach request and a new agent.
- Code of a person's own account (§1, §7): the same rows of `workspace_app_accounts`, with whose it is
  (`person_user_id`), the level (`away`) and the hosts they agreed to (`agreed_hosts`). Whose a call may use is
  `packages/engine/src/workspace-apps/accounts/own.ts`: `presentIn` says who is behind a call, `whoseOwn` whose account
  `get` means, `isLentNowSql` whether the app may be lent it now, asked again as each secret goes out and every second of a
  call that runs. Lending it otherwise and taking it back are `lendOwnAccount` and `takeBackOwnAccount` in `connect.ts`,
  what was asked of a person and answered table `workspace_app_lending`, and what ends it `dropOwn` (a member who leaves,
  from `organizations.ts`; an app that closed to them, `settleOwn`; an approval taken back). The card, the strip and the
  person's own settings are ADR 0409 §8's. Tests: engine `workspace-app-own-accounts.test.ts`.
- As built, of a person's own account: "while I use it" is a call from a page they look at or through an agent that works
  for them, and nothing else, so a Step isn't one, also when they started its execution. A call with a person behind it
  gets that person's account and no other, and one that names somebody else is refused. An account not lent, not for this,
  or not any more is refused with `not_lent`, whose `reason` is `account`, and no refusal says which of the three it was. Whoever looks
  after the app isn't shown who lent what, and is told only that each person connects their own: the audit log alone says it
  (ADR 0414 §12). An account whose own
  Vault item is lost asks its person alone to reconnect. An account that stopped being open to its person is removed, not
  kept for when it opens again: the app then asks anew. An Archived app keeps what it was lent, and uses none of it.
  One the workspace shares and one of each person's own, by one name, are two: approving the first approves nothing of the
  second (`workspace_app_account_reach.own`), a Version that turns one into the other shows one gone and one new, and
  both stay approved, so that going back asks for nothing. An account that is taken back or lent for less while a call
  holds its Stand-in goes nowhere in that call: the next request with it is refused, not sent with the Stand-in in it.
  Under a hold (ADR 0414 §2) a person may lend it for less or take it back, and nothing more. A field's label is the app's
  own words, so a sentence of ours quotes it, on one line and cut (`fieldsSaid`).
- As built, of §6: the authorization address is compared without its query and the token address letter by letter, and a
  source that names a discovery address finds no client saved with none. A pasted client's id is worked out from the
  workspace, the app where it is one app's alone, and the service. So the form shows its return address before anything
  is saved, and the address is the same after a removal. When a service refuses a registered client, every account it
  signed in needs reconnecting. When it refuses a pasted one, only the account that met the refusal does, since whoever
  pasted it can put a wrong secret right. A token whose answer names no end is
  renewed after an hour where there is something to renew it with. Between the service's answer and its save a server that is killed
  at once can still lose a renewed token: the save is tried again for as long as the lease lasts, a server that stops waits
  for it, and the token before is tried once more afterwards. Opening the return address twice shows the person who
  started it how it ended, and trades nothing again. A registration isn't in the audit log: the sign-in's account is. A
  registered client can be removed as a pasted one can, and never changed. What an operator opened of their own network
  (`OUTBOUND_ALLOW_*`) is reached at the hosts of the authorization and the token address, which a person approved: a
  discovery or a registration address elsewhere has to be on the internet. A renewal refused for a client whose secret was
  saved anew meanwhile breaks nothing, and is tried with the new one. A sign-in begun on a registered host
  comes back to `PUBLIC_URL`, as a Connector's does (ADR 0194).
- As built: a mask has no limit of size in an answer, which is read as it passes, and a value of under 6 characters isn't
  masked, being in too much that isn't it. A Stand-in in a body of over 1 MiB goes out as it is. A readable secret can't
  point at a Vault item, whose value never reaches an app's code (ADR 0144, addendum of 2026-12-21, 5). Replacing an
  account keeps its Stand-ins, so a call under way goes on, while one disconnected, taken back or without its Vault item
  cuts what is out with it. The accounts are looked at once more after a body is read, right before the secret goes in.
  What a call writes down is masked with every secret opened for it, whatever became of the account meanwhile. The fields
  show in the order the app declares them, kept beside them as `order`: nothing in source names a group yet. An item of
  the team's that somebody pointed at before they left stays in use, also when it is shared with fewer people later:
  whoever manages it reads the app on its list, and who picked it there, and takes it off.
- Code of the sockets (§9, §10): `packages/engine/src/workspace-apps/sockets/`. `dial.ts` is the one that dials, over the
  same guard and Stand-ins as a request (`outbound.ts`), `relay.ts` joins the two ends and holds the list of closings
  (`CLOSINGS`), `room.ts` counts what is open and held for an app, a copy, a workspace and in all, and says who waits,
  `records.ts` writes `workspace_app_sockets` (host, times, messages and bytes, code, reason and who closed it) and
  `read.ts` reads it for a person. `outbound.sockets` is the way in, with `numbers()` and `orgs()` for the operator's
  reads and `stop()` as the server ends (`apps/server/src/start.ts`). The app's side is `packages/app/src/sockets.js`
  over `packages/adapters/src/app-sandbox/{pass,socket,socket-listener}.ts`. Route
  `apps/server/src/routes/app/workspace-app-sockets.ts`; words `packages/client/src/lib/workspace-app-sockets.ts`; the
  list "Connections" on the Activity tab, a key's page and a Step is `components/workspace-app/Connections.tsx` on the
  web and `features/workspace-apps/Connections.tsx` on the phone. The Building guide's: `outside.md` and `listeners.md`.
  Tests: engine `workspace-app-sockets.test.ts`, one contract for the fake and the service
  `packages/adapters/test/app-socket-contract.ts`, the whole way on the real App sandbox
  `apps/server/test/app-sandbox/sockets.test.ts` (`scripts/app-sandbox-test.sh sockets 2g`).
- As built, of the sockets: every `new WebSocket` goes through the opener, also one without headers. So its refusals are
  typed, and `send` throws `message_too_large` there too, which §9 promises only of one with headers. Two words are
  beside §10's: `broken`, a service that sent what no WebSocket may (the app reads 1006), and `server_ended`, written by
  another server of one that was gone with its sockets. A socket is refused to code that may only read, as any request
  but a `GET` is, unless its host was approved to be sent to by reads (`postReads`, §4): what a socket sends can't be
  told from a read. The limits on open sockets are counted in each server process, as a request's 100 are, a dial counts
  from its start, and one that is refused leaves no line but the refusal's count. A secret is put in at the handshake
  alone, and what a service says over the socket afterwards isn't masked. A header's letters past ASCII go out as UTF-8
  there, and as Latin-1 with a request. A socket that closed makes room for its app and its copy at once, and for its
  workspace once the service has let go of it too: what it still holds counts meanwhile, so opening and closing again
  and again gets nobody more than the limits. While a workspace is past its sum the answer to a close isn't read either,
  and the socket is cut at the end of its time. While a workspace is past its sum, one of its unfinished messages at a
  time is still read to its end, or two that wait for each other would hold it for good: a service that never finishes
  can keep that workspace's own sockets waiting until that one closes, and nobody else's. The sum counts what the
  server's process holds, and not the few MB the kernel keeps of each connection. TLS ends at a connection of the
  server's own, and Bun's `ws` speaks over a door on this computer that opens once for it: `ws` is given no address, so
  nothing but the guard decides where a socket goes.
- Code of an account the app holds itself (§8): `packages/engine/src/workspace-apps/accounts/held.ts` is what the app's
  code says of it (`connected`, `needsReconnect`, `list`, `remove`; the key of one of a collection is a column of
  `workspace_app_accounts`), reached as every other question about accounts through `ask.ts` and `service.ts` there. Who
  connected one is the person behind the call, or of a Listener's copy whoever started its key
  (`workspace_app_listeners.started_by_user_id`), and that is who `tell.ts` tells. Its approval is a word of its own on the
  request, and an account that turns `held` is asked for again. Nobody fills one in: `workspace_app.account_on_page`, and
  Connect opens the app at the definition's `reconnectAt`, on the web `apps/web/src/hooks/useOpenAppPage.ts`. A collection's
  accounts are listed, searched and disconnected by key on a page of their own, `AccountKeysPage.tsx` on the web and
  `AccountKeys.tsx` on the phone. An `onChange` of any kind of
  account is `packages/engine/src/workspace-apps/account-changes/`: a change is noted in the transaction that makes it
  (`noteChange` in `state.ts`, table `workspace_app_account_changes`), told by the job of `line.ts` and `run.ts` with the
  tries of a webhook's kept call, and once Halted decided on by a person (`decide.ts`, `halted.ts`). A deleted app's is told
  by `deletion/log-out.ts` (ADR 0414 §6). The Building guide's example, in `packages/app/skills/accounts.md`, is an app that
  pairs phones, and the tests run it as it is written there: engine `workspace-app-held-accounts.test.ts`,
  `workspace-app-account-{collection,changes}.test.ts` and `building-guide.test.ts`, server, client, web and phone
  `workspace-app-held-accounts.test.*`, its page `packages/app-kit-runtime/test/phones-page.test.tsx`.
- As built, of what an app is told: at least once, one after another for each account, and a change that failed is told no
  more once another became of the same account, which is the one to act on. People see an account gone the moment they
  disconnect it, whatever the service answers, and what the code never took waits on the Activity tab. While the app is
  Paused or Archived its changes wait. Once a person takes the account's approval back, its hosts are closed to the app too,
  so a log-out then fails and waits for a person, who is told that the sign-in may stay listed at the service.
- Code of a certificate (§5): `openssl.ts` beside the accounts is the one place that runs the program, over pipes, four
  at once and one of each workspace. `certificates.ts` opens a file, seals what is kept of it, reads what may be shown
  and signs. What is shown is in the field's row (`certificate`), which `form` gives to whoever may connect the account
  and to nobody else. `presenting` in `outbound.ts` picks which certificate a call shows: of the accounts with one that
  name the host, the one whose Stand-in the request holds, else the ones this call got, else the only one there is. Of
  several left it is refused with `not_bound` (reason `several_certificates`), for none is better than somebody else's.
  Of two certificates in one account the first declared is shown. A signature is refused with `not_bound` once the
  account holds another certificate than its code got. Each such call has a connection of its own, so none is ever used
  by another. Past its last day an account is broken for `expired`, settled by the workers' minute
  (`settleCertificates`) and told as any other break. The image names both packages, and a server without the program,
  or without its older algorithms where a file needs them, says so. Tests: engine `certificates.test.ts` (each packing,
  each refusal and each scheme, checked by `openssl` itself; its files are made as it runs) and
  `workspace-app-certificates.test.ts` (calls, redirects, a renegotiation, a WebSocket, signing), and
  `workspace-app-certificates.test.ts` of the server; client, web and phone with the other accounts'.
- Code of a collection that people fill in (§7): the same rows, each with its `key`. Whatever connects, reads or lets go of one
  names it (`AccountGiven.key`, `appAccountOfKey` in `connect.ts`), a call opens only the ones it asks for or whose
  Stand-in it sends (`of` in `service.ts`), and its page is the one of the keys an app holds itself, `AccountKeysPage.tsx` and
  `AccountKeys.tsx`. "Add several" is `several-csv.ts`, which reads the file, and `several.ts`, which goes through its rows
  (`beginSeveral`), beside the accounts; the route is `apps/server/src/routes/app/workspace-app-accounts-several.ts`, what the
  dialog says `packages/client/src/lib/workspace-app-accounts-several.ts`, the dialog `components/workspace-app/AddSeveral.tsx`.
  Tests: engine `workspace-app-account-keys.test.ts` and `workspace-app-accounts-several.test.ts`, on a real PostgreSQL
  `app-database/accounts.test.ts`, server and web `workspace-app-accounts-several.test.*`, phone
  `workspace-app-accounts-many.test.tsx`.
- As built, of "Add several": the files come in one request, are read in the server's memory and are in no job, store or log,
  so whoever closes the page stops it, and the dialog says so. It answers a line a row as each is done, with the row, its
  key and the reason, and never a value. Columns may stand in any order, between commas, semicolons or tabs, in UTF-8 or
  UTF-16. A file that can be read in two ways is refused whole, before any row is tried: another encoding, an open quote, a
  column that is unknown, missing or there twice. Two rows of one key are both refused, as nobody can say which was meant,
  and a cell that looks like a formula is the text it is.
  A key the collection has is told first, whatever else its row lacks, so a file sent again needs no certificate of it. Certificates are chosen beside the file, each one by its name: there
  is no zip and no path. Eight rows are tried at once and kept in the file's order. One nobody
  answered, the App sandbox without room or a service that takes no connection, is tried twice more. One whose check took too
  long isn't. After ten in a row without an answer the rest isn't tried. A check's requests count with the app's own
  (§4), so where the minute's are used up a row waits for the next one, ten minutes at most, and the app's other calls are
  refused meanwhile. What a check says against a row is told without the short values of it too. The same file again goes on where it stopped,
  since a key the collection has is left as it was. There is no "Connect without the check" for a file. Where the check
  can't run, as while the app is Paused, a row is kept unchecked as one typed by hand is, and the dialog counts those. A
  server's process goes through one file of a workspace at a time, and four in all. Each account is an audit entry of its own.
- Not written: a Version that declares an account of any other kind (`isServed` in `approved.ts`: `many` with `oauth2()`
  or of each person's own) is kept and can't go live; and everything of the other
  sections. A certificate packed anew for a Visit's browser (§5) is `packedFor` in `visits/certificates.ts` (ADR 0411 §9). Where
  the decision already names a place: `publicHostAddress` in `packages/engine/src/net-guard.ts`, the envelope encryption in
  `packages/engine/src/crypto.ts`, the Vault's
  access and uses in `packages/engine/src/vault/` (`vault_uses`), and the credential masking (`redactCredentials`).

## Context

A Workspace app is of little use if it cannot reach the services a team already uses. An inbox for a WhatsApp number
holds a token, or a socket that stays open for hours on ports 443 and 5222. A regulatory process holds hundreds of
secrets grouped by its own records, one set per client, some of them certificate files (the A1 `.pfx` of Brazilian
portals), and signs documents with them. A second brain reads a person's own calendar while that person is away.

An app's code runs in the App sandbox, which has no internet sockets and holds none of the server's secrets (ADR
0402). So every outside call already passes through the server, whole. What the server does with it is this ADR.

The server has the parts. Connector connections are sealed with envelope encryption, one for the team and one per
person, renewed under a lease, and a person's are revoked when they leave (ADR 0016, ADR 0099). The outbound guard
refuses private addresses, pins the address it checked and never follows a redirect (`net-guard.ts`). The Vault
holds logins and keys (ADR 0144). The git proxy already adds the workspace's token on the way out (ADR 0024). None
of them fits as it is: a connection is the workspace's and is granted to agents, a Vault item is used in an agent's
run, and the server makes no call with a client certificate and opens no outbound WebSocket today.

The questions are what holds an app's credentials, how a secret reaches code that an agent wrote, which hosts that
code may call, and what the server must newly do for certificates and sockets.

## Decision

### 1. An App account is a thing of its own

- An **App account** is the credentials for one outside service that a Workspace app uses, kept by the platform for
  that app alone. It is sealed with the envelope encryption Connectors use (ADR 0007) and carries `org_id`. It is
  not a connector connection and not a Vault item, and nothing in the Connectors' tables changes.
- **It is a Need, with a key of its own.** Source names it under `accounts` (ADR 0403), the build records it in the
  Declaration, and a person connects it to real credentials after its Reach is approved (§7). Source never holds a
  secret, and an App package carries the names of the accounts it needs, never an account.
- **Three ways to hold a credential.** `secrets(...)`: fields a person types. `oauth2(...)`: a sign-in at the service
  (§6). `held()`: a sign-in the app's own code makes and keeps (§8).
- **Two scopes.**
  - `app`: one account the workspace shares.
  - `person`: each person connects their own. It is used when that person is behind the call, or while they are away
    if they lent it at the "also when I'm away" level, and they can take it back.
- **Code never picks whose account by itself.** A person's own account resolves to whoever is behind the call. For
  away work the code names the person, and the platform checks what they lent.
- **`many`.** An account marked `many` is a collection keyed by the app's own key, such as one set of portal
  credentials per client. A person adds each one in a dialog the platform draws. Approving the collection once is
  the Reach, and covers every account added to it later.
- **Three states**: connected, not connected, and "needs reconnect".

The shape in source, in the Authoring package's names (ADR 0403):

```ts
accounts: {
  meta:   account({ scope: "app", hosts: ["graph.facebook.com"],
                    auth: secrets({ token: secret(), appSecret: secret({ readable: true }) }) }),
  drive:  account({ scope: "person", hosts: ["*.googleapis.com"],
                    auth: oauth2({ authorizationUrl: "…", tokenUrl: "…", scopes: ["…"], discoveryUrl: "…" }) }),
  portal: account({ scope: "app", many: true, hosts: ["portal.example.com"],
                    auth: secrets({ user: plain({ label: "User" }), password: secret(), cert: certificate() }),
                    check: async (ctx, key) => ({ as: "Client 7" }) }),
  phone:  account({ scope: "app", many: true, hosts: ["web.whatsapp.com"],
                    auth: held(), reconnectAt: "/numbers",
                    onChange: async (ctx, { key, state }) => { /* start or stop a Listener's key */ } }),
},
hosts: [
  "api.example.com",                                   // called with no credential
  { host: "search.example.com", postReads: true },     // its POST only reads
  publicWeb(),                                         // any public site, never with a credential
],
```

Code reads an account with `await ctx.accounts.<name>.get(key?)`, and away work with `get({ person })`. A `many`
account also has `list()` and `remove(key)`.

### 2. Fields, and a field that points at the Vault

- **A field is one of three kinds**: a secret, a plain value (a user name), or a certificate file with its password
  (§5). `get` returns plain values as they are, secrets as Stand-ins (§3) and a certificate as an object with `sign`
  and `read`.
- **A field can point at a Vault item** instead of holding a typed value. The account keeps a pointer and never a
  copy, so a change in the Vault is picked up.
  - Only someone who may use the item can point a field at it.
  - The item's access list then names the app, which fields point at it, who pointed them and when it was last
    used. Whoever manages the item can remove the app there. Nobody adds an app from that list.
  - Each use is recorded in the Vault's uses, naming the app and the host.
  - In the first version a field points only at an item the Vault keeps itself. An item in a connected password manager
    is read from there at each use, and 1Password limits those reads for the whole workspace (ADR 0144 §3).
  - An item that is deleted or no longer shared, or from whose list the app was removed, puts the account in
    "needs reconnect" at once, and whoever connected it is told.
  - Code never browses or searches the Vault. It reaches an item only through a field a person bound.
- This is the first time the server itself uses a Vault value. It stays under the same rules as a typed secret.
- A certificate cannot point at a Vault item in the first version: the Vault holds no files.

### 3. A secret reaches code as a Stand-in

- A **Stand-in** is what code holds in place of a secret. The server swaps it for the real value only in a request
  to that account's hosts: in the URL, in headers, and in JSON, form or text bodies up to 1 MiB, a starting value
  (ADR 0413). One mechanism covers a header token and a login form.
- **A field can be declared readable**: `plain()` for a user name, or `secret({ readable: true })` for a secret the
  code must compute with, such as an HMAC key. A readable secret is spelled out at approval as "this app can read
  this value itself".
- **A response that echoes a secret** has it replaced by its Stand-in, in headers and in JSON, form or text bodies
  up to 1 MiB.
- **Logs.** The platform's log of an outside call keeps host, method, status and duration, never a body or a header
  (ADR 0405). An app's own log lines go through the existing credential masking (`redactCredentials`), plus masking
  of the exact values of that app's secrets. So does what its code fails with, its own error codes included, and
  whatever else of its words the server keeps or shows of a Durable execution (ADR 0405 §6).
- **The limit, stated.** This is pattern-based and best effort. An encoded or re-shaped copy of a value is not
  caught, and a secret declared readable is in the app's hands.

### 4. Every host is declared, approved and guarded

- **The path.** Every `fetch` reaches the server whole (address, method, headers and body) with its call's ticket (ADR
  0402). The server checks the approved hosts, runs the outbound guard, swaps Stand-ins and sends the request. A body is
  passed on in pieces as it comes, never held whole. Raw TCP is refused.
- **Every host an app calls is declared and approved**, with or without a credential. This is stricter than binding
  only credentials to hosts.
- **What a host is**: an exact name, `name:port`, or `*.name` for one level. The port is 443 unless named. An IP
  address, and a `*.name` over a suffix that anyone can register a name under (`*.com`, `*.github.io`), don't build.
- **"Any public site"** can be declared, for an app that fetches links. It is approved in loud words, starts
  unticked on the request (ADR 0401), and no credential ever goes with it. It never reaches a private host, whatever the
  operator's allow-lists open, and a host the app also names is still asked for by its name.
- **The guard always applies.** A call goes through `publicHttpsFetch` as it is today: https only, no user or
  password in the address, private, loopback, link-local and metadata addresses refused, and the socket pinned to
  the address that was checked. On a self-hosted server the operator's allow-lists (`OUTBOUND_ALLOW_HOSTS` and
  `OUTBOUND_ALLOW_CIDRS`, ADR 0210) let a private host through only if it is also approved for the app. The
  `http://` and loopback reach of a custom MCP server is that server's alone.
- **Redirects.** The server never follows one. Code gets the 3xx and follows it itself. Each hop is checked afresh,
  and a credential is only ever swapped in for its account's hosts.
- **From a read.** While a tool declared a read runs, the server lets out only `GET` and `HEAD`. A host can be
  declared as one whose `POST` only reads (a search or GraphQL endpoint), which shows at approval. This holds honest
  code to its word. It does not stop a service that changes things on a `GET`.
- **A host taken back** ends the calls that are open to it within about a second. A pause ends none that is open. A call
  is open until its answer was passed on, and what is left of its body by then is not sent.
- **A refused call** throws `host_not_approved`, `needs_reconnect`, `read_only` or `paused`. An address that isn't
  `https:` and one that leads to a private address are `host_not_approved` too, with why in `reason` (`not_https`,
  `private`). The server marks its own
  refusals, and takes that mark off a service's answers, so no service can forge one.
- **A service that does not answer** reads as it does in Node: `TypeError: fetch failed`, with the system's code in
  `cause`, which is what libraries look for.
- **Libraries that retry repeat a refused call.** One refusal can stand three times in the app's Activity. The Building
  guide says to check `code` or turn the retries off.
- A call made in a Step may repeat, and the Step has a stable key the app can send so the other side ignores the
  repeat (ADR 0405). A Test run's outside calls are real (ADR 0412).

### 5. Certificates

- **What a person gives** is a certificate file and its password. **What the server keeps** is the key and the
  certificates, sealed. It keeps neither the file nor the password, so reconnecting asks for both again.
- **The image's `openssl` program opens the file**, run by the server as a child process, once, when a person adds
  it. The file and its password go in and the key comes out over pipes. Nothing is written to disk. The image names
  `openssl` and `openssl-provider-legacy` as dependencies of its own; without the second an older file opens
  nowhere. Where the program is missing, adding a certificate is refused with a plain reason.
- **The check at adding.** A wrong password, a packing that cannot be read, a file with no key, a file with no
  certificate and a certificate out of its dates are refused then, in words, before anything is saved. The last
  three are the server's own checks, because `openssl` exits cleanly on them.
- **What stays readable**: who the certificate names, who issued it, its dates and its fingerprint, for the screens
  and for "needs reconnect" when it runs out. A certificate's `otherName`, where Brazilian certificates carry the
  holder's tax number, is read with `openssl`, since Bun cannot read it.
- **On a call.** The server presents an account's certificate as the client certificate on calls to that account's
  hosts, and on a WebSocket's handshake to them. Attaching it only for those hosts is the server's work: the guard
  ties no certificate to a host.
- **A server that asks by renegotiation** is required of the first version, and needs no second mechanism: Bun
  answers a renegotiation the server starts, through the guard's own request.
- **The signing call.** `sign(bytes, scheme)` on the certificate field returns the signature. `read()` gives the
  certificate and its chain, never the key. The schemes are RSA PKCS#1 v1.5 and RSA-PSS with SHA-256, SHA-384 or
  SHA-512, RSA PKCS#1 v1.5 with SHA-1, and ECDSA where the key is elliptic-curve, named like `rsa-pkcs1-sha1`.
  SHA-1 is there because NF-e and CT-e fix it in their schema.
- **The call enforces its list itself.** A scheme outside the list, or unfit for the key's kind, throws
  `scheme_refused`. Bun signs whatever it is asked.
- **"The key never leaves the server" means the server's container**, not its process. It is never readable by
  code. The one exception is a Visit that must present the certificate in a browser, where the kept key and
  certificates are packed into a new file with a one-time password, in `openssl`'s default packing (ADR 0411).

### 6. Signing in at a service, and Sign-in clients

- **A sign-in in source** names its authorization address, its token address and its scopes, and may name the
  service's discovery address. It never names a client, neither id nor secret.
- **The token address is called by the server**, never by the app's code. The server renews tokens ahead of expiry
  under the lease Connectors use. When the service refuses a renewal the account goes to "needs reconnect".
- A **Sign-in client** is what an outside service knows a workspace by when someone signs in there for a Workspace app.
  It comes from one of two places, tried in this order.
  - **A pasted client**, when someone with `manage_apps` has saved one. It is pasted once, and whoever connects
    afterwards uses it.
  - **Registration by itself**, when none is saved and the service offers it. One client per app, so the service sees
    each app as itself, with its own consent and grant. It leaves with its app. A refusal, or a service that offers
    none, leads to the form where one is pasted.
  - **The name it asks for** is "app · workspace", which the service may refuse or change. It is cut to under 200
    characters. When a refusal is about the name it is tried once more in plain letters, digits, hyphens and spaces. The
    list shows the name the service returned.
  - **How far registration reaches.** Google, Microsoft and Meta register no client by themselves. Linear, Notion and
    Atlassian advertise it for their MCP servers, not for their ordinary APIs, where a client is pasted. The MCP
    specification has marked this kind of registration as deprecated since its version of 2026-07-28.
- **What a pasted client is kept for**: the workspace and the service. Every app of the workspace that signs in at
  that service uses it, for shared accounts and each person's own alike. Someone with `manage_apps` may also save a
  client for one app alone, and it wins there over the workspace's. Two apps can need two clients at one service: at
  Meta one client takes several use cases only when they are compatible.
- **Approving an account's Reach names the client the account will use**, and says when none is saved yet. So no
  app takes a client without someone who manages apps agreeing.
- **Nothing is kept for the whole server.** None is pasted by the server's owner, none comes from the environment,
  and agentes.chat Cloud lends none. The server's own Connector OAuth apps (the `CONNECTOR_*` env vars) are never
  lent to an app.
- **Apart from the Connectors' own OAuth app** (ADR 0016, addendum of 2026-11-21): its own list, under
  `manage_apps`, with its own return address. A workspace with both pastes the same id and secret twice. Removing
  one never breaks the other.
- **Who pastes, and how.** Only someone with `manage_apps`, typing it in the sign-in dialog or in the list, on web
  and desktop. Anyone else is told whom to ask. It never goes through chat, an agent, the right hand or a person's
  Connected AI app. The phone says to add it on the web: it is pasted once per service, beside the service's own
  developer console.
- **What "the same service" means.** A client is saved with the exact authorization and token addresses, and its secret
  is only ever sent to that token address. A sign-in that names any other address is another service and finds no
  client. Where the source names a discovery address, the issuer has to be the same too, and registration needs that
  address. When the issuer or its registration address changes, the app registers again. A Version that changes a
  sign-in's addresses needs its Reach approved again, like a new host.
- **The form**: the client id, an optional secret, the return address with a copy button, and a read-only list of
  the scopes the workspace's apps ask there. Its words say "this workspace", not "this server".
- **Each client has its own return address**: https, at most 256 characters, lower-case letters, digits, `-` and `/` in
  its path, and never changed. The dialog says that the service's administrator may have to approve it. It is on the
  server's own address (`PUBLIC_URL`, where ADR 0194 leaves OAuth returns). It is RFC 9700's defence against one
  service's answer being taken for another's.
- **Where it is seen.** A "Sign-in clients" list where Workspace apps are managed, for holders of `manage_apps`.
  Each row has the service's host and the client id, whether a secret is saved (never the secret), who saved it and
  when, which apps use it and how many accounts. A registered client shows there read-only. An app's Reach tab names
  the client its sign-ins use. Screens name the service by its host, with the app's own name for it second. The
  audit log records a client saved, replaced and removed, without the secret, and the operator reads a count only
  (ADR 0414).
- **Replacing and removing.** The secret is replaced at any time, and accounts keep working. Another client id, or
  removal, is allowed after a confirmation that counts the accounts and names the apps. Those accounts go to "needs
  reconnect" at once. Nothing is called at the service, and the dialog says to delete the client there. For one that
  registered itself it says that the client stays at the service, unused, since no service documents where to delete it.
- **How long a registered client is kept.** While an account uses it. When none does and it is over a day old, a
  starting value, the next sign-in registers again. A new one never replaces one that accounts still use. When the
  service no longer knows it, its accounts go to "needs reconnect".
- **What it outlives.** A client stays when whoever saved it leaves. An app-only client goes with its app, and all
  go with the workspace.
- **Disconnecting a signed-in account** drops the tokens here and calls nothing at the service in the first
  version. The dialog says where to remove the grant.
- **The issuer is checked.** A code that comes back naming another issuer than the one asked is refused, and so is one
  that names none where the service promises to, by the rule Connectors follow (RFC 9207, ADR 0297 §6). A sign-in with
  no discovery address has no issuer to compare, and there its own return address is the defence.
- On importing an App package, the approval says whether the workspace already has a Sign-in client for each
  service the app signs in at.

### 7. Approving, then connecting

- **The Declaration records**, for each account: its name, scope, whether it is `many`, its fields with their kinds
  and which are readable, its hosts, its sign-in's addresses and scopes, and its check call. It also records the
  hosts called without a credential and the hosts whose `POST` only reads.
- **What needs `manage_apps`**: a new account, a field turned readable, a new host, a new scope of a sign-in, and a
  changed authorization or token address (ADR 0401).
- **Connecting is a separate act**, after the approval. A workspace's account is connected by the app's owner or by
  whoever manages apps. Anyone else sees "Ask" with the owner's name where Connect would be.
- **One platform dialog, opened from three places**: the app's manage page, a card in the chat that the building
  agent posts, and the app's own page, through the Bridge (`connect(account)`, ADR 0410). The value goes from the
  browser to the server and is sealed for that one account. It never passes through a page or app code.
- **The dialog.**
  - A new account is one form with every field in sight, in the groups the app declares. Each field is typed, or
    pointed at a Vault item beside it. "Fill from a Vault item" at the top fills every field one item can.
  - A field the code can read says so beside it. The dialog names the hosts the account is used toward and says no
    other address gets it.
  - The footer counts what is set, and Connect waits for them all.
  - Reconnecting or replacing opens as a row per field with what is kept, one row open at a time.
  - An account that is one of many asks for its key first. The collection is a page of its own with a search, a
    state per account, Reconnect on the one that needs it, "Add one" and "Add several".
  - A sign-in names what the service will ask and continues at the service.
- **"Add several"** fills a collection from a file, for an app whose accounts number in the hundreds.
  - It takes a CSV file with one row per account: a column for the key, one for each field, and for a certificate the
    name of its file. The certificate files are chosen with it. The dialog gives the empty CSV to fill in.
  - Every row is checked as one typed by hand is, the check call included. The good rows are connected, and the ones
    that fail are listed with the reason. A key the collection already has is listed and left as it was.
  - The values go from the browser to the server and are sealed account by account. The file is kept nowhere, and
    neither a page, nor the app's code, nor an agent sees it.
  - It is for fields a person types, not for a sign-in at a service, and it stays on the web in the first version.
- **The check call.** An app can declare one, which the platform runs after connecting to show "Connected as …" in
  the words the check returned. When it fails the account stays not connected, what was typed is kept, the
  service's answer is shown, and a quiet "Connect without the check" sits beside "Try again".
- **A person's own account** is asked for as a row on the card that person gets before the app's page (ADR 0401,
  ADR 0409). The row says it is their own account, that the app never sees the sign-in, and the addresses it goes
  to. Ticking it leads into the same dialog. It is listed and disconnected in their own settings under "Workspace
  apps", where "needs reconnect" shows too, with a strip on the app's page.
- **A new host on a `person` account.** Besides `manage_apps`, each person agrees again before their credential goes
  to the new host. Until then it is used only for the hosts they agreed to. A person who lent it at "also when I'm
  away" also gets an inbox item, since only then does something wait while they are not there.
- **Replacing and disconnecting.** A workspace's account is replaced or disconnected by whoever connected it and by
  anyone with `manage_apps`. An account in a `many` collection is removed by the app's code when its record goes, or
  by a person on the manage page.
- **When someone leaves.** A workspace's account stays when the person who connected it leaves, unless one of its
  fields points at that person's own Vault item, in which case it goes to "needs reconnect". A person's own accounts
  are removed when they leave (ADR 0401), and are not used while their account is blocked (ADR 0414).
- **"Needs reconnect".** Whoever connected the account is notified, calls fail with `needs_reconnect`, and a Step
  that makes one fails under its own retry rule (ADR 0405). An app can put its own account there with
  `needsReconnect(key, reason)`, with the same notice and Reconnect button as when the platform finds a token dead.
- **`onChange`.** An account may declare a handler that runs as an unattended call when the account is connected,
  replaced, disconnected, removed or put in "needs reconnect". It is retried and Halted as an App webhook's handler
  is (ADR 0406). Deleting an app runs it with "removed" first (ADR 0414).
- An App webhook's signature can be checked with a field of an App account (ADR 0406). Connecting, replacing and
  disconnecting are audit entries, never with a value (ADR 0414).

### 8. An account the app holds itself

- `auth: held()`, usually with `many`, is for a sign-in the app's own code makes and keeps, such as a paired device
  whose keys are rows in the App database.
- **The platform keeps the record**: who connected it and when, its state, and the "connected as" line the app sets.
  The app keeps the secret.
- **Connecting happens on the app's own page**, never in the platform dialog. The code calls
  `ctx.accounts.<name>.connected(key, { as })` when it is done. Reconnect opens the page the definition names.
- **Its approval reads apart from every other account**: "this app holds its own sign-in to these hosts, and its
  code can read it".
- `onChange` is where such a sign-in logs out of the outside service before its rows go, and where an app starts or
  stops a Listener's key (ADR 0407).

### 9. A WebSocket is relayed as whole messages

- **The path.** Code opens a socket to an approved host. It reaches the server through the supervisor, which joins the
  app's connection to the server's and copies bytes. It passes the end of one side on only after it has written what
  came before, or §10's codes are lost. The supervisor is not a WebSocket server of its own. The server dials the
  checked address (`publicHostAddress`) with the name in TLS, and counts the messages.
- **The client that dials** is Bun's built-in `ws` module, with its limit on one message set and no compression
  offered, since a small compressed message can inflate past the limit. No frame code is the platform's own.
- **What passes untouched is each message**: its content, whether it is text or binary, and the order. Frame
  boundaries and pings are each side's own.
- **At the handshake**, and only there, the host is checked and Stand-ins are swapped. The app's headers and
  sub-protocols pass to the service, and the chosen sub-protocol passes back. A redirect is never followed.
- **The numbers**, all starting values (ADR 0413):

| What | Starting value |
| --- | --- |
| One message, either way | 8 MiB |
| The relay stops reading one side when this much waits for the other | 2 MiB |
| It starts reading again at | 512 KiB |
| A service is too slow when it took less than 512 KiB in | 60 s |
| A closing of the server's delivers what waits for the app for up to | 10 s |
| The outside service gets its close frame within | 1 s, then a cut |
| The most the server takes of a service's message over the limit | 16 MiB |

- **Toward the app**, the relay stops reading the service. Nothing is dropped.
- **Toward the service**, the relay stops reading the app. What the app has sent and the relay has not taken waits in
  the app's own process, where its memory limit counts it (ADR 0402). Code can read `bufferedAmount`. `send()`
  never waits, and there is no event.
- **A message that never finishes** has no time limit. A service can make the relay hold up to one message a socket. The
  limit on open sockets bounds it for an app, and the relay's own sum (§12) counts it.
- **The app's own message over the limit** is refused by `send` on the opener's socket, in the app's own process: it
  throws `message_too_large` and the socket stays open. The same holds for a `new WebSocket` given headers. One made
  without headers is promised nothing there: it ends with 1009, or with 1006 when messages were waiting for the app.
- **Half an emoji** in a text is sent as `U+FFFD`, as browsers and Node do. The runtime alone sends bytes that are not
  text, and the service closes the socket.
- **The supervisor tells the server at once when an app's process ends**, and the server closes that process's sockets.
- **The opener.** `ctx.openSocket(url, { headers, protocols })` opens through `fetch` with an `Upgrade` header. The
  socket it returns has `protocol` filled in and delivers no `error` event after a `close`. `new WebSocket` keeps
  working for npm packages. Given headers it is opened by this opener, so they are sent (ADR 0402 §12), and a refusal
  there is an `error` event that carries the `PlatformError`, then a close with 1006. Without headers a refusal reads as
  the runtime's own error and 1006.
- **A refused opening** throws from the opener with one of: `host_not_approved`, `needs_reconnect`,
  `too_many_sockets`, `paused`, `redirected` (with the status number, never where it pointed), `handshake_failed`
  (with a reason of `tls`, `status` and its number, `protocol`, `no_answer` or `unknown`), or `stopping` for a dial
  from a call that ended or a retired generation. The HTTP statuses behind them belong to the numbered protocol,
  not to what code is promised.
- A service that answers with no sub-protocol when some were offered fails as `handshake_failed` with `protocol`.
- The Building guide tells an author what follows from this: check a message's size before sending, read
  `bufferedAmount` when sending much to a slow service, offer no sub-protocol to a service that answers with none, add
  listeners right after the opener returns, since one added after another `await` misses the first message, and expect
  no typed error from a `new WebSocket` without headers (ADR 0409).

### 10. When a socket closes, and what code reads

- **A socket lives as long as the code that opened it.** A tool's, a Step's or a handler's is closed the moment its
  call is over, with no grace. A Listener's belongs to its copy and lives through its signal and its 10 s (ADR
  0407). On a pause a socket lives as long as its code does. It closes at once only where code is killed at once: an
  App hold, a suspension, a deletion.
- **The server's own closings**, in the product's family of close codes (the HTTP status plus 4000, and a listed
  word as the reason):

| Why | Code | Reason | Waits for what is queued |
| --- | --- | --- | --- |
| The host or the account was removed | 4403 | `host_removed`, `account_removed` | yes |
| A service's message over the limit | 1009 | `message_too_big` | yes |
| The service is too slow | 1013 | `too_slow` | yes |
| The server is restarting, dial again | 1012 | `restarting` | yes |
| The call that opened the socket ended | 1001 | `call_ended` | no |
| A Listener copy's generation was retired | 1001 | `generation_retired` | no |
| The app's process ended | nothing is sent | `app_ended`, in Activity only | no |

- **A closing that waits** stops both directions at once, delivers what already waits for the app, and then closes
  with its code. The code and those messages are promised only to an app that takes them within the wait. After it
  the app reads 1006 and the rest is lost.
- **A restart** needs the wait and its grace, 11 s, inside the server's own stop time. The self-hosting guide says
  the server's container needs at least 20 s to stop, or a restart cuts apps' sockets without their code. The
  compose file's 40 s leaves room, and Docker's default of 10 s does not.
- **The service's own code and reason pass through unchanged.** A cut shows as 1006. Code's own `close()` passes its
  code and reason on to the service. A service that closes while the relay is not reading it has its last messages
  and its close reach the app when the relay reads again.
- **The outside service** is sent 1001 with no reason when the server closes for its own reasons, as best effort:
  behind whatever is queued for it, then a cut. At `too_slow` and in the middle of a message it reads a cut.
- **In the app's Activity**: each open socket with its host, since when, and messages and bytes each way. For a
  closed one, the code, the reason word and who closed it: the app's code, the service or the server. Never content.
- **The operator** reads numbers only: open sockets, closings by listed reason and bytes the relay holds, per
  workspace and for the instance. Never hosts (ADR 0414).

### 11. The Connector an agent made

An app with tools and no page has no sidebar entry (ADR 0410). It is listed on the connectors screen under a
heading of its own, "Made in this workspace", below the connected Connectors, with its mark, its description, its
counts and its owner. "Manage" shows to its owner and to whoever holds `manage_apps`, and leads to its manage
  page. Agents are given a subset of its tools in the same per-agent control a Connector uses (ADR 0409). It is not a
connector connection row.

### 12. The limits, as starting values

Each is a Guard, and ADR 0413 holds the tables and what happens at each.

| Limit | Starting value |
| --- | --- |
| Outbound requests per app | 1,200 a minute, 100 open at once |
| An outbound request's body | 101 MiB, passed on as it comes, the response streamed with no limit of its own |
| Sockets open | 50 per app, 4 per Listener copy, 200 per workspace |
| Bytes the relay holds | 128 MiB per workspace, 512 MiB per instance |
| App accounts | 5,000 per app, 2,000 in one collection |
| "Add several": its CSV file, all that is sent with it | 4 MiB, 32 MiB |
| Rows of one file tried at once, rows in a row without an answer until it stops | 8, 10 |
| How long its files may take to arrive | 5 minutes |
| Files gone through at once | one of each workspace, 4 in a server's process |
| A field of an account | 16 KB |
| A certificate file | 64 KB |
| Certificate files opened at once, and the time each has | 4, one of each workspace, 10 s |
| What one signature signs | 1 MB |
| Signing calls per app | 600 a minute |
| Sign-in clients saved for one app alone, one that registered itself apart | 20 |
| Registration by itself | 5 tries an hour per app and service, 8 an hour per service for the whole server |

**The relay's sum** counts whole messages that wait and messages still unfinished. Past it the relay stops reading that
workspace's services and its apps, and starts again at a quarter of it, 32 MiB. Nothing is lost by it.

**The 8 an hour** is there because GitLab counts 10 an hour for one address, which is the whole server's. Every request
counts as a try. When a service answers 429 the app waits as long as it says, and it is not read as a service that
registers none.

### 13. Native mode

In the first version there are no Workspace apps in native mode (ADR 0401, ADR 0060), so there are no App accounts
and no Sign-in clients there, and the server runs no `openssl` and relays no socket for an app. The screens that
would list them say that apps are off.

## Consequences

- No secret enters the App sandbox unless a person approved it as readable, or the app made it itself. Someone who
  broke out of the sandbox would hold only the tickets of calls in flight there (ADR 0402).
- The Stand-in swap is a pattern match. It does not catch an encoded copy, and it does not make a readable secret
  safe. The approval says which values code can read.
- Approving every host means more pieces on a request than approving credentials alone. In return, what an app
  holds cannot be sent to a host nobody approved. "Any public site" gives that up, which is why it is said loudly:
  whatever the app holds could be sent there.
- The server gains three things it does not do today: a call with a client certificate, an outbound WebSocket, and a
  child process that opens a file a person gave. The outbound guard needs no change for any of them. It changes for
  large bodies: today it takes only whole ones, and held 262 MB for a file of 99 MiB.
- A certificate's key crosses a pipe from another process inside the server's container, and is in the server's
  memory when it signs.
- No call that shows a certificate shares a connection with another, so each one pays for a handshake.
- The server holds memory for apps' sockets. A silent socket is small. A hostile service can make the relay hold an
  unfinished message on every socket it has, so the limit on sockets is sized against that.
- A workspace that uses one service through a Connector and through an app keeps two clients for it.
- Removing a Sign-in client stops other people's own accounts, which is allowed where Connectors refuse. A
  disconnected account's grant stays at the service until the person removes it there.
- The Vault gains a user that is neither a person nor an agent's run (ADR 0144, addendum of this date).

What was measured, all with made-up certificates and stand-in services, in the product's image on x86_64 with Bun 1.4.4,
on a machine shared with other work. A call through the guard presented a certificate, and a WebSocket dialled to the
checked address kept every guarantee of the guard, on port 5222 as well. `openssl` opened eleven files over pipes in 10
to 17 ms each, in every packing tried, with RSA 2048, P-256 and P-384 keys. Every scheme of the list signed and was
checked by `openssl`, at 0.5 to 0.9 ms a signature with RSA, and an XML signed in the NF-e form was accepted by a second
tool. A server that asks for the certificate only after the request, in TLS 1.2, answered through the guard's own
request. The relay ran with a confined workerd and a supervisor in between: 78 messages over 225 s came back whole,
exactly 8 MiB passed and one byte more did not, 100 MiB reached a slow service with at most 2.9 MiB waiting in the
relay, and 500 silent sockets cost about 16 KiB each. With the supervisor's report a dead app's side closed in 10 to 36
ms. A closing that waits gave its code and every message in 12 of 12 tries to an app back within the wait, and 1006 in 6
of 6 to one busy for 20 s. With the `ws` module's limit, one hostile socket cost the relay 15 to 18 MB and fifty about
half a GB, which puts fifty sockets of one app at about 0.9 GB. 200 unfinished messages took 1.7 GB while a sum of whole
messages read nothing, which is why they are counted. Past the sum another workspace's sockets stayed open and in order,
and slowed as they did without it. The opener ran as decided, 80 closings of 80 with their own code once the supervisor
wrote first what came before, and six libraries met a refused call as a failed `fetch`. The 60 s rule let through
services reading 100 and 64 KiB a second, and closed one reading 4 KiB a second and one that paused for 75 s. The
connect dialog was drawn with an account of twelve fields and a collection of 38 accounts. "Add several" was not drawn
then. As built, on a real PostgreSQL with a check that answers at once, a file of 1,999 accounts was connected in 23.8 s
while another person added twenty by hand. With 2,000 in the collection its summary was read in 6 ms, a page of 50 in 9 ms
and a search in 9 ms. In Chrome, against a stand-in server, the page of those 2,000 opened in 1.6 s with the app itself,
and with all 2,000 rows on it a search left the one looked for in 0.5 s at 1280 px and 0.9 s at 390.

Not yet measured: any real service, portal or network; arm64; IPv6; a `.pfx` made by Windows, Java's tool or an
authority's tool; other key sizes and a hardware token; XML that is not already in canonical form; a WebSocket against a
server that renegotiates; the largest request a renegotiating server takes on a new connection (the stand-in refused a
body over 131,072 bytes); more than 500 sockets; a sum for the relay that counts unfinished messages; the `ws` module's
error text for each kind of failed handshake; the 60 s rule inside the product's own server; a Vault value used by the
server; a sign-in end to end; and a real registration at any service, since what they allow was read in their documents
and source and not tried. The 1 MiB of a swapped body, the request rate, the counts of accounts, the sizes of a field
and of a certificate file, the signing rate and the relay's sum for the whole instance are chosen values that nothing
measured.

## Alternatives turned down

- **An app's code holding the plain value.** The App sandbox holds no lasting secret, and a secret that never
  enters it cannot be copied out of it. Code that must compute with a value declares it readable, and the approval
  says so.
- **An App account as a connector connection or a Vault item.** A connection is the workspace's and its tools are
  granted to agents. A Vault item is used in an agent's run, for the person behind it. An App account belongs to
  one app and is used with nobody behind the call.
- **Binding only credentials to hosts.** Calls with no credential would then go anywhere, and whatever the app holds
  could be sent there.
- **Opening the certificate inside the server's process with a library.** It would be a new dependency of the
  server, and it failed on a modern-packed file whose password had accents. `openssl` opened every packing.
- **Keeping the file and its password.** A TLS call can use the file as it is, but signing needs the key out of it,
  and Bun gives none. Opening it once also lets a bad file be refused when it is added.
- **Another program for servers that renegotiate** (`openssl s_client` with a process per call, `curl`, Node.js).
  None is needed.
- **A tunnel that passes a socket's bytes untouched.** It needs the app's side as a plain socket, counts bytes and
  not messages, and can add a close of its own only between two frames.
- **Closing a socket when 16 MiB waits for a slow service.** The app can be held back instead, with the waiting in
  its own process under its own memory limit.
- **Bun's global `WebSocket` toward the service.** It cannot bound a message: it takes up to 128 MiB before the
  relay can refuse, and fifty hostile sockets ended the relay in under a second.
- **A socket of the relay's own toward the service.** About 200 lines of frame code that do not cover compression,
  a proxy, HTTP/2, an interim answer or an address written as IPv6.
- **`too_slow` as 60 s of a stopped read.** It closed honest services that read 100 KiB a second.
- **Closing at once with the listed code.** With messages queued for a busy app the code was lost, and messages
  with it, in 10 of 12 tries.
- **A Sign-in client for the whole server.** It would put every workspace's agent-written apps under one name, one
  user cap and one suspension at the service.
- **One list for Sign-in clients and the Connectors' own OAuth apps.** They answer to different keys, and removing
  one must never break the other.
- **Refusing to remove a client while accounts use it**, as Connectors do. A manager cannot disconnect other
  people's own accounts, so the client could never be removed.
- **Revoking the grant at the service on disconnect.** It would end the same person's accounts in the workspace's
  other apps that share the client.

## Not in the first version

- A certificate that points at a Vault item, and a field that points at an item in a connected password manager.
- Signing in with a client ID metadata document (ADR 0297) or by a return through the person's computer (ADR 0299). A
  service that takes only one of these cannot be signed in to from an app. Vercel is one, until it has reviewed a client
  someone asks it for. The document is what the MCP specification puts in place of registration, so it is the first
  thing to add.
- A Sign-in client for the whole server.
- Revoking a grant, or deleting a client, at the service.
- Pasting a Sign-in client, and "Add several", on the phone.
- Compression on a relayed socket, and a time limit on a message that never finishes.
- Raw TCP from an app's code (ADR 0402).

## Not decided here

- Which code an address that is neither `https` nor `wss` is refused with. The guard refuses it (§4).
- Whether a call with a certificate is held to TLS 1.2. A server that allows TLS 1.3 and asks for the certificate
  after the request is not reached otherwise.
- How a person signed in on a registered host (ADR 0194) finishes a sign-in whose return address is on the
  server's own address. Connectors' sign-in has the same gap.
- How a password or a certificate of an App account is used inside a driven browser is ADR 0411's.
