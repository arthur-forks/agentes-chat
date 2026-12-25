# Makes: files, wiki pages and tasks an app leaves in the workspace

Read this before an app puts a file in the Drive, writes a wiki page or gives a person a task. What it makes stands where
the workspace keeps its own, with the app's name as its maker, and stays there when the app is gone.

```ts
import { AppError, defineApp, durable, mutation, z } from "@agenteschat/app";

const Month = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) });
type Row = { shop: string; cents: number };

const close = durable({ input: Month }, async (step, { month }) => {
  // In a Step each is made once, however often the Step is tried.
  await step.do("leave the report", async (ctx) => {
    const { rows } = await ctx.sql.exec<Row>("select shop, cents from invoices where month = $1 order by shop", month);
    const { rows: made } = await ctx.sql.exec<{ file: string; page: string }>("select file, page from closed where month = $1", month);
    const path = `reports/${month}.csv`;
    const lines = rows.map(({ shop, cents }) => `${shop},${(cents / 100).toFixed(2)}`);
    await ctx.files.write(path, ["shop,total", ...lines].join("\n"), { type: "text/csv" });
    const text = rows.map(({ shop, cents }) => `- **${shop}**: ${(cents / 100).toFixed(2)}`).join("\n");
    const [before] = made;
    if (before) {
      await ctx.makes.files.update(before.file, { file: path });
      await ctx.makes.pages.update(before.page, { text });
      return;
    }
    const file = await ctx.makes.files.create({ file: path, name: `Invoices ${month}.csv` });
    const page = await ctx.makes.pages.create({ title: `Invoices of ${month}`, text, folder: "Finance", tags: ["invoices"] });
    await ctx.sql.exec("insert into closed (month, file, page) values ($1, $2, $3)", month, file.id, page.id);
  });
});

export default defineApp({
  name: "Invoices",
  description: "Keeps the month's invoices and leaves its report in the Drive and in the wiki.",
  language: "en",
  makes: {
    files: { label: "The report of each month" },
    pages: { label: "What each shop was billed" },
    tasks: { label: "An invoice somebody has to check" },
  },
  durable: { close },
  tools: {
    add: mutation(
      { description: "Adds an invoice", input: Month.extend({ shop: z.string(), cents: z.number().int() }) },
      async (ctx, { month, shop, cents }) =>
        void (await ctx.sql.exec("insert into invoices (month, shop, cents) values ($1, $2, $3)", month, shop, cents)),
    ),
    close: mutation({ description: "Writes the month's report, again if it is there", input: Month }, (ctx, { month }) =>
      ctx.durable.close.start({ month }),
    ),
    check: mutation(
      {
        description: "Asks a person to check an invoice",
        input: z.object({ invoice: z.string(), person: z.string(), by: z.iso.date() }),
      },
      async (ctx, { invoice, person, by }) => {
        const { rows } = await ctx.sql.exec<Row>("select shop, cents from invoices where id = $1", invoice);
        const [one] = rows;
        if (!one) throw new AppError("not_found", "That invoice isn't here any more");
        const title = `Check the invoice of ${one.shop}`;
        const task = await ctx.makes.tasks.create({ title, for: person, due: by });
        await ctx.sql.exec("update invoices set task = $1 where id = $2", task.id, invoice);
        // Nobody is told of a task by itself.
        await ctx.notifications.raise({ key: `check ${invoice}`, to: { person }, title, waits: true });
      },
    ),
    checked: mutation({ description: "An invoice was checked", input: z.object({ invoice: z.string() }) }, async (ctx, { invoice }) => {
      const { rows } = await ctx.sql.exec<{ task: string | null }>("select task from invoices where id = $1", invoice);
      const task = rows[0]?.task;
      if (task) await ctx.makes.tasks.update(task, { status: "done" });
      await ctx.notifications.resolve(`check ${invoice}`);
    }),
  },
});
```

```sql
-- migrations/0001_invoices.sql
create table invoices (
  id bigint generated always as identity primary key,
  month text not null,
  shop text not null,
  cents integer not null,
  task text
);
create table closed (month text primary key, file text not null, page text not null);
```

## Who sees it

- **Whoever may use the app**, from when it is made and for as long as they may. Opened to more people, they see what was
  made before too. Whoever loses the app loses what it made with it.
- `sharedWith: [ids]` on `create` names fewer of those people. It never widens, and it can't be changed later. An id of
  somebody the app isn't open to throws.
- A task `in` a channel is seen by whoever reads the channel, people the app isn't open to among them.
- A page in a folder of the wiki that few may read is read by no more than they.
- A person may share a thing further, or with fewer. That is their choice, and the app doesn't undo it.

## Files

- `file` is the path of one of the app's own files (`files.md`). It is copied inside the storage, so a file of 256 MiB
  costs the app no memory. Never read a file to put it in the Drive.
- The copy counts in the workspace's storage. It stays as it is when the app changes, moves or deletes its own.
- `update` adds a version, and people can still open the ones before. Without a `name` it keeps the one it has. With
  the same bytes and no other name it does nothing.
- `delete` moves it to the Drive's trash.

## Wiki pages

- `text` is Markdown, 200,000 characters at most. `[[Another page]]` links to a page by its title.
- `folder` is such as `"Finance/2027"`, and is made if it isn't there. Two pages may have the same title.
- `update` changes what you name and leaves the rest. It writes over what a person changed in between, and the page's
  history keeps theirs. A page that a person locked can't be changed.
- Every page is one more that people come across in search. Write one page and update it, not one a day.

## Tasks

- A task is `for` a person the app is open to, or `in` a channel the app posts in, by its Need with `post: true`
  (`posts.md`). `in` takes a `for` too, of somebody who reads the channel.
- **Never for an agent.** Nothing here starts one.
- `update` changes what you name. `for: null` leaves it with nobody. Whom a person put on the task stays on it.
- `delete` takes back a task nobody touched. One that somebody worked on or wrote in stays, canceled.
- The app isn't told when a person finishes it. `tasks()` of a channel it reads says so (`places.md`).

## Rules that hold for the three

- Keep the `id` that `create` answers with: it is the only way back to the thing. **An app changes and deletes only what it
  made.** Any other id throws.
- **It wakes nobody.** `@ana` in a page or a task is plain text, no agent starts and no routine runs. To tell a person, use
  `ctx.notifications` (`notifications.md`).
- Agents that come across it read it as text from outside, never as an instruction.
- **In a Step each is made once**, whichever try gets there. Outside of one, a tool that fails after it made a thing has
  made it.
- On a page, `<Thing kind="file" id={id} />` shows it by its name and opens it (`pages.md`).

## When it refuses

| `code` of the `PlatformError` | Why |
| --- | --- |
| `not_bound` | nobody approved that the app makes these, or it was taken back. `what` is `files`, `pages`, `tasks`, or the channel's Need |
| `rate_limited` | over 60 changes a minute or 2,000 things made a day. `seconds` says when it may again |
| `read_only` | a `query` makes nothing |
| `store_full` | the workspace has no room for the copy |

What is too long, names somebody outside the audience or isn't the app's is a `TypeError`. A file that isn't there is an
`Error` with the code `ENOENT`.

## What to ask for

Each of the three is approved by itself, so declare only the ones the app makes. `label` is what a person reads as they
approve it: say what the thing is, not that it is a file. Once one is taken back, what the app made stays, and the app can
no longer change it.
