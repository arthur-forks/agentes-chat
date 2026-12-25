# 0415. App files: a store of the app's own, named by paths and moved as streams

- Status: Proposed
- Date: 2026-12-21
- Builds on: ADR 0401 (Workspace apps), ADR 0019 (the file store and a workspace's own bucket), ADR 0079 (stored
  bytes and uploads a day), ADR 0111 (a trash outside the storage count), ADR 0060 (native mode)
- Code: §1 to §7, §10, §11, and §12 to §14 as far as they reach them, are written:
  `packages/engine/src/workspace-apps/app-files/`. `path.ts` weighs every path, `records.ts` says in the database which
  file is at a path and what the app keeps and wrote, `bytes.ts` moves the bytes, `ask.ts` answers what the code asks,
  `send.ts` puts one in a request, `type.ts` says what one is, `sweep.ts` drops the bytes nobody keeps and `relocate.ts`
  moves them between stores (called by `runMigration` in `packages/engine/src/storage.ts`). `ctx.files` itself is
  `packages/app/src/files.ts`, the tables are `packages/db/src/schema/workspace-app-stored-files.ts`, and the limits are
  beside every other Guard (ADR 0413). What a page shows and takes is `refs.ts` there (what stands for a file or a folder)
  and `picked.ts` (a person's upload), behind `packages/engine/src/workspace-apps/page-files.ts`, with the routes in
  `apps/server/src/routes/app/workspace-app-page-files.ts`. The parts are `packages/app-kit-runtime/src/pieces/files.tsx`,
  what the host does with their messages `packages/client/src/lib/{workspace-app-bridge,app-picker}.ts`, its dialogs
  `apps/web/src/components/workspace-app/{page-files,AddFiles,AppFileView}.tsx`, and the phone's
  `apps/mobile/src/features/workspace-apps/{page-files.ts,AddFiles.tsx,AppFile.tsx}`. A post's files are copied by
  `packages/engine/src/workspace-apps/posts/copies.ts`, each as a file on its way (`file_uploads`, ADR 0328) until the post
  is written, so what a server that ended leaves is swept with those. `words.ts`
  beside `bytes.ts` has a recording heard, over the chat's engines and minutes (`packages/engine/src/voice.ts`), and
  `packages/engine/src/sound-length.ts` reads how long one is. The web plays a page's sound in
  `components/workspace-app/page-sound.ts` and records in `RecordSound.tsx` there, the phone in
  `features/workspace-apps/{page-sound.ts,RecordSound.tsx}`, each with the chat's own player and recorder, and what the two
  hosts share of it is `packages/client/src/lib/app-recorder.ts`. Deleted files, listed and restored, are `deleted.ts` beside
  `bytes.ts`, and their end is in `sweep.ts`. The zip of files is `archive.ts` there, with the names in it in `names.ts`,
  written by the job that writes the tables' (`packages/engine/src/workspace-apps/download.ts`) over
  `packages/engine/src/workspace-apps/zip-out.ts`. The routes of both are `apps/server/src/routes/app/workspace-app-data.ts`, their words
  `packages/client/src/lib/{workspace-app-data,workspace-app-manage}.ts`, the web's Data tab
  `apps/web/src/components/workspace-app/manage/{DataTab,FilesKept,DeletedFiles}.tsx`, and the phone's
  `apps/mobile/src/features/workspace-apps/{AppData,AppFiles}.tsx`. The files a brief
  lends and an answer brings (§8) are copied both ways by `packages/engine/src/workspace-apps/assignments/{give,answer}.ts`.
  A Visit's files (§8) are `packages/engine/src/workspace-apps/visits/files.ts`, over `in-parts.ts` beside `bytes.ts`: a file
  that comes in parts, each a request of its own, which is what a person's picked file is too. The workspace's are copied
  by the place they are read from (ADR 0409 §6). A Test run's own store (§12) is the files of its own row (ADR 0412 §5).

## Context

The apps a team would ask for handle files. An inbox for a WhatsApp number receives and sends media of up to 100 MB.
A regulatory process handles tens of documents of tens of megabytes in one piece of work, packs them, and keeps them
for years. An Assignment's brief carries files to an agent and its answer carries files back. A post attaches files.
A Visit downloads files and uploads them.

Nothing an app has today fits them. The Drive is where people browse, share and version files, and who sees one
comes from where it lives. The file store behind it writes a file from bytes held whole in memory. An app's code
runs in the App sandbox under a memory limit (ADR 0402), and it has no picture, audio or video tooling. An app's page
is a sealed frame with no network, which shows a picture only from a `data:` or `blob:` address (ADR 0410).

The questions this ADR answers: where an app's files live, what a file is to code, how the bytes move without
passing through code, how a person sees and opens a file on a page, how a file is handed to a post, an agent and a
Visit, and what bounds all of it.

## Decision

### 1. A store of the app's own

- **App files** are a store of the app's own, apart from the Drive. Nobody browses them in the Drive. A person opens
  one only through the app, and the app's code decides who sees which file.
- They are kept in the workspace's file store (ADR 0019), its own bucket included where it has one.
- They count in the workspace's stored bytes and in its uploads a day, two Workspace limits that exist (ADR 0079).
  On a workspace's own bucket they count against neither, as its other files do today.
- They move with the workspace when it changes its store (`storage.migrate`, ADR 0019).
- They are not in the workspace's search (ADR 0401).
- An App package holds no files (ADR 0403).

### 2. A file is a path

- A file is named by a path the app chooses, such as `clients/42/contract.pdf`.
- A path is at most 512 bytes, split by `/`, with no `.` or `..` part, no leading slash and no control characters.
  Case is kept and counts.
- **Writing to an existing path replaces the file, at once.** A Step that runs again leaves no second copy.
- Code lists and deletes by prefix.
- A file the platform makes (a Visit's download, an answer's file, a picked upload) gets the path the code names, or
  a default one.
- Calls, Steps and events carry the path alone, never the bytes.
- A **file value** is `{ path, name, type, size, width, height, sha256 }`, wherever a download, a picked upload, an
  Assignment's answer or a `stat` hands one over.

### 3. Bytes move as streams, and `ctx.files`

Bytes move as streams: between code and the store, between the store and an outside service, and between a connected
computer and the store. The names below are part of the Authoring package (ADR 0403).

| Call | What it does |
| --- | --- |
| `write(path, body)` | Writes a file, replacing one already at the path |
| `read(path)` | A stream, with `bytes()` and `text()` for a file of up to 50 MiB |
| `stat(path)` | The file value |
| `list(prefix)` | The files under a prefix, a page at a time |
| `delete(path)`, `deletePrefix(prefix)` | Deletes one file, or every file under a prefix |
| `move(from, to)` | Moves a file to another path |
| `thumbnail(path, width)` | A picture's thumbnail (§4) |
| `pack({ to, from })` | Makes a zip in the store from a list of paths |
| `words(path)` | What is said in a recording, as text (§4) |

- **The body of a `write`** is bytes, text, a stream, an outside response, another of the app's files, or a workspace
  file or a message's attachment within the app's reading Reach (ADR 0409). So a copy never passes through code.
- **A body whose source breaks writes nothing**, and the old file stays. The platform's `write` tells the server that
  the source ended well, and the server stores the file only then. Without that mark a source that broke left half a
  file and told the code it had worked, every time. A length is not enough, since often there is none.
- **`bytes()` and `text()` refuse a file over 50 MiB** with `message_too_large`, because its bytes count against the
  process's memory (ADR 0402). A larger file is read as a stream.
- **Sending a file to an outside service.** Code names the file, alone or inside a form, and the server puts its bytes
  in as it sends (ADR 0408). A stream through code works too. A form that holds the file whole does not: 99 MiB took the
  process past its memory limit. A Step killed while the server sends may have sent the whole file.
- An app's file becomes a Drive file made by the app the same way
  (`packages/engine/src/workspace-apps/made/files.ts`). Creating a Drive file is a piece of Reach (ADR 0409).
- **`pack`** makes the zip in the store, without the bytes passing through code. The zip is at most 1 GiB, a starting
  value, past the limit on one file, so thirty documents of 30 MB fit. The files are stored as they are, not compressed,
  and a pack holds at most 65,535 of them.
- **There is no unpack.** It invites zip bombs, and a small archive can be opened in code.

### 4. Thumbnails, facts and a recording's words

- Code gets a picture's thumbnail at the server's three widths, 96, 480 and 960, for JPEG, PNG and WebP.
- Code gets a file's facts: type, size, width, height and checksum.
- **Code gets the words of a recording**, from the speech engines the server already has for voice messages (ADR
  0100). The server makes the call, and the app holds no key and picks no engine.
  - It answers with the text, or that the words are unavailable and why: no engine on this server, the workspace's
    voice minutes are used up, the recording is too large, or no engine could make it out. It is an answer and not a
    refusal, so an app goes on without the words.
  - It counts in the workspace's voice minutes where the server sets them, and in no person's.
  - The words are kept with the file, so asking again costs nothing.
  - They are outside text to any agent the app hands them to, as the rest of a brief is (ADR 0409).
- There is no transcoding, and no thumbnail of a video or a PDF, in the first version.

### 5. A file on a page: five App kit parts

A page shows a file only from a reference the app's code handed that person in an answer. A reference lasts 1 hour,
a starting value. After it the page asks again.

Five parts join the App kit's first version, on the web and on the phone (ADR 0410):

- **Image.** The host hands a thumbnail's bytes into the frame, and the frame makes its own address for them. An address
  the host made does not load there.
- **File.** A row with "Open", in the product's own viewer outside the frame, and "Download", done by the host.
- **File picker.** Drawn by the host. The bytes go straight to the app's files, and the page gets the paths. It also
  takes what a person pastes or drops on it, a screenshot for one, held to the picker's own limits and not to those of a
  page's message.
- **Sound.** Plays a recording in its place on the page: play, pause, the position and the length. The host plays it,
  one at a time.
- **Recorder.** Drawn by the host, which asks for the microphone as the chat does. The recording goes straight to the
  app's files as the browser or the phone made it, and the page gets the path. The page never hears the microphone. The
  Recorder asks for a kind of recording by name, because one browser names none by itself, and takes the length while
  recording, because two browsers cannot read it from the file afterwards. On the iPhone it makes AAC in an `.m4a` file
  and never Opus. (What each browser records and plays was measured again as it was built: "Decided as pages got sounds".)

One of the app's files never enters the frame whole. What a person pastes or drops passes through it once, on its way
to the host. The Bridge gains the messages these parts need (ADR 0410).

### 6. Opening a file

- An app's file is served as the product serves uploads: as a download, never run in the browser.
- The viewer shows pictures, video, audio and PDFs. Other kinds only download.

### 7. A post's files are copies

- Each file on a post is copied at posting into an ordinary workspace file in that channel, shown as made by the app
  (ADR 0409).
- Whoever reads the channel can open it.
- It stays when the app is deleted. Such a post shows its files as any other post does (ADR 0414).
- The bytes are stored twice.

### 8. Assignments, Visits and workspace files

- **A brief lends its files** to the agent for that Assignment only. The agent reads them with its ordinary tools
  and sees none of the app's other files. An answer's files are copied into the app's files (ADR 0409).
- **A Visit's `download`, `screenshot` and `pdf`** each write a file and return its file value. Each takes the path
  to write, or a default one under `visits/`. `upload` takes a path (ADR 0411).
- **An app never edits a workspace file.** "Can view" stays the only level a file's access dialog offers an app (ADR
  0409). An app that wants to change a file makes a new one.
