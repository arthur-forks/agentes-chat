# The source and its build

Read this when a build fails, or before an app brings an npm package.

## The files

- `index.ts` is the app, `page.tsx` its page. Split anything longer than a screen or two into files under folders of your
  choosing, such as `lib/`. Import them without an extension: `./lib/split`.
- `skills/<name>/SKILL.md` is an App skill: what an agent that uses the app's tools should know. It starts with `name`,
  the folder's own, and `description` between two `---` lines, as any skill.
- There is no `tsconfig.json` to write. The type check is strict and can't be turned off: `@ts-nocheck` and `.d.ts` files
  are refused.

## npm packages

- Name them under `dependencies` in `package.json`, each with a version. Never name `@agenteschat/app`,
  `@agenteschat/app-kit` or `react`: the server puts its own in.
- The build writes `bun.lock` and keeps it in the source. Leave it as it is.
- Packages come from the npm registry alone, never from Git or an address. No install script runs. A package with a native
  addon is refused, and the server's operator may take no packages at all: the build says so.
- Bring a package for what is hard to write well, never for a few lines. Each makes the app slower to start.

## What a build tells you

- The compiler's errors come with the file, the line and what was expected. Mend the first one first, since others often
  follow from it.
- "was built and did not load": code outside your handlers threw. The words under it are the runtime's. A package that
  needs something this runtime doesn't have shows here.
- A limit names itself: a Version has at most 4,096 files, 16 MiB of source with 4 MiB of TypeScript in it, 100 npm
  packages, 12 MiB of server bundle, 2 MiB of page script and 200 tools. Large data doesn't belong in the source.
- "No memory free for builds": the source is fine. Don't change it. Tell the person, and send the same call again later.
- One app builds at most 60 times an hour. Read all the errors of a build before you send the next one.

## Two surprises

- The bundle is plain ASCII, so the build writes `é` as `\u00e9` inside strings, where it reads the same. It doesn't in
  `String.raw`, in a regular expression's `.source` or in a function's `toString()`. Don't build on those three.
- What looks like a secret is refused by its line, a made-up one in an example too. Write `"<your key>"` there.
