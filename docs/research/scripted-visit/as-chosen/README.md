# The choices made for a Visit, tried on a runner in system mode

Throwaway trial code and its outputs. Nothing here is product code, and nothing here decides anything: for each
choice it records whether the choice holds on the runner as the runner is written today, what has to change for it
to hold, and what it costs.

A **Visit** is one session in which an app's code drives a browser with no model deciding. The choices tried are
these: an app gets an OS user of its own, made the way an agent's is; its saved sign-ins are profiles, folders in
that user's home; a client certificate lives in a store in a folder made for one Visit and is presented by a rule in
the profile's settings file; an app has a short list of verbs and nothing else; a download answers with its name,
its size and the file.

## How it was tried

- **The computer** is a throwaway Debian 13 container with systemd 257 as its first process, and the product's own
  `install.sh --system` run in it. So the runner is in real system mode: root's supervisor, one worker per id as its
  own OS user (`ag-<first 8 of the id>`, uid 20000 and up), each in its own systemd slice with its own view of the
  disk, its own `/tmp` in memory, the rule that binds it to its two ports, and the loopback guard. The container is
  not privileged; it has the capabilities systemd and the guard need. The runner's code is the repository's at
  `30eb04faaa`.
- **The server** is the whole server on in-memory PGlite (the tests' harness) inside the same container, the
  computer paired to it with a real code. "The runner as written" below means a request that goes server, socket,
  root's runner, the worker, `agent-browser` 0.42.0, Chrome.
- **What does not exist yet** (a Visit's own browser, the folder store, the verb list, the guard on plain HTTP, the
  list command) is a prototype in `user/visit.ts`. It runs as the app's OS user, started through the runner's own
  launcher, and uses the runner's own pieces where they exist: `launchChrome`, `prepareProfile`, the vault's one-use
  keys, `redactSecrets`.
- **Chrome** is Google Chrome 159.0.8154.112, the one system mode installs. One probe also runs Chrome beta
  161.0.8219.4, dev 162.0.8222.0, Chrome for Testing 158.0.8127.107 and Debian's Chromium 156.0.8078.149.
- **Every site is a stand-in** served by `site.ts` on a Docker network marked internal, under made-up names
  (`portal.test`, `other.test`, `files.test`, `plain.test`). Certificates, keys and files are made at run time in a
  volume and never kept. One probe, `10-disk-outside`, is the exception and says so in its section.
- **The machine was shared** with other measurements while this ran, and the container was held to 2.8 GB. Times
  moved with the load, up to about double: a new user's first request took 1.1 s in the run kept here and 2.5 to
  3.1 s in an earlier one; a Visit from nothing to its first read had a median of 396 ms in the run kept here and
  709 ms in a later one, with the machine's load average at 15. Read the times as "about". The yes-or-no results
  were the same in every run, and so were the sizes, but for one that section 10 names.
- Linux on x86-64 only. macOS and Windows were not asked for.

## The plain word

**1. An app's own OS user: holds with three changes.** A user made the way an agent's is costs 1.1 to 1.2 s on the
first request for a new id (5 to 6 ms after that) and 35 MB for its idle worker. Profiles as folders in its home
each open (Chrome up in 0.2 to 0.4 s, 2.4 to 2.5 MB each) and are closed to every other OS user: home, profile,
cookies and the DevTools port are all refused. The changes: the runner refuses named profiles in system mode today;
an OS user has one fixed DevTools port, so a second Chrome of the same user started the runner's way has its
commands land in the first one's page (on a second port they run side by side, 239 and 242 MB); and the runner
never removes a user. Removing one by hand takes 78 ms, leaves five things behind and breaks that id until the
runner restarts.

**2. The store in a folder for the Visit: holds as written.** With `HOME` set on that Chrome's process alone, the
certificate is presented 579 ms after the folder is made. Two Visits of the same app at the same moment, each with
its own folder and certificate, each presented its own in 12 rounds: 34 requests, 0 wrong. Removing the folder
takes 0.3 ms and no file on the computer holds the certificate or its name afterwards. The packed file
reaches the folder sealed to a one-use key in 30 ms, through pipes; the key opens nothing a second time. The folder
is in the app user's own `/tmp`, which system mode keeps in memory, so the key is on a disk for no time at all. A
sealed box takes a packed file of up to 12,288 bytes (the two tried were 3,492 and 7,800). One addition: `TMPDIR`
set to the same folder, or Chrome leaves an empty folder of its own in `/tmp` for every start.

**3. The rule in the profile's settings file: holds, read more exactly than written.** One address, one profile:
yes. A name pattern (`[*.]portal.test`) takes names at every depth, not one level. A pattern with no port takes
every port. The rule needs `"filters": [{}]`; an empty list matches no certificate. Two hosts with two certificates
in one store work with a filter by issuer or by subject. Under the app's OS user with the folder store it works.
All five builds tried, Chrome 156 to 162, take it and keep it in the file.

**4. A certificate Visit's own browser: the start and the end hold; the idle limit does not.** From nothing to the
first read of the page behind the certificate: 396 ms (median of ten; 335 ms for the same with no certificate). The
end takes 17 to 20 ms and leaves no process and no folder. But the runner's browser manager never closes a browser
somebody is watching: still up 8 hours after the last command. It can be closed while watched (`stop`, 45 ms, and
the watcher is told). And if the process that started the browser is killed, Chrome and the folder with the key
stay, and nothing of the runner's removes them.

**5. The navigation limit: holds with a change.** A page that asks for a certificate from an address outside the
rule never loads: the command fails after 30 s (or at the command's own limit) with an error that names neither the
address nor a certificate. The browser does not need a restart, but left alone it does not answer the next command
either: each waits out its own 20 s. Stopping the navigation first (`Page.stopLoading`, 5 ms) makes the next
command answer in 8 ms. So the limit has to be the runner's own, with that stop after it.

**6. A download's answer: holds, with a change for PDFs and another for the route.** Chrome's download events give
the name, the size and the end for a link, a form's post, a file a script makes and a new tab, over HTTPS and
behind a certificate. A PDF the page shows gives no event; it becomes a download with one profile setting. The
route to the server as written holds the whole file in three processes (50 MB: +249 MB in the worker, +220 MB in
root's runner, +101 MB in the server) and the server refuses anything over 50 MB after the runner has already read
and moved it. Sent as a stream, 100 MB takes 1.2 s and the sender's whole process stays near 50 MB. Removal is under a
millisecond. The other way works: 100 MB into a page's upload field in 0.4 s plus 0.7 s for the page to send it.
The upload command takes any file its OS user can read, so the folder has to be fixed by the runner.

**7. Plain HTTP refused before Chrome opens it: does not hold as written.** Today the runner opens `http://`
addresses. A check of the address the app gives stops only that address: a redirect, a page's own refresh, a
script, a clicked link and a new window still reach plain HTTP. The check plus a guard inside Chrome (every
`http://` request failed before it is sent) stops all nine roads tried.

**8. A list in one command: holds.** Every row's text and two named attributes, from the runner's own script: 0.7
ms for 20 rows, 7.7 ms for 500, 70 ms for 5,000; the answers are 1.5 KB, 37 KB and 386 KB. Today's cap on one
browser answer (50,000 characters) cuts 5,000 rows to 655; a cap of 1,000 rows cuts it to 76 KB. One verb a row
costs 4.5 ms a command: 4.5 s for 500 rows.

**9. The app's verb list on the runner: does not exist as written; a gate holds, within limits.** Today the runner
takes `eval`, a wait on an expression and whole-page reads from anyone. A gate in front (tried as a prototype)
refuses every other verb in under a tenth of a millisecond, returns markup with its scripts, handlers and frames
gone, masks a typed value for the Visit's life and refuses the field's read by five names. Its limits: masking
finds the exact text only, so a page that shows the value reversed or encoded shows it; a picture shows whatever
the page shows; and `all` over the page's pieces is a whole-page read under another name.

**10. The disk: the 46 MB is found and one switch stops it.** It is Chrome's store of on-device models
(`optimization_guide_model_store`, 45.6 MB, downloaded in the first minutes of a new profile). Adding
`OptimizationHints` to the runner's `--disable-features` stops it; the switch named for the download does not. A
profile is 2.7 MB after 1 Visit, 3.7 MB after 10 and 9.2 MB after 100. The profile used longest ago is told apart
by the folder's own time, removed in 47 ms, and the next Visit on it signs in afresh in 0.6 s.

**11. Two at once: holds.** Two Visits of two apps and an agent's browser use, three OS users at the same moment:
each presented its own certificate or none, each stayed signed in as itself, none could read another's pages,
files, key or DevTools port. All three were up in 1.6 s; each costs about 250 MB of Chrome, 636 MB for the three.
What one can see of another is its Chrome's command line in the process list.

## Run it

`REPO=<a checkout with its dependencies installed> ./run.sh` from this folder (Docker and Bun; about an hour for
all of it). It builds the image, makes the network, the volume and the site, runs each probe on a new computer and
removes everything it made. Building the image downloads Debian's packages and the Chromes; after that nothing
leaves the internal network. `./run.sh 03-rule 08-list` runs only those. `OUTSIDE=1` also runs `10-disk-outside`,
which joins the computer to a network that reaches the internet. `KEEP=1` keeps the image and the site between
runs. `PREFIX` names what it makes (`visit-trial-*` when not given).

| File | What it is |
| --- | --- |
| `Dockerfile` | The computer: Debian 13 with systemd, the product's system install, the five Chromes |
| `run.sh`, `up.sh` | The network, the certificates, the site, one new computer per probe, the removal of all of it |
| `certs.sh` | Two made-up authorities, the server's certificate, four client certificates as packed files |
| `site.ts` | The stand-in sites: pages that say who the server saw, forms, lists, files, redirects, a sink for files |
| `lib.ts` | The server and the paired computer; a call through the server's hub; a helper started as an app's OS user |
| `user/visit.ts` | The prototype: one Visit's browser as the app's user, its store, its guard, its own script, its masking |
| `user/manager.ts` | The runner's own browser manager as the app's user, with a clock that can be moved |
| `stream.ts` | A file sent as one stream, read as its owner and sent by root; and the other way |
| `dns.ts` | A name forwarder for the one probe that reaches outside (the container's own is behind the loopback guard) |
| `01-user.ts` | Making the user, its profiles, who else can read them, two at once, removing it |
| `02-store.ts` | The sealed file into a folder's store, `HOME` on one Chrome, two Visits of one app, removal |
| `03-rule.ts` | The rule: one address, patterns, two hosts, five Chrome builds |
| `04-own-browser.ts` | Start to first page, the end, a starter killed, the idle limit with and without a watcher |
| `05-stall.ts` | An address outside the rule: the stall, the browser after it, each way out |
| `06-download.ts` | Download events five ways, three sizes to a stand-in for the app's files, removal, the upload |
| `07-http.ts` | Nine roads to plain HTTP under five arrangements |
| `08-list.ts` | A list in one command at 20, 500 and 5,000 rows, and the other ways to read one |
| `09-verbs.ts` | What the runner takes today, a gate, a typed value read every way, a picture, no browser |
| `10-disk.ts`, `10-disk-outside.ts` | A profile's size over Visits and its removal; what a new profile downloads by itself |
| `11-two.ts` | Two apps' Visits and an agent's browser at the same moment |
| `out/` | The output of each probe, as it ran; `06-download-again.txt` is that probe run a second time |

## 1. An app's own OS user (`out/01-user.txt`)

**Making it.** The trial asks the runner for a browser for an id it has never seen, which is how an agent's user
comes to be. Five ids in a row:

| | First request | The next | In the first |
| --- | --- | --- | --- |
| each of five new ids | 1,140 to 1,173 ms | 5 to 6 ms | `useradd` done at 10 to 14 ms; the worker's first line at about 1,130 ms |

Almost all of the first request is the worker starting inside its slice, not the user being made. An earlier run on
a busier machine gave 2.5 to 3.1 s. Root makes, for each: the user and its home (mode 0700), its place in the group
`agentes-shared`, its sub-ids, a line in `cron.deny`, a slice that lets it bind its two ports (10000 and 10001 for
the first) and no other between 10000 and 29999, a worker home (0700) and a `/tmp` in memory. The idle worker is
one process of 35.3 MB.

**Profiles as folders.** Three folders under `~/profiles`, each started as Chrome's own profile folder:

| Profile | Chrome up | First page | Closed | On disk |
| --- | --- | --- | --- | --- |
| `acct-north` (the first Chrome of the user) | 421 ms | 201 ms | 24 ms | 2.4 MB |
| `acct-south` | 208 ms | 144 ms | 19 ms | 2.5 MB |
| `acct-east` | 199 ms | 141 ms | 22 ms | 2.5 MB |

**Closed to every other OS user.** Another app's user was refused the home, a profile, the cookies file, the
profile through the running Chrome's `/proc` entry, that Chrome's environment and its DevTools port (the connection
is refused; the owner gets an answer). It does see that Chrome's command line in the process list, which holds the
profile's path and the port.

**Two at once.**

| How the second Chrome is started | What happened |
| --- | --- |
| On the user's fixed port, the runner's way | "It answers on port 10000", but what answers is the first Chrome: the page read is the first one's. The second Chrome's process is alive and unreachable |
| On another user's port | Refused by the slice: "Chrome didn't open its debugging port in time" |
| On a port Chrome picks | Up in 162 ms; each has its own page; another user cannot reach the picked port either |

Memory with two running: 239.0 MB and 241.6 MB (10 processes each), 573 MB for everything of that user.

**Removing it.** The runner has no code that removes a user. By hand, as root: the slice stopped in 50 ms,
`userdel --remove` in 28 ms (the home held 13 MB). Left behind: its row in root's list (`agents.json`), its line in
`cron.deny`, its worker home (now owned by a uid with no name), its `/tmp` folder and the stopped slice. The next
request for the same id, with the runner still running, fails ("isolation doesn't hold … failed to parse reuid").
After the runner restarts it answers (3.1 s with the restart), with the same uid, and the old worker home is its
own again.

**What contradicts the choice as written.** `PROFILES_SYSTEM_MODE` refuses a named profile in system mode today;
the probe starts Chrome on the folders itself. A second Visit of the same app at the same time needs a second
port: the slice allows two, and the second is the one the live view's pictures use
today. And removal needs code: the user, the
five things above and the row root keeps.

## 2. The store in a folder for the Visit (`out/02-store.txt`)

**How the packed file gets there.** The helper, as the app's user, asks the runner's vault for a one-use key; the
server side seals the packed file to it; the helper takes the key (which removes it), opens the box in memory and
hands the file to `pk12util` on a pipe, its password on another. Nothing is written but the store itself.

| Step | Time |
| --- | --- |
| The one-use key made | 6.5 ms |
| The file sealed (3,492 bytes, a box of 6,368 characters) | 2.1 ms |
| The store made in the folder | 6.2 ms |
| The box opened | 1.8 ms |
| The file put in the store | 17 ms |
| All of it, as one request | 30 ms |

The key does not open the box a second time. A box takes 16,384 characters, so a packed file of up to 12,288 bytes;
`client-big.pfx` (a 4,096-bit key and its chain) is 7,800. In the trial the password travelled beside the box; in a
product it would be sealed with the file, and there is room.

**How long the key is on disk.** The folder is in the app user's own `/tmp`. System mode gives every agent's user a
`/tmp` in memory (tmpfs), so the store's files (`cert9.db`, `key4.db`, `pkcs11.txt`, all mode 0600) are never on a
disk. With the folder in the user's home instead, on the container's disk, making the store took 21 ms and the
import 55 ms, and the key would be on a disk for the Visit's life. The one-use key is only ever in the helper's
memory, here for about 10 ms.

**Set on that Chrome's process alone.** Chrome is started with `HOME` set to the folder and nothing else changed;
the rest of the helper's process keeps the user's own home. The server saw "Client A" 579 ms after the folder was
made. Another Chrome of the same OS user, started at the same time with the user's own `HOME` and the same rule,
presented nothing. Another app's user cannot read the key file by either of its paths.

**Two Visits of the same app at the same moment.** Two folders, `client-a` in one and `client-b` in the other, two
Chromes on two ports, the same address, started and opened together, 12 rounds:

| | |
| --- | --- |
| Requests the site saw | 34 |
| With the wrong or no certificate | 0 |
| Handshakes | 69: 34 as Client A, 35 as Client B, 0 with none |
| Both ready, from nothing to both pages | median 446 ms, slowest 461 ms |
| Memory of each Chrome with its page | 226.6 MB and 270.7 MB |

**Removing the folder.** Chrome closed in 23 ms, the folder removed in 0.3 ms. Afterwards no file in the user's
home, its `/tmp`, its worker home or the runner's home holds "Client A" or a 48-byte piece of the certificate. The
profile keeps the address, in its settings and one of Chrome's own databases.

**One thing to add.** Chrome makes a folder of its own in `/tmp` at each start (`com.google.Chrome.*`) and leaves
it: 26 after the rounds above, all empty. With `TMPDIR` set to the Visit's folder, that folder and Chrome's
`.cache` and `.config` are inside it and go with it.

## 3. The rule in the profile's settings file (`out/03-rule.txt`)

The rule is one entry under `profile.content_settings.exceptions.auto_select_certificate` in `Default/Preferences`,
written before Chrome starts. "Never loaded" below means the page did not load in 6 s and the server finished no
handshake: Chrome is waiting for a person to pick a certificate in a window nobody sees.

| Rule | Address opened | Result |
| --- | --- | --- |
| `https://portal.test:8443,*` with `"filters": [{}]` | the rule's address | Client A, 157 ms |
| | another address that asks | never loaded |
| | the same host on another port | never loaded |
| | a name under it | never loaded |
| the same address, the certificate in the store, no rule | | never loaded |
| the rule, an empty store | | "no certificate" at once (168 ms): the page loads without one |
| the rule with `"filters": []` | | never loaded: an empty list matches nothing |
| `https://[*.]portal.test:8443` | `portal.test`, `a.portal.test`, `b.a.portal.test` | Client A on all three |
| | `second.test`, `other.test` | never loaded |
| `https://portal.test` (no port) | ports 8443 and 9443 | Client A on both |
| `*` | every address | Client A |

So "a pattern for one level of names" does not exist in this form: `[*.]` is the name and every name under it, at
any depth. One level only would have to be a list of names.

**Two hosts, two certificates in one store.**

| Filters | Result |
| --- | --- |
| each host its own, by who issued it (`ISSUER` `CN`) | Client A on one, Client C on the other |
| two from the same authority, by subject (`SUBJECT` `CN`) | Client B on one, Client A on the other |
| two certificates that both match `[{}]` | Client B three times out of three: Chrome picks one and says nothing |
| a filter no certificate matches | never loaded |

With one certificate in a Visit's folder, `[{}]` is enough. With more than one, the rule needs a filter.

**Which Chrome versions take it.** All five present the certificate at the rule's address, stall at another and
keep the rule in the file after running: Google Chrome stable 159.0.8154.112, beta 161.0.8219.4, dev 162.0.8222.0,
Chrome for Testing 158.0.8127.107, Debian's Chromium 156.0.8078.149.

## 4. A certificate Visit's own browser (`out/04-own-browser.txt`)

**Start to first page**, ten Visits one after another, each from nothing: a folder, the sealed file, a new Chrome
on a profile that exists, the page, one read, the end.

| Step | Median | Fastest | Slowest |
| --- | --- | --- | --- |
| The folder, the one-use key, the sealed file into the store | 32 ms | 31 ms | 37 ms |
| The rule written, Chrome started, its DevTools socket open | 194 ms | 188 ms | 209 ms |
| The address opened: the handshake with the certificate, the page loaded | 158 ms | 153 ms | 195 ms |
| One read of the page | 3.0 ms | 2.8 ms | 3.4 ms |
| All of it | 396 ms | 375 ms | 418 ms |
| The end: the browser closed, the folder removed | 17 ms | 15 ms | 20 ms |

All ten said Client A. The same with no certificate (a new Chrome, a page that asks for none) has a median of 335
ms, so the certificate costs about 60 ms a Visit. A page and a read in a browser kept from the step before take 19
ms; the kept Chrome holds 332 MB in 10 processes meanwhile.

**The end.** 20 ms; no Chrome process of the user is left and the folder is gone. The profile (2.9 MB) stays, with
the rule in it: it is what the person keeps. Chrome's empty folders in `/tmp` stay unless `TMPDIR` is set (section
2).

**An end that goes wrong.** With the process that started the browser killed, Chrome (12 processes) and the folder
with the key stay. Root stopping the user's slice ends Chrome in 109 ms; the folder is still there, also after the
runner restarts. It is in memory and would go when the computer restarts (not tried). So the end needs an owner
that outlives the starter: root's runner, which already knows the slice.

**The idle limit.** The runner's browser manager (`user/manager.ts` runs it as the app's user, with its clock moved
forward instead of waiting) closes a browser 15 minutes after its last use; its sweep runs once a minute.

| What was done | Result |
| --- | --- |
| 14 minutes after the last command | still open |
| 16 minutes, nobody watching | closed |
| the next command after that | a new Chrome starts and the page opens (371 ms): nothing says the old one ended |
| a person starts watching; 16 minutes with no input | still open |
| 8 hours more, still watching | still open |
| `stop` while watched | closed in 45 ms; the watcher gets `browser.stream.ended`, and its next request "The agent's browser isn't open" (`browser_closed`) |

The idle count goes back to zero on a command, on a person starting to watch and on a person's own command; a
picture sent to a watcher counts as use. So **a kept browser is not closed at its idle limit while a person
watches**: the choice as written needs a limit of its own that a watcher does not hold open, and an end that says
so (`visit_expired`) instead of a new Chrome starting without a word.

## 5. The navigation limit (`out/05-stall.txt`)

**What the stall looks like.** The profile's rule is for `portal.test:8443`; the page opened is on
`other.test:9443`, which asks for a certificate.

| | |
| --- | --- |
| `open` with a 90 s limit of the trial's | fails after 30.0 s: "Failed to read: Resource temporarily unavailable … the command reached the daemon but no response came back" |
| Through the runner as written, the command's limit at 20 s | fails at 20 s: `browser_stuck` |
| Through the runner as written, the command's limit at 60 s | fails at 30.2 s: `outcome_unknown` |
| What the site saw | 0 requests, 0 handshakes finished |
| Events on Chrome's socket meanwhile | `Page.frameStartedNavigating`, `Page.frameStartedLoading`, `Network.requestWillBeSent`: the first and the last name the address; none says a certificate was asked for |

Nothing tells this stall from a server that is only slow. What the runner can say is the address and that the
navigation did not finish in its limit.

**The browser afterwards, with nothing done.** `get url`, `get title`, a text read, `snapshot` and `screenshot`
each failed at their own 20 s limit; `Page.getFrameTree` on Chrome's socket did not answer in 5 s. An `open` of a
page inside the rule failed at 20 s; the page did load, and a read of it answered after 10 s more. Through the
runner as written, the next `get url` was another 20 s `browser_stuck` and the next page took 15.8 and 26.0 s.

**Each way out**, after a 10 s limit of the trial's own on the navigation:

| The way out | It took | The next `get url` | The next page |
| --- | --- | --- | --- |
| nothing | | failed at 20 s | 13.0 s |
| `Page.stopLoading` | 5.4 ms | 8.1 ms | 18 ms |
| `open about:blank` | 33 ms | 1.7 ms | 16 ms |
| the tab closed and a new one opened | 17 ms | 11 ms | 18 ms |

So the browser does not have to be restarted. It has to be told to stop.

**Asked for from inside a page that is inside the rule.** A picture or a frame from the other address: `open` fails
after 25 s waiting for the page to finish loading, while the page itself reads in 6 to 10 ms. A redirect from
inside the rule to the other address stalls exactly as the address itself does, and after it the end of the Visit
took 10 s because the close did not answer.

## 6. A download's answer (`out/06-download.txt`)

**Chrome's own download events.** `Browser.setDownloadBehavior` with `eventsEnabled` is asked for once on Chrome's
socket; `Browser.downloadWillBegin` then gives the name the site suggests and `Browser.downloadProgress` the size,
the end and the file's path. 1 MB each:

| How the download starts | Over HTTPS | Behind a certificate |
| --- | --- | --- |
| a link | name, 1,048,576 bytes, `completed`, 25 to 81 ms | the same, 53 ms |
| a form's post | the same, 51 ms | the same, 58 ms |
| a script (a file made in the page) | the same, 51 ms; the address is `blob:…` | the same, 25 ms |
| a new tab | the same, 54 ms; no tab is left open | the same; see the note below |
| a PDF the page shows | **no event**: the page becomes Chrome's viewer | not tried apart |
| a PDF in a new tab | **no event**: a tab stays open on the viewer | not tried apart |

Behind the certificate, the file's own requests carried it: 4 requests, all Client A.

Two things about names. With Chrome's default behaviour the file keeps the site's name and a second one becomes
`by-link (1).bin`. With `allowAndName` the file is named by the download's id, so the site's name never touches the
disk and comes only in the event.

A PDF becomes a download in either of two ways: the profile setting `plugins.always_open_pdf_externally` (52 ms,
events as above), or a link the runner's own script makes and clicks (25 ms).

Note on the new tab behind a certificate: in the run kept here its end event was read 30.0 s after the click,
because the click command itself did not answer until its 30 s limit; the file was whole. The probe run once more
(`out/06-download-again.txt`) took 170 ms for the same step, and an earlier run 124 ms: one run of three.

**1, 50 and 100 MB.** The download itself, then two ways of sending the file on, then its removal. "As written" is
the runner's `push`: the worker reads the whole file, hands it to root in pieces, root sends it to the server's
upload address, which reads the whole body before it looks at anything. The trial sends it to that real address
with an id the server does not know, so the answer is "Upload not found"; the memory is what each process held at
its highest over what it held before. "As a stream" is a reader started as the file's owner, a pipe, and root
sending it as one body over HTTPS to a stand-in for the app's files (`/sink` on the site).

| | 1 MB | 50 MB | 100 MB |
| --- | --- | --- | --- |
| The download | 79 ms | 793 ms | 1,058 ms |
| As written: time | 48 ms | 670 ms | 1,260 ms |
| As written: the worker | +8.6 MB | +249.4 MB | +422.2 MB |
| As written: root's runner | +10.2 MB | +219.6 MB | +358.3 MB |
| As written: the server | +4.0 MB | +101.0 MB | +0.3 MB |
| As written: the server's answer | not found | not found, after the whole body | "The file is too large (max 50 MB)" |
| As a stream: time (the send itself) | 139 ms (112) | 635 ms (416) | 1,213 ms (792) |
| As a stream: the sender at its highest, whole process | 26.3 MB | 43.7 MB | 48.0 MB |
| As a stream: the receiver at its highest, whole process | 39.3 MB | 55.3 MB | 63.9 MB |
| As a stream: the same bytes arrived | yes | yes | yes |
| Removal (with the launcher's own start) | 64 ms | 50 ms | 71 ms |

The removal itself is under a millisecond. In the two other runs of this probe the stream's sender stayed between
26 and 51 MB, and the route as written took +321 and +386 MB in the worker at 100 MB. The server's limit is 50 MiB
and is checked from the request's stated length, so a 100 MB file is refused only after the runner has read it and
moved it between its two processes. A file of 100 MB does not pass by the route as written.

After the three downloads the profile still names the files, in Chrome's own list of downloads and in its page
cache, and the cache held 162.5 MB: the downloaded bytes a second time. A Visit that downloads needs its cache
capped or cleared (section 10).

**The other way**: a file from the app's files into a page's upload field.

| | 1 MB | 50 MB | 100 MB |
| --- | --- | --- | --- |
| To the computer as a stream | 22 ms | 163 ms | 413 ms |
| Memory at its highest, whole process | 28.9 MB | 54.9 MB | 55.0 MB |
| Into the field | 13 ms | 4.9 ms | 6.3 ms |
| The page sent it in | 21 ms | 374 ms | 720 ms |
| The same bytes arrived | yes | yes | yes |

The `upload` command took `/etc/hostname` when given it: it reads any file its OS user can read. The runner has to
give it the path, never the app.

## 7. Plain HTTP refused before Chrome opens it (`out/07-http.txt`)

**As written.** `open http://plain.test/who` opens (692 ms) and the plain listener sees the request. The agent's
list of sites is a list of names: with `plain.test` on it, the page opens over HTTP.

**Nine roads to a plain-HTTP page, five arrangements.** "Reached" means the plain listener saw a request.

| Road | Nothing done | The runner checks the address it is given | The check, and a guard in Chrome | The check, and Chrome's HTTPS-only setting | The check, and a proxy that isn't there |
| --- | --- | --- | --- | --- | --- |
| the address itself | reached | refused | refused | refused | refused |
| a redirect from a safe page | reached | reached | stopped | moved to `https://` | stopped |
| a redirect to an address with no HTTPS at all | reached | reached | stopped | stopped | stopped |
| a page's own refresh | reached | reached | stopped | moved to `https://` | stopped |
| a script that moves the page | reached | reached | stopped | moved to `https://` | stopped |
| a link clicked | reached | reached | stopped | moved to `https://` | stopped |
| a form sent, its fields with it | not reached | not reached | stopped | not reached | stopped |
| a new window | reached | reached | stopped | moved to `https://` | stopped |
| a picture and a frame in a safe page | not reached | not reached | not reached | not reached | not reached |
| a safe page opened, median of 15 | 32 ms | 38 ms | 42 ms | 24 ms | 32 ms |

- **The check** is the runner refusing an address that does not start with `https://` before any command
  (`insecure_address`, 0.1 ms). Alone it leaves six roads open.
- **The guard in Chrome** is `Fetch.enable` for `http://*` on every page, tab and frame, each request failed before
  it is sent. Redirects fail with `net::ERR_BLOCKED_BY_CLIENT`, and the guard knows each address it stopped. It has
  to be attached to every new tab before the tab runs.
- **Chrome's HTTPS-only setting** (`https_only_mode_enabled` in the profile) sends nothing over plain HTTP, but it
  moves the page to the `https://` form of the address instead of refusing. That is an upgrade, not a refusal.
- **The proxy switch** (`--proxy-server=http=127.0.0.1:9`) stops everything with no code attached to any page; the
  error is `net::ERR_PROXY_CONNECTION_FAILED` and names no address.

The differences in the last row are within what the shared machine's load moves.

## 8. A list in one command (`out/08-list.txt`)

The runner's own script runs in a world of its own inside the page (`Page.createIsolatedWorld`, made once a page in
0.5 to 4.6 ms) and returns every match's text and named attributes in one answer on Chrome's socket.

| | 20 rows | 500 rows | 5,000 rows |
| --- | --- | --- | --- |
| Every row: its text and two named attributes | 0.7 ms | 7.7 ms | 70 ms |
| The answer | 1,479 characters | 38,043 | 395,047 (386 KB) |
| Every row's link: its text and where it leads | 0.6 ms, 1,075 | 4.9 ms, 27,318 | 55 ms, 282,821 |
| The text as the page shows it (`innerText`) | 0.6 ms | 8.0 ms | 85 ms |
| Capped at 50,000 characters (one browser answer today) | all 20 | all 500 | 655 of 5,000, 11 ms |
| Capped at 1,000 rows | all 20 | all 500 | 1,000 of 5,000, 76,379 characters, 16 ms |
| By `eval` in the page's own world | 3.2 ms | 5.9 ms | 29 ms; nothing cuts it |
| By role, through Chrome's accessibility tree | 7.8 ms, 12.6 KB | 96 ms, 320 KB | 497 ms, 3.2 MB |
| One link by role and name | 15 ms | 57 ms | 260 ms |
| One verb a row (a count, then a text and an attribute each) | 191 ms | 4,487 ms | not run: 10,001 commands |

A cap says so in the answer (`cut: true`, with the total), so the app knows there is more. One verb a row costs 4.5
to 4.7 ms a command.

**Why the runner's own world.** A page that replaces `querySelectorAll`, `getAttribute` and `JSON.stringify` gets 0
rows out of a script in its own world (and out of `eval`), and 20 of 20 out of the runner's. A selector that is not
one comes back as an error that says so; a selector nothing matches is an empty list.

## 9. The app's verb list on the runner (`out/09-verbs.txt`)

**What the runner takes today**, from any caller that reaches a browser:

| Taken | Refused ("The browser doesn't take …", `bad_request`) |
| --- | --- |
| `eval`, `wait --fn`, `get html body`, `get text body`, `snapshot`, `read`, `console`, `pdf`, `screenshot`, `set`, `tab` | `cookies`, `storage`, `network`, `clipboard`, `state` |

There is no list per session, so an app's verbs have to be a gate in front. One more thing found on the way: `fill
#not-there --version` answered "agent-browser 0.42.0". A value that looks like a switch reaches the command's own
switches when the field is missing (when the field is there, the value is typed). The gate hands values over on
standard input and not on the command line; its fill of the same value answered "filled".

**The gate** (a prototype in `user/visit.ts`: each verb checked, then done through the runner's own script or one
`agent-browser` command):

| Verb | Result | Time |
| --- | --- | --- |
| `goto` | opened | 163 ms |
| `goto` a plain-HTTP address | `insecure_address` | 0.1 ms |
| `fill` by selector; by role and name | filled | 16 ms; 8.9 ms |
| `select` | selected | 8.2 ms |
| `click` by role and name | clicked | 13 ms |
| `text`, `attr` | the text, the attribute | 1.4 ms, 0.9 ms |
| `waitFor` something that is there | there | 0.8 ms |
| `waitFor` something that never comes (3 s) | `element_not_found` | 3,030 ms |
| `click` or `text` of something not there | `element_not_found` | 1.0 to 4.0 ms |
| `all` | 20 rows | 1.8 ms |
| `eval`, `wait`, `snapshot`, `read`, `cookies`, `get`, `storage`, `network`, `tab`, `clipboard` | `not_a_verb` | under 0.1 ms |

**Markup with its scripts and handlers gone.** A piece of hostile markup, 639 characters with 3 scripts, 2
handlers, 6 `javascript:` addresses and 3 frames, comes back from the gate's `html` as 203 characters with none of
them, in 10 ms. `html` or `text` of the page itself is refused (`whole_page`). But `all("body > *")` returns the
page as 10 pieces, 1,150 characters, and `html` takes each piece: a rule against whole-page reads is a rule against
one selector, not against reading the page.

**A typed value, read every way.**

| Read | The runner as written (the Vault's typing) | The gate (`fillSecret`) |
| --- | --- | --- |
| the field's own value | masked | refused, `field_masked` (by five different names for the field) |
| the form around the field | | refused, `field_masked` |
| every input with its `value` attribute, by `all` | | not there |
| the page's own copy of it, as typed | masked | masked |
| the page's copy reversed, spaced out or as base64 | **holds the value** | **holds the value** |
| a script that reads the field | masked | not a verb |
| a script that reads it reversed or as numbers | **holds the value** | not a verb |
| the whole page as text or markup, the snapshot | **holds the value** (in the three forms above) | refused; by `all` over paragraphs, **holds the value** (same forms) |
| copied out of a password field, pasted into another | pastes nothing | pastes nothing |
| copied out of a plain text field, pasted into another | | the other field holds the value; no verb reads it back |
| a value of three characters | **not masked** | |
| a value with a quote, a backslash and an accent | masked | |

- As written, the Vault's typing takes a field by its number in the last snapshot, not a selector, and only a
  password field (`not_password_field` for a token field, `wrong_site` for another site's login). A token in a
  plain field cannot be typed that way today.
- As written, a typed value stays masked for 10 minutes: masked at 9, in the clear at 11. The gate kept it for the
  Visit's life, and a value typed by plain `fill` on a later page was still masked in the page's copy.
- Masking is by the exact text. It cannot find a value the page has changed, and it leaves values under four
  characters alone.

**A picture.** Two pages that differ only in the typed value, compared piece by piece. As they are: the password
field is the same picture (dots); a plain field, the page's copy and the whole page differ. With a pass of the
runner's before the picture (fields drawn as dots, the value's text replaced): the fields and the plain copy are
the same; the reversed copy, and so the whole page, still differ. A picture shows whatever the page shows.

**An agent on a hand-off** (the runner as written, an agent's verbs): the field's value and a script that reads it
are masked; a script that reads it as numbers holds the value; a script that sends it in an address is stopped
("The page tried to send the password in its address; I stopped it."); the session's cookie is not there for a
script (the stand-in marks it closed to scripts) and the runner refuses the `cookies` command. An agent handed the
browser can read a value an app typed, unless the hand-off clears or refuses such fields.

**No browser.** With every Chrome on the computer moved away, a command answers `browser_unavailable` ("Google
Chrome isn't installed on this computer…") in 16 ms.

**The failures named, and what each would be made from.**

| Failure | Today | What it would be |
| --- | --- | --- |
| `navigation_stalled` | `browser_stuck` or `outcome_unknown` after 20 to 30 s, the next commands stuck too | a limit of the runner's own, `Page.stopLoading`, the address from the socket's events (section 5) |
| `insecure_address` | does not exist: the page opens | the address check plus the guard in Chrome (section 7) |
| `element_not_found` | the command's own error text | produced by the gate: 1 to 4 ms, or the wait's limit |
| `field_masked` | does not exist: the value comes back as `[secret:…]` | produced by the gate, by the element itself and not by its selector |
| `visit_expired` | does not exist: a new Chrome starts without a word, or `browser_closed` to a watcher | the kept browser's own limit (section 4) |
| `no_browser` | `browser_unavailable`, 16 ms | the same under another name |

## 10. The disk (`out/10-disk.txt`, `out/10-disk-outside.txt`)

**What the 46 MB in a new profile is.** This is the one probe that leaves the internal network: the computer is
joined to a network that reaches the internet, a new profile is started on a `data:` page and left for 150 s, and
Chrome fetches what it fetches by itself from its maker. No page is opened and nothing of the trial is sent.

| Chrome started | The profile after 150 s | Of it the model store | Of it Safe Browsing's lists |
| --- | --- | --- | --- |
| as the runner starts it today | 74.6 MB | 45.6 MB (past 1 MB after 15 s) | 18.6 MB |
| `OptimizationGuideModelDownloading` added to `--disable-features` | 74.6 MB | 45.6 MB | 18.6 MB |
| `OptimizationTargetPrediction` added | 74.6 MB | 45.6 MB | 18.6 MB |
| `--disable-background-networking` | 53.2 MB | 45.6 MB | 0.0 MB |
| **`OptimizationHints` added** | 10.2 MB | **0.0 MB** | 0.0 MB |
| all three features and `--disable-background-networking` | 7.6 MB | 0.0 MB | 0.0 MB |

The 46 MB is `optimization_guide_model_store`: nine models Chrome downloads for its own features, one folder each.
The largest is 35.8 MB (a `model.tflite` of 35.1 MB with a `sentencepiece.model`); then 4.4 MB (a model with an
English word list), 3.5 MB (`visual_model_desktop.tflite`) and 1.2 MB; the other five are under 0.4 MB each. The
switch whose name says "model downloading" does not stop it. `OptimizationHints` does. Chrome reads only the last
`--disable-features` on its command line, so the feature has to be added to the runner's one switch, not given as a
second: the probe starts Chrome with
`--disable-features=SigninPromoOnAvatarPill,MacAppCodeSignClone,OptimizationGuideModelDownloading,OptimizationTargetPrediction,OptimizationHints`,
and a profile started a second time that way still has no store (7.6 MB). Safe Browsing's lists (18.6 MB) are a
second download of the same kind, and when they arrive differs from run to run: in an earlier run of this probe
the first row had none of them at 150 s (55.9 MB in all) and the `OptimizationHints` row had all 18.6 MB (28.9 MB
in all). The model store was 45.6 MB or nothing in the same rows both times. `--disable-background-networking`
stopped the lists in both runs, at the price of Safe Browsing itself. Each row is one run.

**A profile's size over Visits.** One Visit here is a new Chrome on the profile, the account page (and a sign-in
when it says signed out), a page with 20 files Chrome may cache and one it has not seen, a form filled and saved, a
list of 500 rows read, and the end.

| After | Size | Files | The largest parts |
| --- | --- | --- | --- |
| 1 Visit | 2.7 MB | 149 | three graphics caches of 0.5 MB each |
| 10 Visits | 3.7 MB | 184 | the page cache 0.7 MB |
| 100 Visits | 9.2 MB | 207 | `segmentation_platform` 4.0 MB, the page cache 2.6 MB |

A Visit from its browser's start to its end has a median of 822 ms here. The profile stays signed in from the
second Visit on. A page cache capped at 10 MB (`--disk-cache-size`) made no difference at this size (5.0 against
5.1 MB after 30 Visits). What grows without limit is what a page reads: one Visit to a 5,000-row page that read a
50 MB file left 52.7 MB, 50.0 MB of it page cache; and the three downloads of section 6 left 162.5 MB of cache. The
cap is for those.

**Removing the profile used longest ago.** Five profiles of one app (2.8 to 3.1 MB each, 14.6 MB; counting their
bytes took 6.5 ms), used in a known order:

| The order read from | Result |
| --- | --- |
| the profile folder's own time | right |
| `Default/Preferences`, `Local State` | right |
| `Default/History`, `Default/Network/Cookies` | wrong: a Visit that changes neither does not touch them |

Removing the oldest took 47 ms. The next Visit on that name starts signed out and signs in again (634 ms in all);
the one after starts signed in (539 ms); a profile that was kept starts signed in (520 ms). A profile removed while
its browser is open: the browser goes on, still signed in, Chrome writes the folder again, and 25.7 KB is left
after it ends. Removal has to wait for the profile's browser to end.

## 11. Two at once (`out/11-two.txt`)

Three OS users on one computer: two apps, each with a Visit of its own (its folder store, its certificate, its
profile), and an agent using its browser through the runner as written. Their DevTools ports are 10000, 10002 and
10004.

| | The first app | The second app | The agent |
| --- | --- | --- | --- |
| What the site saw, all three started together | Client A | Client B | no certificate |
| Up and on its page | 1,557 ms | 1,421 ms | 1,465 ms |
| Ten rounds, all three reloading the certificate page together | Client A only | Client B only | none |
| Signed in on the same site as | first-app | second-app | agent |
| The pages its browser lists | its own, one | its own, one | its own, one |
| Its Chrome, its page open | 251.8 MB, 14 processes | 253.0 MB, 14 processes | 245.3 MB, 14 processes |
| The command's own process for the session | 5.4 MB | 6.0 MB | 5.5 MB |

**What each can reach of the others'.** Another user's DevTools port: connection refused, in every direction (its
own answers). Another's profile, its downloaded file, its certificate's key by either path, its Chrome's files,
memory and environment through `/proc`: permission denied or not there. What it does see is the other Chrome's
command line in the process list, 14 lines that name the other's profile folder. A folder name should not be a
secret, and nothing secret should be a switch.

**Memory.** The computer held 636 MB more with the three open than before any browser. Root's runner is 69 MB; an
idle worker is 39 to 43 MB; the two key folders are 90 KB each, in memory. Everything of one OS user came to 296 to
327 MB, which for the two apps includes the trial's own helper, about 40 MB a real Visit would not have.

**One ends, the others go on.** The first app's Visit ended in 220 ms; the second app's page still said Client B
and the agent was still signed in. With all three ended the computer was back at 955 MB (941.5 MB before), with no
Chrome process left.

## What was not measured

- **macOS and Windows.** Not asked for.
- **The real route into an app's files as a stream.** No such route exists. The stream ends at a stand-in on the
  site, and the step from the worker to root is a pipe here, not the link the two share today.
- **The storage write behind the server's real upload address.** The trial sends an id the server does not know, so
  the server reads the body and stops.
- **The 15-minute idle limit in real time.** The manager's clock was moved; the sweep and the limit are its own.
- **A person watching through the real app.** The watcher is the manager's own `streamStart`, with no screen on the
  other end.
- **Whether a value can be read back out of a picture or a PDF.** The pictures were compared with each other; no
  text recognition and no PDF reader was run. The `pdf` verb was shown to be taken, not what a PDF holds.
- **`handTo`.** What an agent can read after a hand-off was tried with the runner's verbs as written; the hand-off
  itself does not exist.
- **Whether a restart of the computer clears a folder left in `/tmp`.** The container was not restarted with its
  disk kept. It is memory, so it should.
- **Swap.** A `/tmp` in memory can be written to swap; the container has none.
- **One verb a row at 5,000 rows.** 10,001 commands; the pace is the one measured at 500 rows.
- **Linux on ARM and Ubuntu's snap Chromium.** Debian's Chromium was tried in its x86-64 build only.
- **A PDF shown in the page behind a certificate**, apart from the PDF over HTTPS.
- **Safe Browsing's share of a new profile.** Its lists arrive at times that differ from run to run, and each
  arrangement was run once.
- **The loopback guard and name lookups.** In this container the name service sits on a loopback address the guard
  closes to agents' users. That is the container's doing, not the product's; the outside probe goes round it with
  `dns.ts`.
