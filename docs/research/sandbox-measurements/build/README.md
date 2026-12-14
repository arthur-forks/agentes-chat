# An app's build inside the App sandbox: does it work, and what does it cost

A throwaway measurement. It builds four made-up apps the way the design says an app is built (install its npm
packages, bundle, run once to read what it declares, type-check), inside the product's image, with each stage in a
confined process, and times each stage. Nothing here is product code. The authoring package and the App kit in
`platform/` are stand-ins written for this measurement; their shapes decide nothing.

State: done on x86_64. Every stage works as designed. Two things had to be added to make it so, and both are small:
the lockfile needs the fetching server's address taken out, and the bundler needs one rule for packages that ask for
Node built-ins with `require()`.

## How to run it

`./run.sh` (Docker, the product's image, and `deps/` holding workerd: `bun install` in a folder with
`deps/package.json`). `ONLY=small,large,deep,huge,typo,eager,net,hostile,limits` picks parts. The static helpers in
`bin/` are built from `c/` (`zig cc -target x86_64-linux-musl -static -O2 -s`). The output of the run reported here is
`out/x86_64.txt`.

Two containers stand for the two sides. `appbuild-mirror` is the server's side: it is the only thing that reaches the
npm registry, and it answers two kinds of read, a package's metadata and a package's tarball (`mirror.ts`).
`appbuild-sandbox` is the App sandbox: a read-only container with no capabilities, on a Docker network marked
internal, so it reaches the mirror and nothing else. Inside it `driver.ts` plays the sandbox's supervisor and starts
each stage as a child under the launcher (`c/cage.c`: Landlock file rules, a seccomp filter, no new privileges).

Where it ran: kernel 7.3.7, 4 CPUs given to the container, Bun 1.4.4, TypeScript 7.0.2 (the native compiler),
workerd 2026-12-09.

## The four apps

| App | Packages it asks for | Installed |
| --- | --- | --- |
| small | zod | 1 package, 840 files, 5.9 MB |
| large | zod, zapo-js (an unofficial WhatsApp library) | 2 packages, 1,903 files, 16 MB |
| deep | zod, an S3 client | 27 packages, 4,251 files, 14 MB |
| huge | zod, googleapis | 89 packages, 3,956 files, 199 MB |

Each is an `index.ts` whose default export is `defineApp({...})`; small and large also have a `page.tsx`. Two more
apps test one thing each: `typo` has a type error, `eager` calls `fetch` while it loads.

## What a build costs

Wall time, with peak memory in brackets. Each stage is its own process, so the build's peak is the largest stage's.

| Stage | small | large | deep | huge |
| --- | --- | --- | --- | --- |
| Install, first time (resolves the tree, writes the lockfile) | 0.19 s (28 MB) | 0.33 s (38 MB) | 1.5 s (40 MB) | 1.0 s (58 MB) |
| Install, from the lockfile | 24 ms (22 MB) | 36 ms (37 MB) | 33 ms (37 MB) | 0.21 s (75 MB) |
| Bundle (server bundle and page script) | 18 ms (50 MB) | 0.14 s (144 MB) | 39 ms (81 MB) | 0.71 s (450 MB) |
| Run once, read the Declaration | 46 ms (63 MB) | 0.25 s (118 MB) | 76 ms (72 MB) | 0.68 s (279 MB) |
| Type check | 0.15 s (92 MB) | 1.8 s (348 MB) | 0.32 s (118 MB) | 1.8 s (818 MB) |
| **A build from the lockfile, all stages** | **0.24 s** | **2.2 s** | **0.46 s** | **3.4 s** |
| Server bundle | 170 kB | 5.8 MB | 695 kB | 27 MB |
| Page script, minified | 2 kB | 1 kB | none | none |
| Lockfile | 324 bytes | 655 bytes | 9.4 kB | 18 kB |

The first install's time includes the mirror fetching from the public registry with nothing cached (1 to 85 tarballs,
1.4 to 21.5 MB), so it moves with the registry: across runs the deep app's first install took 1.5 to 2.7 s and the
huge app's 1.0 to 3.0 s. The other rows moved by a few per cent, except the type check of the huge app (see below).

The type check is the most expensive stage in both time and memory, for every app.

## Install

