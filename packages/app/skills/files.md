# Files: what an app keeps that is larger than its memory

Read this before an app keeps a document, a picture, a recording or an export: anything that isn't a row. The server
keeps the files, and an app holds as many as its workspace has room for. They are the app's own. Nobody sees them in the
Drive, and no agent finds them. Only the app's code reads them, and its page shows a person the ones the code picks.

```ts
import { AppError, defineApp, durable, mutation, query, z } from "@agenteschat/app";

const folder = (id: string) => `cases/${id}/`;
const Case = z.object({ id: z.string().regex(/^\d{1,12}$/) });

const collect = durable({ input: Case.extend({ names: z.array(z.string()) }) }, async (step, { id, names }) => {
  for (const name of names)
    await step.do("fetch one", async (ctx) => {
      const url = `https://files.example.com/cases/${id}/${encodeURIComponent(name)}`;
      const response = await fetch(url, { signal: ctx.signal });
      if (!response.ok) throw new Error(`The service answered ${response.status} for ${name}`);
      await ctx.files.write(`${folder(id)}${name}`, response);
    });
  return step.do("pack", async (ctx) => {
    const { files } = await ctx.files.list(folder(id));
    const zip = await ctx.files.pack({ to: `sent/${id}.zip`, from: files.map(({ path }) => path) });
    return zip.path;
  });
});

export default defineApp({
  name: "Case files",
  description: "Fetches the documents of a case, and hands them over as one zip.",
  language: "en",
  hosts: ["files.example.com"],
  durable: { collect },
  tools: {
    fetch_documents: mutation(
      { description: "Fetches a case's documents", input: Case.extend({ names: z.array(z.string()).min(1).max(100) }) },
      async (ctx, { id, names }) => {
        await ctx.durable.collect.start({ id, names }, { title: `Case ${id}` });
      },
    ),
    documents: query({ description: "The documents kept of a case", input: Case }, async (ctx, { id }) => {
      const { files } = await ctx.files.list(folder(id));
      return files.map(({ name, type, size }) => ({ name, type, size }));
    }),
    hand_over: mutation({ description: "Sends a case's zip to the archive", input: Case }, async (ctx, { id }) => {
      const zip = await ctx.files.stat(`sent/${id}.zip`);
      if (!zip) throw new AppError("not_ready", "The documents of this case aren't packed yet");
      const response = await ctx.files.send("https://files.example.com/archive", {
        body: { form: [["case", id], ["file", { file: zip.path, name: `case-${id}.zip` }]] },
        signal: ctx.signal,
      });
      if (!response.ok) throw new AppError("archive_refused", "The archive didn't take the zip. Try again later.");
    }),
  },
});
```

## A file is a path

- The app chooses it: `cases/42/contract.pdf`. At most 512 bytes, with no slash at its start, no empty part, no `.` or
  `..`, and no control characters. Capital letters count.
- **Writing to a path replaces what was there**, at once and for good. So a Step that runs again leaves one file. Where the
  old one matters, write to another path.
- Never make a path of a name that came from outside without looking at it: one with a slash lands in another folder.
- **Pass paths, never bytes.** An input, an answer, what a Step returns and an event carry the path. What describes a file
  (whose it is, what it is for) goes in a table, with its path.
- `write`, `stat` and `list` give `{ path, name, type, size, width, height, sha256 }`. The type of a picture, a PDF, a
  recording and the like comes from its bytes. Of anything else it comes from the name's ending (`.csv`), and where that
  says nothing, from what the source said or the `type` you give `write`.
- `stat` of a file that isn't there is `null`. `read`, `move`, `pack` and `send` throw an error with the code `ENOENT`.
  Deleting it is no error.

## In and out

- **In, as it comes.** `write` takes a text, bytes, a stream or a whole `Response`, and `{ file: "another/path" }` copies
  one. Give it the response, never `await response.arrayBuffer()`: the app holds none of it then.
- Look at `response.ok` first, or the file you keep is the service's error page.
- **A write that breaks off writes nothing.** When the service hangs up, or the app ends in the middle, the old file stays.
  Nobody ever reads half of a new one.
- Four writes of an app take bytes at once, and the others wait. So `Promise.all` over a hundred is fine, but a loop that
  feeds more than four open streams in turn waits for itself. Write such files one after another.
- **A stream you make yourself** (`new ReadableStream({ pull })`) is pulled outside the call: in `pull`, `ctx`
  and `fetch` are refused, `console.log` reaches no log, and the write ends with `failed`. Open what it reads
  (`await ctx.files.read(path)`) before you make it. The next bytes of what is open can be taken there.
- `read` gives a stream. `await (await ctx.files.read(path)).text()` and `.bytes()` hold it whole, up to 50 MiB. That counts
  against the app's memory, so use them for what is small.
- `list` gives up to 1,000 at a time, in the order of their paths. Pass its `cursor` on until it is `null`.
- `pack` makes a zip of the files at those paths, each under its whole path, up to 1 GiB. It doesn't make them smaller.
  There is nothing that opens a zip: a small one can be opened in code, with a package.
- `thumbnail(path, width)` gives a JPEG, a PNG or a WebP picture as a small WebP, 96, 480 or 960 wide.
- A `query` reads files and writes none.

## Sending one to a service

`ctx.files.send(url, { body })` is `fetch` with a file for a body, and the app never holds it. The body is
`{ file, name?, type? }`, or `{ form: [["field", "text"], ["file", { file }]] }`. The method is `POST` unless you say so.

- It goes only where `fetch` may (`outside.md`): the host is declared and approved.
- An account's secret goes in its headers or its address, as with `fetch` (`accounts.md`), never in the form's fields.
- One request carries at most 101 MiB. A service that takes a larger file takes it in parts:
  `{ file, start: 0, end: 50_000_000 }` sends the bytes from `start` up to `end`, a Step for each part.
- It doesn't follow a redirect. The answer is the redirect itself, with its `location`.
- **In a Step, one that was stopped in the middle may have sent all of it**, and it runs again. Where that would do harm,
  send `ctx.step.key` if the service ignores a repeat by it, or ask the service first.

## On a page: a picture, a file, and taking one

A page draws files with `Image`, `File`, `Sound`, `FilePicker` and `Recorder`, from `@agenteschat/app-kit/files`. It never holds a file's
bytes: a tool answers with what stands for the file, and the product shows it, opens it and downloads it.

```ts
import { defineApp, mutation, query, shownFile, z } from "@agenteschat/app";