- **Reading a workspace file is a stream** with no limit of its own (ADR 0409).

### 9. No public links

**A Drive file an app made** follows the Drive's own rule: a person who may change its sharing may publish it at a
public address (ADR 0302, ADR 0309). An app never publishes one itself.

An app's file has no public address. An outside service gets an app's file only when the app sends the bytes to an
approved host (ADR 0408).

### 10. Deleting, and the 7 days

- A deleted file is kept 7 days, a starting value. While kept it is outside the storage count, as the product's trash is
  (ADR 0111). The delete is a mark on the file's record: no bytes move until the 7 days are over.
- The owner, or anyone who holds `manage_apps`, restores it from the app's manage page, and that is an
  audit entry (ADR 0414).
- It is the only net under a bad `deletePrefix`: nothing of the product backs up a folder or a bucket.
- Deleting the app removes all of its files at once, kept deletes included (ADR 0414).

### 11. Taking files out

- The owner, and anyone who holds `manage_apps`, in the audience or not (ADR 0401), can download an app's files as a
  zip, whole or one folder, beside the download of its tables. Each download is an audit entry (ADR 0414). Past 4 GB or
  65,535 files the zip is in the large-archive form (zip64), without which it is written broken and says nothing.
- It stays open during a hold, an App hold included, and in the 7 days before a workspace is purged (ADR 0414).
- **The manage page's Data tab** holds the tables and the files, the downloads of both and the list of deleted files.

