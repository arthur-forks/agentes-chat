# A scripted Visit on the runner's browser, tried

Throwaway trial code and its outputs. Nothing here is product code, and nothing here decides anything: it records
what held, what did not and the numbers.

A **Visit** is one session in which an app's code drives a browser with no model deciding. The trial drives the
runner's own browser the way the server would: the whole server on in-memory PGlite (the tests' harness), a computer
paired to it, and the runner's own connection and `BrowserManager` on a real socket. A command goes server, socket,
runner, `agent-browser` 0.42.0, Chrome. The runner's code is the repository's at `30eb04faaa`.

The computer is a throwaway Debian 13 container. Two cases:

- **single**: a plain user (`visitor`), as a runner on someone's own account.
- **system**: an agent's own OS user (`ag-aaaa1111`), started as system mode starts a worker where there is no
  systemd (`setpriv` to that user), with the worker's browser settings (the Chrome root installed, the user's fixed
  debugging port). The rest of a system install was not run: no systemd slices, no loopback guard, no mount view.

Chrome is Google Chrome 159 from Google's repository, as the system install takes it, and in one probe the runner's
pinned Chrome for Testing 158. Every name, certificate and file is made up; the certificates are made again on every
run and never kept.

## Run it

Copy this folder to `apps/server/trial` of a checkout with its dependencies installed, then
`REPO=<the checkout> OUT=<a folder> apps/server/trial/run.sh` (Docker; about 20 minutes). It builds the image, starts
two containers, runs every probe and removes the containers and the image.

| File | What it is |
| --- | --- |
| `lib.ts` | The server, the paired computer and the runner's browser, and a call through the server's hub |
| `site.ts`, `certs.sh` | The test site: pages, files to download, two servers that ask for a client certificate |
| `01-reads.ts` | What the runner's verbs read by selector with no JavaScript |
| `02-delay.ts`, `02-pacing.ts` | Fifty commands one at a time and in batches; a profile's start and size; where a fill's time goes |
| `03-download.ts` | A file a page offers, to the server and removed |
| `04-cert.ts`, `04-cert.sh` | A client certificate for one Visit: the store, the policy, a second OS user, removal |
| `05-routes.ts`, `05-routes.sh` | Other ways to make Chrome present it: the profile's own settings, each Chrome's policy folder |
| `out/` | The output of each, per case |

## 1. A client certificate (`out/04-cert.txt`, `out/05-routes-*.txt`)

**It works.** Headless Chrome presented a throwaway `.pfx` to a server that asks for one, and only to that server's
address.

- **The store** is the OS user's NSS database, `~/.pki/nssdb`. `pk12util -i` puts the key there in 22 ms. NSS makes
  its files `600`. Every Chrome of that OS user reads the same store, whatever its profile.
- **What makes Chrome choose it.** With the certificate in the store and nothing else, headless Chrome presents
  nothing: the page that asks never loads, and the command fails at its time limit (20 s here). Two things made it
  choose:
  - the policy `AutoSelectCertificateForUrls` with the server's address as its pattern, in a file under
    `/etc/opt/chrome/policies/managed/`. Only root writes there, the folder does not exist on a fresh install, and it
    counts for every user's Chrome on the computer. Chrome for Testing reads
    `/etc/opt/chrome_for_testing/policies/managed/` instead and ignores Chrome's folder;
  - the same rule written into the profile's own `Default/Preferences` file
    (`profile.content_settings.exceptions.auto_select_certificate`) while the browser is stopped. No root, one
    profile, one address. It worked on Google Chrome 159 and on Chrome for Testing 158, and Chrome kept it in the file.
- **Chrome reads all of it only when it starts.** A running Chrome did not see the new certificate, nor the policy
  12 s after it was written. After a restart of the browser it presented the certificate in about 1 s.
- **Held to the address.** The second server, at another name and port, asked for a certificate too: it saw none.
  The page there never loaded and the command ran into its time limit.
- **Another OS user** could not read the key file (`Permission denied`, also with the home at `755`, since the file
  is `600`), could not list the keys, and its own Chrome presented nothing at the address with the policy on for
  everyone. Root lists the key.
- **The same OS user's other Chrome** presented it: a second Chrome with its own profile, as a person's own browser
  would be on a personal account, got the certificate through to the server.
- **A store for one Visit.** With `HOME` set to a folder made for the Visit, Chrome read `<folder>/.pki/nssdb` and
  presented the certificate; the user's own store was untouched, and removing the folder (75 MB with the browser
  profile in it) removed everything.
- **Removal.** `certutil -F` removes the key and the certificate in 10 ms. A running Chrome went on presenting it,
  also 12 s later; after a restart it presented nothing. No line of the store's files holds the client's name
  afterwards. The profile keeps the site's address in its history and settings files, not the certificate.