**Which tool, and where.** `bun install` resolves the dependency tree and writes the lockfile, `bun.lock`, a text
file with one sha512 hash per package. It runs in the sandbox as a confined child. It cannot be given no network at
all, because resolving needs the registry's metadata; so its one way out is a single TCP port, and the network it is
on leads only to the server. The server's mirror is what talks to the registry. The build's other stages get no
network.

What the confined installer could reach, tried from inside (`probe-net.ts`):

| | Confined for an install | Confined as a build |
| --- | --- | --- |
| The mirror's port | connects | refused |
| Another port on the same address | refused (EACCES) | refused |
| An internet address, port 443 | refused (EACCES) | refused |
| The mirror's port number on another address | refused (no route) | refused |
| UDP | refused (EPERM) | refused |
| Listening on a port | refused (EACCES) | refused |

Landlock limits the port and not the address; the address is limited by the network the sandbox is on. So this stage
depends on the sandbox's network reaching only the server.

The installer's rules, besides the port: read and execute Bun and the system's libraries; read, write and create in
the app's working folder and a cache folder; nothing else. Its settings file (`bunfig.toml`, naming the mirror) is
written by the supervisor, and an `.npmrc` in the source is removed.

**The lockfile names the server it was fetched through, until that is taken out.** With any registry but the public
one, Bun writes each package's full address into the lockfile (`http://172.31.250.2:4873/zod/-/zod-4.6.7.tgz`).
Taking the address out of each entry leaves the form Bun writes for the public registry. An install from that
lockfile (`--frozen-lockfile`) produced the same files for all four apps and left the lockfile as it was. So the
lockfile kept in source and carried in a Package names no server.

**No lifecycle script ran.** A made-up package with `preinstall`, `install` and `postinstall` scripts that write a
file was served by the mirror:

| Case | Result |
| --- | --- |
| Not confined, scripts allowed (the control) | installed; all three scripts ran |
| Not confined, `--ignore-scripts` | installed; none ran |
| Confined, `--ignore-scripts` | installed; none ran |
| Confined, the flag left out | install fails: "Failed to run script preinstall due to error EACCES"; none ran |
| The app's own `package.json` scripts, confined, `--ignore-scripts` | none ran |

Two things stop a script, each enough alone: the flag, and the launcher refusing to run any program but Bun. zapo-js
has a `preinstall` script (a Node version check); it did not run and the library works.

**What else was refused.**

| Case | Result |
| --- | --- |
| A dependency given as a tarball address, a GitHub repository, a git address | "failed to resolve"; nothing installed |
| A dependency given as `file:` or `link:` to a folder of the server's own code | "failed to resolve"; nothing installed |
| A lockfile changed to name another server for a package | "DNSResolveFailed"; nothing installed |
| A tarball with one bit changed, installed from the lockfile | "IntegrityCheckFailed"; nothing installed |
| An install confined as a build is, with no port | "failed to resolve" after 1.6 s |

The first three fail because nothing but the mirror can be reached and the server's files cannot be read, not
because a rule read the `package.json`. A `file:` dependency on a folder inside the app's own source was not tried
and would resolve. The server should read `package.json` and the lockfile itself and refuse anything that is not a
registry package, before the install starts.

**Native addons install without complaint.** `sharp` (a prebuilt addon, 6 packages, 17 MB) and `bcrypt` (prebuilt
addons, 3 packages) both installed. They can be found afterwards: `sharp` left 1 `.node` file and 1 `binding.gyp`,
`bcrypt` 10 `.node` files and 1 `binding.gyp`. So "native addons are refused" has to be a check on the installed
tree, after the install and before the bundle.

**Disk.** The working folder holds the unpacked packages (5.9 to 199 MB). The installer's cache folder measured the
same size again; whether the two share blocks was not checked.

## Bundle

`stage-bundle.ts`, confined with no network: read the working folder, write one output folder.

- **Server bundle**, for workerd: `Bun.build` with the browser target, ES module output, the `import` condition,
  `import.meta.url` set to a fixed address, Node built-ins left for the runtime, and the authoring package's serving
  code and load-time fixes bundled in.
- **Page script**: one minified script; `react`, its JSX runtime and the App kit are not bundled, an import of them
  reads what the host put on the page. 1 to 2 kB for these pages.
- An import that resolves to nothing (an optional package nobody installed) is left out and recorded. None of the
  four apps had one.