### 12. Test runs

A test has a file store of its own beside its Test database, dropped with it. A Test run of a Version that is not
live never reads or writes the app's live files (ADR 0412).

### 13. The limits, and what happens at each

Each number is a Guard and a starting value. ADR 0413 holds them with every other limit, and says who is told.

| Limit | Starting value |
| --- | --- |
| One file | 256 MiB, as a file of the Drive |
| A zip `pack` makes | 1 GiB, 65,535 files |
| A file read whole with `bytes()` or `text()` | 50 MiB |
| An app's files in all | no limit of its own: the workspace's stored bytes bound it |
| Bytes one app writes | 20 GiB a day |
| Files per app | 1,000,000 |
| A page of `list` | 1,000 |
| A path | 512 bytes |
| The File picker | 10 files, 256 MiB each |
| One recording made with the Recorder | 5 minutes, a voice message's own |
| A recording given to `words` | 25 MiB, a voice message's own, and the workspace's voice minutes |
| A post | 10 files, 256 MiB each |
| A brief | 10 files, 50 MiB each |
| A reference handed to a page | 1 hour |
| A deleted file | kept 7 days |
| One file on a server that keeps files in PostgreSQL | 8 MiB |

- **A full store, or the workspace's uploads a day reached,** refuses writes while reads and deletes go on, as the
  App database does (ADR 0404). The codes are `store_full`, which says whether the workspace or the app is full, and
  `limit_reached` for the day.