What it took that a runner does not do today: writing into the user's NSS store, a restart of the browser between
install, use and removal, and either root's policy file or the profile's settings file. Nothing in the runner's
protocol carries a certificate, and its browser flags for certificates are refused in a command's arguments.

## 2. A download (`out/03-download-*.txt`)

- **The verbs.** `download <selector> <path>` is refused ("The browser doesn't take download"). `wait --download`
  never answered: it ran into its 20 s limit, and the file appeared only after it gave up. A click on the link saves
  the file into the agent's `downloads` folder, where Chrome's settings point.
- **Knowing it arrived.** Nothing says so. The trial listed the folder through the server until the file had its
  full size. Chrome finished each file 1.3 to 1.7 s after the click, whatever its size.
- **To the server**, by the route a file from a computer takes today (the server opens an upload, the computer sends
  the bytes over HTTP with its own token):

  | File | Inline read (5 MiB cap) | Push | A plain streamed PUT of it |
  | --- | --- | --- | --- |
  | 1 MB | 8 to 28 ms | 34 to 37 ms | 7 ms |
  | 20 MB | refused | 199 to 206 ms | 15 to 18 ms |
  | 100 MB | refused | refused: over 50 MiB | 43 to 48 ms |

  The push ends as a Drive file of an agent in a channel: the upload needs an agent, a channel and a run to exist.
  The server reads the whole body into memory before it stores it.
- **Removal.** No file op removes a file. A shell command did, in 6 to 10 ms, where the computer allows commands.
- **Over plain HTTP** at a name that is not local, Chrome held four of five clicked downloads back as
  `Unconfirmed ….crdownload` and never finished them (`.bin`, `.pdf`, `.xml`, `.zip`; `.csv` went through). At
  `localhost`, a secure context, all went through. The held files stay in the folder.

## 3. The delay per command (`out/02-delay-*.txt`, `out/02-pacing-*.txt`)

- **The path costs 5 ms.** A command that does nothing in the page takes 4.7 to 5.0 ms through the server, of which
  the socket and the runner are 2.4 ms. A read by selector takes 5 to 7 ms.
- **A fifty-command script took 22 s**, 440 to 460 ms a command, in both cases. Almost all of it is two verbs: a
  `fill` takes 2.0 s and a `click` 0.57 s, because the runner sends an agent's clicks and typing as a person's (a
  pointer path, then key by key: 0.6 to 0.8 s for 3 characters, 2.0 to 2.2 s for 20, 5.7 to 6.0 s for 60). The page's own 300 ms wait is
  the rest.
- **Batches change nothing**: 21.7 to 22.9 s for the same fifty as 40 + 10, 25 + 25 or five of 10. A batch takes at
  most 40 commands.
- **Without the person's pacing** the same verbs take 6 to 17 ms: `find first <selector> fill …` 7 ms,
  `find first <selector> click` 17 ms, `check`, `select` and `press` 6 ms. Nothing in a request turns the pacing off;
  those forms only happen not to go through it.
- **A profile's start.** The first open of a fresh named profile took 0.8 to 1.1 s and of a kept one 0.9 to 1.1 s:
  no difference. Chrome's own launch is 0.2 s of it.
- **A profile's disk.** 3.5 MB after one page, 52 MB after the script and a stop. 46 MB of that is a model Chrome
  downloads by itself into every new profile (`optimization_guide_model_store`).
- **In system mode the runner refuses a named profile** ("Browser profiles don't work yet on a computer where each
  agent runs as its own user"). There a browser's profile is the agent's own, in its folder.

## 4. Reading by selector without JavaScript (`out/01-reads-*.txt`)

| Wanted | The verb | What it gives |
| --- | --- | --- |
| Text | `get text <selector>` | The first match's text |
| An attribute | `get attr <selector> <name>` | The first match's; `null` when absent |
| An input's value | `get value <selector>` | Its value |
| Markup | `get html <selector>` | The inner markup, scripts and inline handlers included |
| How many match | `get count <selector>` | The number |
| The nth match | `find nth <i> <selector> text`, or `:nth-child()` in the selector | One element |
| Role and exact name | `find role <role> <action> --name <name> --exact` | Click, fill, check, hover or text |
| State | `is visible`, `is checked`, `is enabled` | A boolean; an absent element is an error, not `false` |

What is missing or in the way:

- **A list of matches in one call.** Text and one attribute of twenty rows took 41 commands (about 225 ms one at a
  time, 70 to 100 ms as one batch of 40, the most a batch takes). The alternative is `get html` of the list, parsed on the server.
- **Markup with scripts removed.** The verb returns them; the server would have to strip.
- **An answer is cut at 50,000 characters**, and page text comes wrapped in boundary markers.
- **The runner accepts what a Visit must not send**: `eval` ran JavaScript in the page, `wait --fn` took an
  expression, `read` and `snapshot` returned the whole page. A password field filled with a plain `fill` gave its
  value back to `get value`. Keeping these from app code is the server's translation to do; the runner does not.