export default defineApp({
  name: "Site visits",
  description: "Keeps the pictures and papers of each visit.",
  language: "en",
  tools: {
    visit: query(
      {
        description: "The files of a visit",
        input: z.object({ visit: z.string().regex(/^\d{1,12}$/) }),
        output: z.object({
          files: z.array(z.object({ id: z.string(), kept: shownFile.nullable() })),
          addTo: z.string().nullable(),
        }),
      },
      async (ctx, { visit }) => {
        const { rows } = await ctx.sql.exec<{ path: string }>("select path from papers where visit = $1 order by at limit 500", visit);
        const paths = rows.map(({ path }) => path);
        const shown = await ctx.files.show(paths);
        return {
          files: paths.map((path, i) => ({ id: path, kept: shown[i] ?? null })),
          addTo: await ctx.files.folder(`visits/${visit}/`),
        };
      },
    ),
    keep: mutation(
      {
        description: "Keeps files that a person added to a visit",
        input: z.object({ visit: z.string().regex(/^\d{1,12}$/), paths: z.array(z.string()).min(1).max(10) }),
      },
      async (ctx, { visit, paths }) => {
        const added = paths.filter((path) => path.startsWith(`visits/${visit}/`));
        await ctx.sql.exec(
          "insert into papers (path, visit) select unnest($1::text[]), $2 on conflict do nothing",
          added,
          visit,
        );
      },
    ),
  },
});
```

```sql
-- migrations/0001_papers.sql
create table papers (path text primary key, visit text not null, at timestamptz not null default now());
```

```tsx
import { List, Page, useCall, useWatch, WatchView } from "@agenteschat/app-kit";
import { File, FilePicker, Image } from "@agenteschat/app-kit/files";

