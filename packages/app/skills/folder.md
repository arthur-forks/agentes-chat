# Folder: editing the source as files on your computer

Read this when you have `fetch_app` and `submit_app`, which only an agent that works on a computer has. For a small change
`change_app` is quicker. For more than that, or to look through the whole source with your own tools, work in a folder.

1. `fetch_app` with the app's handle puts its newest Version in a folder of yours and answers where. An app you just made
   has one too, with no source yet.
2. Edit what is in `source/` with your own file tools: change, add, rename and delete files as you like.
3. Check it there if you can (below). Then `submit_app`, once, with all that belongs together. One call is one build, and
   its answer is the same as `change_app`'s. After it the folder is the new Version: go on in it, without fetching again.

## What is in it

| | |
| --- | --- |
| `source/` | The app's source, and the only part that is submitted. |
| `reference/types/` | The types an app is written against, and those they are made of. |
| `reference/names/` | The app's own names, as its last build knew them. After you add a tool or an account, the next submit writes them anew. |
| `reference/guide/` | This guide. |
| `tsconfig*.json` | Settings with which an editor or `tsc` checks the source as the build does. |

All but `source/` is only read. A change there is never submitted, the answer says so, and `fetch_app` puts it back. What
else you put beside `source/`, such as notes, stays and is no part of the app.

In `source/` only plain files count, and a link is refused. `node_modules` and `.git` are left out.

## Checking it before you submit

The server's build is the one that counts, and nothing on your computer has to work. Where the computer has TypeScript 7,
run it in the app's folder over `tsconfig.code.json`, `tsconfig.page.json` and `tsconfig.rest.json`, each with `tsc -p`.
It saves you a build, and it finds mistakes in files that nothing imports yet.

- A name you just added, such as a new tool on `api` in the page, is an error there until the next submit. The build knows
  it.
- An app's npm packages aren't in the folder. To have their types, install them inside `source/` without running their
  scripts, and leave no lock file there but the `bun.lock` the build wrote.

## When it doesn't go in

- **The app has a newer Version than your folder.** Someone changed it since. Nothing is kept, and your files are as you
  left them. `fetch_app` with `set_aside` gives your folder another name, with everything in it, and puts the newest
  Version in its place. Make your changes again there, looking at the old folder. Never copy whole old files over it.
- **`fetch_app` says the folder has changes that weren't submitted.** Submit them, or use `set_aside` as above. It never
  writes over them.
- **A file changed while the folder was read.** Something still writes there, such as a watcher or an install. Let it end.
- **The computer's agentes.chat program is too old**, or your own file tools are off in this turn. The answer says which.
  `read_app` and `change_app` work all the same.

An older Version (`version`) comes to be read or compared, and nothing can be submitted from it.