- **A file over 256 MiB** answers `message_too_large`. It is refused from its size, before any bytes move, wherever
  the size is known.
- **The 20 GiB a day** answers `rate_limited`. It is what stops a runaway loop on a server with no Workspace limit.
- **The 256 MiB is also the limit on a Visit's download and upload** (ADR 0411). One outbound request carries at most
  101 MiB (ADR 0408), so a file of 100 MiB fits with the form around it. A larger one goes out only to a service that
  takes it in parts.
- **The 8 MiB** is for a server that keeps files in PostgreSQL, which is one with neither a folder nor a bucket set
  (ADR 0019). The self-hosting guide says that files over 8 MiB need a folder or a bucket.

### 14. Native mode

In the first version there are no Workspace apps in native mode (the server as Bun with the built-in database, ADR
0060), so there are no App files there (ADR 0401). Native mode's own file storage is unchanged.

## Consequences

- An app can hold media and documents far larger than its code could hold in memory. The bytes pass through code
  only when code asks to read them.
- The build needs five things that do not exist: a streaming write in the file store, on a folder and on a bucket (in
  parts); a route from a connected computer into an app's files (today's reads a file whole and ends as a Drive file);
  an outbound guard that passes a body on as it comes; a sweep of the parts and unfinished uploads a killed server
  leaves; and the five kit parts on the web and on the phone.
- The platform checks that a reference was handed to the person who uses it. Which person is handed which file is
  the app's code's to decide, and nobody reviews that.
- A file on a post is stored twice, and the copy lives by the channel's rules, not the app's. Deleting the app's
  file does not take the copy away.
- With paths, a mistaken write replaces a file for good. The 7 days cover a delete, not a replace.
- A server that keeps files in PostgreSQL gives its apps files of 8 MiB at most. The default compose file keeps
  files in a folder, so a server on it is not held to that.
- Recordings hold people's voices, and `words` sends them to the speech engine the server uses, as a voice message is
  sent. A server of one's own keeps them in (ADR 0100).
- With no transcoding, a recording is sent as the browser made it. A browser that records only WebM or MP4 with Opus makes one
  that WhatsApp's documents don't list, and whether one takes an iPhone's AAC as a voice message is not known, and a browser
  that cannot play a format leaves the person with "Download".
- With no transcoding, an app shows media as it arrived. A picture sent to a WhatsApp number with no thumbnail and
  no dimensions was accepted and opened whole on the phone.
- The Building guide tells an author to pass paths, never bytes, through calls, Steps and events, and to pack with
  `ctx.files.pack` (ADR 0409).
- The product's words for files (the parts' labels, the picker's refusals, the list of deleted files, the
  downloads) are ADR 0416's.

What was measured. Files of 100 and 256 MiB went between an app's code and the store through the App sandbox, on a
folder and on a bucket: 256 MiB were written in 1.6 and 2.2 s and read in 1.2 and 1.0 s, with the app's process at most
46 MB larger, the supervisor 21 and the server 53.

- **Cut in the middle**, by the app, the supervisor or the server killed, no write left half a file. A source that broke
  did, every time, until the end mark of §3.
- **Sent to an outside service**, 99 MiB named by code took 0.27 s and cost the app's process nothing. As a stream
  through code it took 0.37 s.
- **A pack** of 30 files of 30 MB took 2.0 to 3.6 s on a folder and 7.2 to 7.9 s on a bucket. Compressing them took 4 to
  8 times as long and saved nothing.
- **A copy inside the store** of 256 MiB took 64 ms on ext4, 1 ms on a file system that shares blocks and 1.8 s on a
  bucket, none of it through the server.
- **10,000 deletes** took 44 ms as marks, and 7.2 s on a bucket by moving the bytes. A million files are 290 MiB of
  rows.
- **In the sealed frame**, in Chrome, Edge, Chromium, Firefox and WebKit on Linux, a thumbnail handed over as bytes
  showed in 1 to 20 ms, "Open", "Download" and the picker worked after a click inside, and a pasted screenshot of 978 KB
  was stored whole. In Safari on a Mac only some of it was tried.
- **Sounds.** Every one of those browsers and Safari played Opus in Ogg, AAC, MP3 and WebM to the end. Chrome and Edge
  record WebM or MP4 with Opus, Firefox Ogg or WebM, Safari MP4 with AAC. An iPhone simulator played both and records
  AAC.
- **8 MiB in PostgreSQL** took 166 ms to write and 106 MB of the server's memory. In rows of 1 MiB it would take 3 MB,
  which is left for later.