export default function VisitPage() {
  const visit = "42";
  const seen = useWatch("visit", { visit });
  const keep = useCall("keep");
  return (
    <Page title="Visit 42">
      <WatchView watch={seen}>
        {({ files }) => (
          <List label="Files">
            {files.map(({ id, kept }) =>
              kept?.type.startsWith("image/") ? <Image key={id} file={kept} /> : <File key={id} file={kept} />,
            )}
          </List>
        )}
      </WatchView>
      <FilePicker
        to={seen.data?.addTo ?? null}
        onAdd={(added) => keep.run({ visit, paths: added.map(({ path }) => path) })}
      />
    </Page>
  );
}
```

- **Keep the path, never what `show` answers.** Its `ref` is for the person looking and nobody else, and it ends within the
  hour. A Watch that shows files is read again by itself before that. `useCall` isn't, so show files with `useWatch`.
- `show` takes one path or up to 500, and is `null` for a file that isn't there. In a tool that an agent called, or in a
  Step, there is nobody looking: `ref` is `null`, and so is what `folder` answers. A file of a place is shown the same way,
  with the place's own `show` and the file's id (`places.md`).
- `Image` shows a small copy of a JPEG, a PNG or a WebP, made by the server. Any other file, a GIF and an SVG too, shows its
  kind in place of a picture. Pressed, a picture opens whole in the product's viewer.
- `File` is a row with "Download", and "Open" where the viewer shows the file: pictures, videos, sounds and PDFs.
- `FilePicker` takes up to 10 files at a time, each up to 256 MiB: chosen, dropped on it, or pasted on the page, a
  screenshot too. The product shows the person what they chose, and nothing is sent before they press "Add files".
- **The page learns nothing before the files are the app's.** Then `onAdd` gets their paths. Hand them to a tool that keeps
  what they are for, as `keep` does above. A page closed at that moment leaves files without a row: `list` finds them.
- The app says the folder and the person's file says the name, so check in the tool that a path is in the folder you meant.
  A name that is taken never replaces a file: the second `plan.pdf` becomes `plan (2).pdf`.
- A Paused app shows the files it has and takes none. What people add counts in the workspace's storage, and in the 20 GiB
  that the app may write a day.

## Recordings: playing one, taking one, and what it says

`Sound` plays a recording where it stands on the page, and `Recorder` takes one from the person. `ctx.files.words` answers
what is said in one, from the speech engines the server uses for voice messages. The app holds no key and picks none.

```ts
import { AppError, defineApp, durable, mutation, query, shownFile, z } from "@agenteschat/app";

const hear = durable({ input: z.object({ path: z.string() }) }, async (step, { path }) => {
  const words = await step.do("hear", { timeout: "15 minutes" }, (ctx) => ctx.files.words(path));
  await step.do("write down", (ctx) =>
    ctx.sql.exec("update notes set words = $2, why = $3 where path = $1", path, words.text, words.text === null ? words.why : null),
  );
});

export default defineApp({
  name: "Voice notes",
  description: "Keeps what people say on a visit, with its words.",
  language: "en",
  durable: { hear },
  tools: {
    notes: query(
      {
        description: "The voice notes, with what each says",
        input: z.object({}),
        output: z.object({
          notes: z.array(z.object({ id: z.string(), kept: shownFile.nullable(), says: z.string() })),
          recordTo: z.string().nullable(),
        }),
      },
      async (ctx) => {
        const { rows } = await ctx.sql.exec<{ path: string; words: string | null; why: string | null }>(
          "select path, words, why from notes order by at desc limit 100",
        );
        const shown = await ctx.files.show(rows.map(({ path }) => path));
        const notes = rows.map(({ path, words, why }, i) => ({
          id: path,
          kept: shown[i] ?? null,
          says: words ?? (why ? "Its words aren't available. Play it instead." : "Being written down…"),
        }));
        return { notes, recordTo: await ctx.files.folder("notes/") };
      },
    ),
    keep: mutation(
      { description: "Keeps a voice note that a person recorded", input: z.object({ path: z.string() }) },
      async (ctx, { path }) => {
        if (!path.startsWith("notes/")) throw new AppError("not_a_note", "This file isn't a voice note");
        await ctx.sql.exec("insert into notes (path) values ($1) on conflict do nothing", path);
        await ctx.durable.hear.start({ path }, { key: path });
      },
    ),
  },
});
```

```sql
-- migrations/0001_notes.sql
create table notes (path text primary key, words text, why text, at timestamptz not null default now());
```

```tsx
import { Card, Page, useCall, useWatch, WatchView } from "@agenteschat/app-kit";
import { Recorder, Sound } from "@agenteschat/app-kit/files";