**One rule had to be added.** The huge app built, and then failed when it was run: `Dynamic require of
"node:child_process" is not supported` (`out/without-the-require-bridge.txt`). Every CommonJS package asks for Node
built-ins with `require()`, and the bundler leaves that as a call the runtime refuses. The fix is a rule in the
bundler: a `require()` of a built-in becomes a one-line module, `module.exports =
process.getBuiltinModule("node:child_process")`. With it the huge app loads and declares itself; it used the rule for
21 built-ins. A first attempt that imported the built-in instead did not work (the class a package extends came back
undefined). zapo-js and the S3 client are ES modules and did not need the rule.

**The build runs the app's code.** A macro in the source ran inside the bundler. Confined, it could not reach the
mirror (EPERM), saw 4 environment variables, and could not read the server's files; the built app then declared the
macro's report as its description. So a build is as untrusted as the app, and the confinement is what contains it.

## Run once, read the Declaration

The server bundle is started in workerd, confined with no network and no accounts, and asked once over a Unix socket
for what it declares. It answered for all four apps: name, tools with their kind and their input as JSON Schema (read
from the zod schema), accounts with their hosts, Listeners, schedules. Starting workerd is most of the time for a
small app (33 to 76 ms); parsing the bundle is most of it for a large one (0.25 s for 5.8 MB, 0.68 s for 27 MB).

The `eager` app calls `fetch` while it loads. workerd itself refuses that ("Disallowed operation called within global
scope"), and the Declaration was still read.

## Type check

- **The compiler is in the production image today**, by accident of how the image is built: it copies the whole
  repository and installs every dependency, and TypeScript is a root dev dependency (`^7.0.2`). The native compiler
  is one 27 MB folder (`@typescript/typescript-linux-x64`). The type declarations the check needs are there for the
  same reason (`@types/react`, `csstype`, `@types/node`, `undici-types`). If the image is ever built with production
  dependencies only, all of these have to become real dependencies of the sandbox's role.
- It runs confined: read and execute the compiler's folder, read the build's folders, no network, no writes. The
  supervisor writes the `tsconfig.json` (strict, no output, `skipLibCheck`, bundler resolution, React JSX), so the
  app's source brings no compiler settings.
- A type error refuses the build with one plain line: `index.ts(5,127): error TS2551: Property 'limt' does not exist
  on type '{ limit: number; }'. Did you mean 'limit'?`, exit code 1.
- **Not checking the packages' own types does not make them free.** The declarations an app imports are still read:
  the huge app's check read 3.0 million lines and peaked at 818 MB; the large app's 204,000 lines and 348 MB.
- **One thread is better here.** By default the compiler uses every core. With `--singleThreaded` the check took the
  same time or less and a fraction of the CPU:

| App | All cores: time, CPU | One thread: time, CPU |
| --- | --- | --- |
| small | 0.15 s, 0.61 s | 0.15 s, 0.24 s |
| large | 1.8 s, 3.8 s | 1.7 s, 2.4 s |
| deep | 0.32 s, 1.4 s | 0.23 s, 0.40 s |
| huge | 1.8 to 4.4 s, 6.6 to 16.8 s | 1.5 to 1.7 s, 2.3 to 2.6 s |

## A memory limit

Each stage was run again under `prlimit --data` at six sizes. It is a poor limit for a build:

| App | Bundle: real peak | Bundle runs under | Type check: real peak | Type check runs under |
| --- | --- | --- | --- | --- |
| large | 144 MB | 1,024 MB (aborts at 768) | 348 MB | 512 MB (fails at 256) |
| deep | 81 MB | 768 MB (aborts at 512) | 118 MB | 256 MB (fails at 128) |
| huge | 450 MB | 2,048 MB (aborts at 1,024) | 818 MB | 1,024 MB (fails at 768) |

Bun aborts under a data limit several times its real use; the compiler fails close to its real use. An install from
the lockfile ran under 256 MB for every app and aborted under 128 MB for two. A limit that follows real use is the
supervisor reading the stage's memory and ending it, as already measured for running apps.

## Not measured

- arm64, and whether the arm64 image carries the compiler's arm64 folder.
- gVisor (no Landlock there, so none of this confinement applies).
- Several builds at once.
- A page that bundles npm packages of its own.
- A `file:` dependency inside the app's own source.
- The installer's cache shared between apps, or kept between builds.