Not yet measured: which recordings a WhatsApp number takes (what its maker's documents say is under "Decided as pages got
sounds"); Opus on an Android phone and on a real iPhone; the picker, a
paste and a download in Safari; a power cut; a real bucket over a real network; `words` with a real engine, the copies of a
post and of an Assignment's files; and a drop from the desktop, which was made by a script. The numbers of §13 that no line here names
are chosen values that nothing has tried.

## Alternatives turned down

- **An app's files as Drive files.** The Drive is browsed, and who sees a file there comes from where it lives. An
  app's file is opened only through the app, whose code decides who sees it.
- **A file as an id the platform gives.** With a path the app chooses, a Step that runs again writes over its own
  file instead of leaving a second one, and code lists and deletes by prefix.
- **A post that points at the app's file.** A reader of the channel could not open a file that only the app's
  audience reaches, and the post would lose its files when the app is deleted.
- **Public links.** An app's file would leave by an address nobody approved. Sending the bytes to an approved host
  keeps every way out inside the app's Reach.
- **Unpack.** It invites zip bombs, and a small archive can be opened in code.
- **A recorder inside the frame.** The sealed frame has no microphone, and a page that could open one would be the
  app listening.
- **A recording's words by an Assignment for each one.** It is an agent's whole run, and its budget, for what a speech
  engine does in seconds.
- **"Can edit" for an app on a workspace file.** An app never changes what a person or an agent made (ADR 0409). It
  makes a new file.
- **A limit on an app's files in all.** The workspace's stored bytes already bound them. The bytes written a day are
  capped instead, which is what stops a loop.
- **A limit on reading one workspace file.** The working number was 32 MiB. A read is a stream, so it has no limit of
  its own.

## Not in the first version

- Unpacking an archive in the store.
- Transcoding, and thumbnails of a video or a PDF.
- An app's files in the workspace's search (ADR 0401).

## Not decided here

- **The default paths** other than a Visit's `visits/`: an answer's file.
- **Whether answers' files count in the 20 GiB a day.** What code writes, copies and packs does, what a person adds from a
  page, and what a Visit downloads, takes a picture of or prints.

## Decided as the store was built

- **The mark that a source ended well** is a request of its own, made by the platform's `write` after the last byte,
  with the size it sent. A file goes in parts of up to 8 MiB, each a request that says where in the file it starts.
  The server keeps the write only when the mark comes, its size is the size that arrived, and the call that began it
  still runs.
- **A replace is one change of a row.** New bytes always go under a key of their own, and the row at the path is
  switched to them in one transaction, with the counts. The old bytes are dropped an hour later, so whoever had begun
  to read them finishes.
- **What a killed server leaves** is a row that says a file was being written. It is swept, with its parts, after an
  hour without one. An app that is killed or a call that ends has it swept at once.
- **`move` replaces what is at the new path**, as `write` does.
- **`deletePrefix("")` is refused.** Every file of an app goes only when the code names a prefix. A prefix is compared
  letter by letter, so `%` and `_` are themselves.
- **A bad path, or a body that is none, is a `TypeError`.** A path with no file is an error with the code `ENOENT`, as
  Node says it, and `stat` answers `null`. Deleting what isn't there is no error. None of these is a refusal of the
  platform's, so no person reads a sentence about them.
- **What a file is said to be comes from its bytes** where they show it: pictures, video, audio and PDFs. A file whose
  name or source claims one of those and whose bytes say otherwise is `application/octet-stream`. Any other type is
  what the name's ending says, and where that says nothing, what the source said, but never a kind a browser would run.
- **The call that sends one is `ctx.files.send(url, { method, headers, body })`.** The body is `{ file, name, type }`
  or a form of texts and files. It is a request of the app's like any other: the same hosts, accounts, rates and
  record. Stand-ins (ADR 0408) are swapped in its address and headers, not in a form's fields. A redirect is answered
  as it came, because following it would send the file twice.
- **`start` and `end` name a part of a file** to send. Without them nothing over 101 MiB could go to a service that
  takes a large file in parts, except through the code.
- **The 20 GiB a day counts every byte the code writes**, its copies and packs too. It is counted by the hour, in a
  row for each app, so no write counts rows.
- **On a bucket of the workspace's own** the bytes a replace or a delete leaves are dropped as here. What a change of
  store leaves in a workspace's old bucket stays there, as its other files' does.
- **A file being written as the workspace changes its store** ends where it began, and the move waits for it before it says
  that it is done.
- **A write in a Step has a receipt** like a write to the App database (ADR 0405). A second try answers what the first
  one was told, though the file was changed since. `send` has none.
- **The copies of a post's files** take their room before a byte is copied: in the workspace's stored bytes, in its uploads
  of the day and in the app's own 20 GiB. The bytes go from store to store and never through the app's code.

What was measured as it was built, on the App sandbox's real service at 2 GB with the server's process held to 1 GB,
by `scripts/app-sandbox-test.sh files 2g`: a file of 256 MiB, and a zip of two of them. "Held" is how much larger the
server's process got at the most with its garbage collected every 50 ms. The times are of a run that didn't do so.

| | On a folder | Held | On a bucket | Held |
| --- | --- | --- | --- | --- |
| Written from a service, in | 7.9 s | 22 MB | 9.0 s | 31 MB |
| Copied, in | 2.8 s | 9 MB | 6.3 s | 22 MB |
| Read by the app, in | 3.5 s | 7 MB | 3.6 s | 6 MB |
| Sent out in four parts of 64 MiB, in | 1.4 s | 69 MB | 0.9 s | 69 MB |
| Two of them packed, in | 7.0 s | 10 MB | 12.5 s | 24 MB |

The app's process grew by 41 MB at the most and the supervisor by 31. Left alone, the server's process grew by up to
244 MB in the same runs: Bun lets garbage lie while memory is free. That is the same for a zip of 512 MiB as for a
file of 256, so it doesn't grow with the file.

## Decided as pages got files

- **What code says.** `ctx.files.show(path)` answers what a page draws a file from: `{ ref, name, type, size, width,
  height }`, or `null` for no file, and takes up to 500 paths at once. `ctx.files.folder("cases/42/")` answers where the
  picker puts files. A place's files are shown by the place's own `show(id)`, under the one rule for what an app reads there
  (ADR 0409 §6). Outside a call from a person's page both references are `null`.
- **A reference is signed, not kept.** It says what it is of (the row of one of the app's files, a place and a file
  there, or a folder's path) and when it ends, and carries a seal made for one person, one app and one workspace, so for
  anyone else it opens nothing. No row holds it, and the server's log writes its address without it. It ends 60 minutes
  after the ten-minute step it was made in, so 50 to 60 minutes, and the same file shown again within ten minutes has
  the same one, which lets a page keep the picture it drew. A Watch that shows files is run again by the host after 40
  minutes.
- **Each use asks again.** The person must still be in the app's audience and the app open to them. An Archived app's
  references open nothing. A Paused app's own files still open and a place's don't, as with its reads. A file that was
  replaced or deleted since answers that it isn't there anymore, and the page is given the new one with its next read.
- **The frame gets a small picture and nothing else.** The host asks the server for one 96, 480 or 960 wide, as `Image` is
  `sm`, `md` or `lg`, four at a time. Only a JPEG, a PNG and a WebP have one. For any other file, a GIF and an SVG too, the
  part draws its kind. "Open" and "Download" send the page's word to the host, which answers nothing.
- **What the product serves** is a download with `nosniff`, a sandboxed policy and `no-store`, whatever the file holds. Its
  viewer reads the bytes itself, and shows only what is drawn as a picture, a video, a sound or a PDF (up to 25 MB).
- **Nothing is sent before the person presses "Add files".** The dialog shows what was chosen, dropped or pasted. The
  page learns the paths only once every file is in the app, all of them together. All their bytes go up before the first
  is put there, so a Cancel meanwhile leaves the app nothing and the page hears nothing was added. Only after one failed
  at that very end does a Cancel tell the page of the ones that are the app's already.
- **The server takes every file as the person presses "Add files"**, and their bytes go one file after another. So the
  hour of what stands for the folder is no limit on how long they take, and an app with no room says so before any byte.
- **A name that is taken gets a number**, "plan (2).pdf", so what a person adds never replaces a file. The app says the
  folder and the person's file says the name, with what a path can't hold taken out.
- **A picker needs a press.** Asked for by the page alone, it opens nothing. Files dropped or pasted on the page bring no
  press the host can see, so they open the dialog once, and not again until the person presses, drags files over the
  window or presses "Add files". The page can do no more than show a dialog of the product's that sends nothing by itself.
- **A Paused app takes no files**, and its picker is locked with the reason.
- **What a person adds counts** in the app's 20 GiB a day and in the workspace's uploads a day and storage, as what code
  writes does. Until it is finished an upload is a file being written, kept for 6 hours and then swept.
- **On the phone** the same parts open screens of the phone app: its camera, its photos, its files and what was copied,
  and its own viewer. A copied picture, a screenshot among them, is pasted on that screen and not on the page: a web
  view hands a page none. What a page asked for is held in memory while its screen is open, so no address holds a
  reference. One file at a time is copied to the phone's cache, and the next one takes its place.

## Decided as pages got sounds

**A recording's length** is read by the server from the file's own bytes, without decoding it: Ogg, WebM, MP4, MP3, AAC,
AMR, WAV and FLAC say it in their pages, blocks, frames or headers. One that says more than a day is taken to say nothing. A browser that records in slices writes a WebM or an MP4 that says no length,
so the server walks its blocks. It is read once and kept on the file's row. Only a sound of 25 MiB or less is read for it on a
page. A longer one says its length as it plays.

**What `words` does.**

- **It counts for the length the bytes say, and never for less than so many bytes can last:** 512 kbit/s, the most that
  Opus has. An app may write a file that says it is empty. One whose length can't be read counts as speech of 16 kbit/s.
- **The minutes must cover all of it.** They are taken in the transaction that takes the recording, so two calls don't share
  the last one. A voice message may still go over by one (ADR 0100): it was recorded already.
- **It is paid once.** Whoever asks meanwhile, a call or a Step, on this server or another, waits for the same answer. The
  minutes stay taken when the file is deleted, and are given back when every engine was away.
- **A fifth reason, `not_asked`.** What only reads (a `query`, a Paused app's page) gets the words that were heard before and
  pays for none, so a page left open spends nothing.
- **Every engine away** is `not_made_out` too, and is asked again no sooner than a minute later. What an engine refused as no
  speech it can read is never asked again.
- **No names go with it.** A voice message is sent with the names of the workspace's agents, people and channels (ADR 0100).
  An app's recording is not: its words go to the app's people, who may not see them all.
- The words go when the file is replaced or deleted, and with it when it moves. A copy is another file, and is heard anew.
  No log has a recording or its words.
- The workspace's switch for voice messages is about the chat, and doesn't turn `words` or the Recorder off.

**What a page asks for** are three messages of the Bridge (ADR 0410 §3): `length`, `sound` and `record`. A reference that
is made up has no length, plays nothing and opens nothing.

**A sound is played by the host,** in the chat's own player, with the address every file of an app has: as a download, for
the person who looks. One plays at a time in the whole product, the chat's voice messages included. It starts only on a
press in the page, and ends when the page closes. The page hears where it stands, and gets no byte of it.

**The recorder is the chat's own,** in a dialog of the product's that says which app gets the recording.

- **The page's button opens it, and the microphone opens on "Record audio" inside it.** The page may call its button
  anything, so the word a person agrees to is ours.
- **Nothing is sent before "Add recording".** It can be paused and listened to first.
- **At 5 minutes it stops and keeps what was said,** counting down over the last 15 seconds. A microphone that goes away
  ends it the same way, and it says so. A refused one says how to allow it.
- **One thing has the microphone at a time.** A call that comes in pauses the recording. On the web, answering one opens the
  call's own page, so the recording ends there and a notice says it was deleted. On the phone it stays and goes on after.
- **On the phone** it is a screen of the app's, and what the app records is AAC in an `.m4a` file. A recording paused by the
  system may come in two pieces. They are joined, and where that fails the page gets both.
- **A Paused app's recorder is locked** with the reason.

**What each records and plays.** Measured on 2026-12-24 with 3 seconds of a tone, in a container on Linux with no network
and no sound card, on the builds Playwright 1.66.1 brings. They are not the browsers people install: these have no AAC
encoder, for one.

| | Records | Names by itself | Plays to its end |
| --- | --- | --- | --- |
| Chromium 161.0.8219.4 | WebM with Opus, MP4 with Opus | nothing until it starts | its own two, Firefox's Ogg. **Not Firefox's WebM** |
| Firefox 162.0.1 | Ogg with Opus, WebM with Opus | Ogg | not measured: it plays nothing without a sound card |
| WebKit 27.2, on Linux | nothing: it has no recorder | | Ogg, both WebMs, MP4 with Opus |

- **So Ogg comes before WebM** in what the recorder asks for, in the chat too: Firefox recorded a WebM that Chromium then
  couldn't play.
- **A file's own word for its length is not to be trusted.** Chromium's WebM says none before it was played. Firefox read
  Chromium's MP4 of 3 seconds as 0.02 to 0.06. The server's reading was within 0.07 s of each.
- Left to choose, Chromium wrote 48 KB for the 3 seconds. The recorder asks for 32 kbit/s, which is 12.5 KB.

**What WhatsApp takes,** by [Meta's own page](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/audio-messages),
read on 2026-12-24. Nothing was sent to it.

| | Kinds | Largest |
| --- | --- | --- |
| A voice message | `.ogg` with Opus alone | its play icon shows up to 512 KB |
| Audio | AAC `.aac`, AMR `.amr`, MP3 `.mp3`, MP4 audio `.m4a`, and Ogg `.ogg` with Opus in one channel | 16 MB |

So a recording made in Firefox is a kind it lists for a voice message, and one made on an iPhone or on Android is a kind it
lists for audio. WebM is on neither list. MP4 with Opus, which is what Chromium makes, isn't spoken of.

**Not measured:** Safari on a Mac, a real iPhone and a real Android phone, recording or playing; Chrome and Edge as people
install them, which may record AAC; Firefox's playing; an iPhone playing Ogg; a call that comes in on a phone while it
records; `words` from a real engine; and whether WhatsApp takes any of these.

**What the WhatsApp inbox of `docs/examples` does with a recording,** since it is an app and the platform transcodes nothing:
its own code takes the Opus out of an MP4 or a WebM and writes it as Ogg with one channel, which is the kind Meta lists for a
voice message. The sound itself isn't touched, and Chromium decoded each result whole, at the length and the tone of what was
recorded. AAC goes out as it is, as audio. By a phone paired with it (ADR 0407) the same goes out, sealed by the app's own code
and with its length, as WhatsApp's voice messages have it. On a real number none of this has been tried.

## Decided as files were taken out

**A deleted file.**

- **The delete marks its row and moves no byte.** It leaves the app's count and the workspace's storage in the same
  transaction. The app's own code finds nothing of it: not by its path, not in a list. Only a person brings it back.
- **A file that was replaced isn't a deleted one.** Its bytes stay an hour for whoever reads them, and nobody restores it.
  The list says so behind its title.
- **At most 1,000,000 deleted files are kept of one app,** beside the 1,000,000 it may have. Past that the oldest go first,
  so a loop that writes and deletes has an end.
- **What its recording said goes with the delete.** A restored one is heard anew, for minutes.
- **After the 7 days** the workers' next minute marks it as nobody's, and its bytes go as those of a replaced one do. It
  can't be restored from the moment its time is over, whether or not that minute came.
- **A change of the workspace's store leaves deleted files where they are,** as the Drive's trash (ADR 0019). A restored one
  is read from there.

**A restore.**

- **Nothing is written over.** Where another file has the path by then, the restored one gets a number, "plan (2).pdf", as a
  file that a person adds does. So do two deleted files of one path, restored together: the last one deleted keeps the
  name. The person is told where the file went, or how many got a number.
- **It takes room.** Past the workspace's storage or the app's 1,000,000 files it is refused, and nothing of it is done. It
  counts in no day's uploads and not in the app's 20 GiB: the bytes come back rather than arrive.
- **One, or all that a search finds.** All of them goes 10,000 to a transaction, asked again by the page until none is left,
  and takes only what was deleted before the list was read. One that is refused on the way leaves the ones before it
  restored, and the list shows what is still deleted.
- **It is open on a hold, and for a Paused and an Archived app.** The 7 days go on meanwhile, so a restore that waited would
  often come too late. It is shut while the workspace waits to be deleted, where only taking out is open (ADR 0414 §4), and
  while it is suspended.
- **Its audit entry says the app and how many,** never a path, which is the app's own data.

**A zip of files.**

- **It is the tables' download with another content:** asked for, written by a job, kept a day from then, for the person who
  asked alone. One of a kind is made at a time for each person and app. The entry in the audit is written as it is asked
  for, and says whether it was of one folder, never which.
- **Its size counts nowhere,** as the tables' doesn't, though it takes as much room again as the files do for that day.
- **It holds nothing up.** It takes no lock and none of the app's places for parts. The files are read a page at a time by
  path, up to 8 small ones side by side, and a large one as it streams.
- **What is in it is what was at each path when its turn came.** A file written meanwhile may be missing. One that is
  replaced or deleted meanwhile is still read, for its bytes stay an hour, and the page is read again after 15 minutes.
- **A store that breaks off** is asked again from where it did, three times, and then the job begins again, four times in
  all. **A file whose bytes the store has lost is left out,** and the person is told how many are.
- **Who may read the app's data is asked again at each page,** so somebody who lost the right in the middle gets no zip.
- **Names are what any computer can open:** a letter that Windows refuses is `_`, a name it keeps for itself gets a `_`, and
  one over 255 bytes is cut before its ending. Two names that differ only in their letters' case get a number. One
  folder's zip begins with that folder.
- **Nothing is compressed,** as in a pack (§3).
- **Where apps are off** the page that is there instead (ADR 0404 §12) offers all of an app's files. One folder and the
  deleted list need apps to be on. The 7 days go on.

What was measured, with a store that made the bytes up: 70,017 files of 4.8 GB, 17 of them of 256 MiB, came out as one zip
that Python's `zipfile` opened and checked whole. The server's process stood at 600 MB as the large ones went through. With
70,000 deleted files, their list took 43 ms, a search 53 ms and a restore of 10,000 some 390 ms, and an app's folders 10
ms, on the in-memory database of the tests. **Not measured:** a zip of hundreds of gigabytes, on a real folder and a real
bucket, and how long one of a million files takes.