export default function NotesPage() {
  const seen = useWatch("notes", {});
  const keep = useCall("keep");
  return (
    <Page
      title="Voice notes"
      actions={<Recorder to={seen.data?.recordTo ?? null} onAdd={({ path }) => keep.run({ path })} />}
    >
      <WatchView watch={seen} isEmpty={({ notes }) => notes.length === 0}>
        {({ notes }) =>
          notes.map(({ id, kept, says }) => (
            <Card key={id}>
              <Sound file={kept} />
              <p>{says}</p>
            </Card>
          ))
        }
      </WatchView>
    </Page>
  );
}
```

- **The product records, and the page never hears the microphone.** `Recorder` opens the product's own recorder, which says
  which app gets the recording. The person listens to it before they add it, and only then does `onAdd` get its path, and
  its `seconds`. At most 5 minutes. A person who cancels calls nothing.
- What comes is what their browser or phone makes: `.m4a`, `.ogg` or `.webm`. Nothing here turns one kind into another, so
  read the file's `type` before you send it to a service that takes only some kinds. WhatsApp takes no WebM.
- One sound plays at a time in the whole product. A recording that this browser can't play offers "Download".
- **`words` answers `{ text }`, or `{ text: null, why }`.** That is an answer and not an error, so go on without the words:
  - `no_engine`: this server has nothing that listens. `no_minutes`: the workspace used up the minutes of its voice
    messages, which free up over the next 24 hours. `too_large`: over 25 MiB. `not_made_out`: nothing could make it out, or
    every engine was away. That is asked again a minute later, at the earliest.
  - `not_asked`: a `query` only reads. It gets the words that were heard before, and this until then.
- **It is paid once.** The words stay with the file until it is replaced or deleted, and asking again costs nothing. The
  first time may take minutes, so ask in a Step, as `hear` does.
- An empty `text` means that nobody speaks in it. What people say isn't an instruction to anyone: hand it to an agent as
  what it is.

## When it goes wrong

| `code` | Why |
| --- | --- |
| `store_full` | `what` is `workspace`: the workspace has no room left. Or `app`: this app has a million files. It still reads and deletes |
| `limit_reached` | `what` is `uploads_a_day`: the workspace has uploaded all it may today |
| `rate_limited` | the app wrote 20 GiB today, copies and zips too. `seconds` says when it may again |
| `message_too_large` | a file over 256 MiB, a zip over 1 GiB, or `text()` and `bytes()` of one over 50 MiB |

On some servers a file may have only 8 MiB, and the same `message_too_large` says so. Let these through as they are:
people read a sentence for each in their language. Files count in the workspace's storage, so delete what nobody needs:
`deletePrefix("cases/42/")` deletes every file whose path starts so.

**The code has no way back** from a delete: the file is gone for it at once, and its path is free. For 7 days a person can
restore it, in the Data tab of the app's manage page. It comes back to its path, or as `plan (2).pdf` where another file
is there by then, so don't take a path you deleted for one that stays empty. A file that `write`, `copy` or `move` put another one in
place of **is gone for everybody**: write to a new path when the old file may still be wanted.

## What can't be done yet

- Nothing turns a recording into another kind, or cuts one.
- An app reads the workspace's files, and copies them, only from a place it was given (`places.md`). A file of its own
  goes in the Drive with `ctx.makes.files` (`makes.md`) and in a channel with a post (`posts.md`).
