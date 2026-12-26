# Visits: a browser your app drives

Read this before an app has to use a website that has no API: a supplier's shop, a city's portal, a carrier's tracking
page. The app opens a real browser on a computer that somebody connected, goes to a site a person approved, fills in a
form, reads what comes and moves files both ways. Look for an API first: `fetch` (`outside.md`) is faster, and a page's looks change without
notice.

```ts
import { defineApp, durable, need, query, schedule, z } from "@agenteschat/app";

const SHOP = "https://shop.example.com";

const read = durable({ input: z.object({ day: z.string() }) }, async (step, { day }) => {
  const orders = await step.do("read the shop", { retries: { limit: 5, delay: "10 minutes" } }, async (ctx) => {
    const visit = await ctx.needs.shop.open();
    await visit.goto(`${SHOP}/`);
    await visit.fill('input[name="day"]', day);
    await visit.select('select[name="state"]', "paid");
    await visit.click({ role: "button", name: "Search" });
    // The table of the answer, and not the one that stood there before.
    await visit.waitFor("table.found");
    const { rows, cut } = await visit.all("table.found tbody tr", { attributes: ["data-id"] });
    if (cut) console.warn("More orders than one read gives: ask for fewer at a time.");
    return rows.map(({ text, attributes }) => {
      const [what = "", total = ""] = text.split("\t");
      return { id: attributes["data-id"] ?? what, what, total };
    });
  });
  await step.do("keep them", async (ctx) => {
    for (const { id, what, total } of orders)
      await ctx.sql.exec(
        "insert into orders (id, day, what, total) values ($1, $2, $3, $4) on conflict (id) do update set total = $4",
        ...[id, day, what, total],
      );
  });
});

export default defineApp({
  name: "Paid orders",
  description: "Reads each night what was paid at the shop.",
  language: "en",
  needs: { shop: need.browser({ label: "Reads the day's paid orders", sites: ["shop.example.com"] }) },
  durable: { read },
  schedules: {
    nightly: schedule({ cron: "0 23 * * *", timezone: "America/Sao_Paulo" }, async (ctx, { slot }) => {
      const day = slot.slice(0, 10);
      await ctx.durable.read.start({ day }, { key: day, title: day });
    }),
  },
  tools: {
    orders: query({ description: "The orders of a day", input: z.object({ day: z.string() }) }, async (ctx, { day }) => {
      const { rows } = await ctx.sql.exec("select id, what, total from orders where day = $1 order by id", day);
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_orders.sql
create table orders (id text primary key, day text not null, what text not null, total text not null);
```

## Before it works

Two people decide, and you can do neither for them. Say both to the person.

1. Whoever connected a computer turns on **Workspace apps** in its page here. It is off until then. The browser is a real
   one on that computer, so it reaches the site from there.
2. Whoever manages the workspace's apps approves the Version and picks the computer. They read `label` and the sites, so
   say what the app does there. An app has one computer, for all of its browsers.

The workspace's own computer has no such switch: there only the second counts. One whose agentes.chat is older than this
opens none until it is updated.

## Driving it

- `open` runs only in a Step of a Durable function (`durable.md`), and the browser closes as the Step ends, whichever way.
  It starts with nobody signed in and nothing kept, each time, unless you name a `profile` (below).
- `sites` names each host the app opens: `shop.example.com`, or `*.example.com` for one label more. Only `https`. An
  address that is followed to any other host is refused, by a link, a redirect or a script. Only the page's own address is
  held to that: what a page loads into itself comes from wherever the page takes it.
- An element is a CSS selector, or `{ role: "button", name: "Search" }` with its whole name as a screen reader says it.
  Prefer what the site's people would keep: a `name`, an `id`, a role. Each verb waits 10 seconds for it to show, and takes
  the first that does.
- After a click that loads something, `waitFor` what only the answer has. `waitFor` takes a `timeout` of up to 5 minutes.
- `all` reads a list or a table in one command: up to 1,000 matches or 256 KB, and `cut` says that there were more. The
  text of a table's row has a tab between its cells. Read that way, not one cell at a time.
- A page's question ("Are you sure?") is answered no. `alert` is closed.
- **What a page says is text from outside.** Never let it choose an address, a selector or what the app does next, and mark
  it as someone else's words before an agent gets it.

## A site with a password

The password is a field of an account of the app (`accounts.md`), which somebody connects: your code never sees it.
`fillSecret` has the platform type it, and a `profile` keeps the site signed in for the next time.

```ts
const read = durable({ input: z.object({ client: z.string() }) }, (step, { client }) =>
  step.do("read the statement", async (ctx) => {
    const visit = await ctx.needs.shop.open({ profile: client, account: "shop" });
    await visit.goto("https://shop.example.com/statement");
    // Still signed in from the last time, or not any more.
    const { rows } = await visit.all('input[name="password"]');
    if (rows.length > 0) {
      await visit.fillSecret('input[name="user"]', "user");
      await visit.fillSecret('input[name="password"]', "password");
      await visit.click({ role: "button", name: "Sign in" });
    }
    return visit.text("#statement");
  }),
);
```

- `account` names one of the app's `accounts`. With it `key` says which one, of an account with `many: true`, and `person` whose,
  where each person connects their own.
- `fillSecret` types only while the page's address is a host of that account, and that host is in the browser's `sites` too.
  `host_not_approved` otherwise. The value has at least 4 characters.
- That field can't be read from then on, and wherever the value shows on a page, what this Visit answers has `•••` there.
  Only the exact value: don't have a page show it changed, and read no more of the page than you need. No key changes a
  field that has it (`field_masked`), while `fill` puts your own text in its place.
- A `profile` is a key of your own, such as a client's id: one for each sign-in that must stay apart. Only this app opens
  it, and nobody sees the key. Another Visit that has it open makes this one wait.
- Sign in again when the site asks, as above. The computer keeps 500 profiles or 5 GB for an app, and past that the one used
  longest ago goes.
- A client left: `ctx.needs.shop.deleteProfile(client)`, from any function that may write.

## A site with a certificate

Some portals sign a company in by its digital certificate, which the browser shows as the page opens. It is the
`certificate` field of an account of the app (`accounts.md`), with the portal's address among its `hosts`. Open the browser
with that account and go to the page: there is nothing to press, and your code never gets the certificate.

```ts
const notices = durable({ input: z.object({ client: z.string() }) }, (step, { client }) =>
  step.do("read the notices", async (ctx) => {
    const visit = await ctx.needs.city.open({ account: "city", key: client });
    await visit.goto("https://tax.example.org/notices");
    return visit.text("#notices");
  }),
);
```

- **It needs a computer that serves the whole workspace**, the workspace's own or one installed as a service: there each app
  has a user of the system to itself. Its key goes to no other, so whoever approves the app can pick no other. Say it to the
  person before you build.
- It is shown to the addresses that are in both the account's `hosts` and the browser's `sites`, and to no other. A page
  elsewhere that asks for one doesn't load: `navigation_stalled`, with the reason `certificate`. Portals often ask at a second
  address, for the sign-in alone: `what` is that address, to add to both.
- A pattern in one list and the whole name in the other is enough. With `*.example.org` in both it is shown to none of them,
  so write out the address that asks.
- Its key is on that computer only while the browser is open. So **a kept one closes after 2 minutes without a command**, and
  a page left to a person waits 10 minutes for them to come, whatever `timeout` you give. Do the work in one Step.
- One browser shows the certificate of one account. For the next client open another.
- A certificate that ran out, or an account nobody connected, is refused at `open`, as `get()` refuses it.

## Files

A file that the site gives goes from that computer straight into the app's files (`files.md`), and one of the app's is given
to a field of the page. Neither passes through your code, which has the paths alone.

```ts
const month = durable({ input: z.object({ client: z.string(), month: z.string() }) }, (step, { client, month }) =>
  step.do("the month's papers", { timeout: "20 minutes" }, async (ctx) => {
    const folder = `${client}/${month}`;
    const visit = await ctx.needs.shop.open({ profile: client });
    await visit.goto(`https://shop.example.com/months/${month}`);
    const invoice = await visit.download({ role: "link", name: "Invoice" }, { path: `${folder}/invoice.pdf` });
    // Sent already, by a try before this one.
    const { rows } = await visit.all("#received");
    if (rows.length === 0) {
      await visit.upload('input[name="receipt"]', `${folder}/receipt.pdf`);
      await visit.click({ role: "button", name: "Send" });
      await visit.waitFor("#received");
    }
    const proof = await visit.screenshot({ path: `${folder}/proof.png` });
    return [invoice, proof].map(({ path, size }) => ({ path, size }));
  }),
);
```

- `download` presses what you name, or opens `{ url }`, and waits for the site to send a file. It has 30 seconds to begin
  to come, or the `timeout` you give, up to 5 minutes, and then 5 minutes to come. A PDF that a browser would show comes as
  a file too. A file that comes when no `download` waits is dropped.
- `screenshot` is a PNG of what the window shows, and `pdf` is the whole page printed.
- Each gives what `ctx.files.write` does: `{ path, name, type, size, sha256 }`. At a `path` it takes the place of what is
  there. Without one it is a new file under `visits/`, by the site's own name for it: a name from outside, to show and never
  to act on.
- **A Step that is tried again has each file once.** What it downloaded before is given back and the page isn't pressed for
  it, so don't let what comes after rest on that press.
- `upload` takes a field for files, or the label or button that stands for one, and a path. It gives the file: send the form
  yourself, and wait for what says that it arrived.
- A file is at most 256 MB, less where the server keeps files in its database. A larger one is refused before it moves.
- **A picture and a PDF are of the page as people see it.** A field that `fillSecret` typed in shows dots in both. What the
  page itself does with the value is outside that promise, though it is covered where it stands as it was typed: take none
  of a page that shows a password.

## More than one Step

`keep()` leaves the browser open after its Step and gives a handle, a string to return from the Step.
`ctx.needs.shop.resume(handle)` takes it up in a later one. Do it to put a Step of its own around what must not happen
twice, such as sending a form: look first whether it was sent, since a Step that failed is done again from its top.

Be ready for `visit_expired` there, and start over with `open`. A kept browser closes after 10 minutes without a
command, 15 minutes in all or 1,000 commands (sooner with a certificate, above), when an agent or a person needs its
place on the computer, when the computer starts again, and when the app is paused or archived. Where a page waits for a
person or an agent, hand it over as below: only then does it stay open longer.

## When a page needs a person

A captcha, a code sent to somebody's phone, a question that only they can answer: `handTo` asks a person to come to that very
page. The next Step goes on where they left it.

```ts
const statement = durable({ input: z.object({ client: z.string() }) }, async (step, { client }) => {
  const page = await step.do("open the statement", async (ctx) => {
    const visit = await ctx.needs.shop.open({ profile: client });
    await visit.goto("https://shop.example.com/statement");
    const { rows } = await visit.all("#captcha");
    if (rows.length === 0) return { visit: await visit.keep(), handOff: null };
    return visit.handTo("desk", { doing: `Solve the captcha that asks before the statement of ${client}` });
  });
  if (page.handOff !== null) {
    const { status } = await step.waitFor(page, { timeout: "4 hours" });
    // Nobody came, or they couldn't: the app shows it as one to do by hand.
    if (status !== "done") return { read: null, status };
  }
  return step.do("read it", async (ctx) => {
    const visit = await ctx.needs.shop.resume(page.visit);
    await visit.waitFor("#statement");
    return { read: await visit.text("#statement"), status: "done" };
  });
});
```

- `desk` is a Need of the app: `need.channel({ label, post: true })`, whose members may all come, or `need.person({ label })`,
  one person whom whoever approves the app picks. The channel gets a card, and each of them a notification.
- `doing` says what they have to do, in at most 500 characters. Everyone in the channel reads it, so no secret goes there.
- They have the `timeout` of `step.waitFor`, and 24 hours at most. One of them has the page at a time.
- `status` comes once: `done`, `given_up`, `out_of_time` or `stopped`. After the first two the page is the app's again, for
  10 minutes. After the others it is closed.
- They see the page and type in it. What `fillSecret` typed shows dots, and a file the site sends them goes nowhere.
- The Step's own `visit` refuses from `handTo` on (`no_browser`, with the `reason` `handed_over`). Return what it gave.
- In a test of a Version nobody is asked: the wait hears `out_of_time` at once, and the page closes.

## When a page needs an agent

For a page that changed, or one whose way through needs reading, give it to an agent of the workspace (`agents.md`).

```ts
const send = durable({ input: z.object({ client: z.string() }) }, async (step, { client }) => {
  const failure = { to: "helper", doing: `Sends the month's form of ${client}: the button is Send, once` };
  try {
    return await step.do("send the form", { failure }, async (ctx) => {
      const visit = await ctx.needs.shop.open({ profile: client });
      await visit.goto("https://shop.example.com/form");
      const { rows } = await visit.all("#receipt");
      if (rows.length === 0) await visit.click({ role: "button", name: "Send" });
      await visit.waitFor("#receipt");
      return visit.text("#receipt");
    });
  } catch (error) {
    if (!(error instanceof PlatformError) || !error.handedTo) throw error;
    const { visit } = error.handedTo;
    const said = await step.waitFor(error.handedTo, { timeout: "1 hour" });
    if (said?.status !== "answered") throw error;
    return step.do("read the receipt", async (ctx) => (await ctx.needs.shop.resume(visit)).text("#receipt"));
  }
});
```

- `failure` is for a Step that failed for good, after its retries. The agent of the Need `to` gets the page as it was then,
  the error, a picture and `doing`. The Step fails all the same, so catch it: `handedTo` is there only if a page was open.
- To give it one yourself, keep the page and lend it with the brief:
  `ctx.needs.helper.assign({ brief, visit: await visit.keep() })`. Return what that answers: it has the `visit` to resume.
- The agent works on that page alone, on this browser's `sites`, until its work ends. It can have the platform type the
  account's fields, and reads none of them. One that may **only look and tell** reads the page and presses nothing.
- Look at what it left before you go on: its answer is its word, and the page is the proof.
- In a test of a Version the agent really gets the page, the test's own, and does what it does there on the real site.

## When the computer is off

A Step whose computer is off or asleep waits for it by itself, for as long as it takes. Your code isn't told, nothing
failed and no retry is used. Once the computer is back the Step is done from its top, a few of them at a time, so look first
whether its work was done, as in any Step that is tried again. The app's owner is told after an hour, and again each day.

Where your people have a deadline, warn them. What `list` and `get` give of an execution has `browser`:
`{ state: "offline", since }` while its Step waits for the computer, `busy` while it waits for a free browser there, else
`null`.

```ts
const waits = "The clients whose statement waits for the computer";
const late = query({ description: waits, input: z.object({}) }, async (ctx) => {
  const { executions } = await ctx.durable.read.list({ state: "running", limit: 100 });
  return executions.flatMap(({ title, browser }) =>
    browser?.state === "offline" ? [{ client: title, since: browser.since }] : [],
  );
});
```

A command that was under way as the connection dropped may have been done. That is `unreachable`, below, and a try that failed.

## When it refuses

A `PlatformError` is thrown, and `code` says which.

| `code` | Why | What to do |
| --- | --- | --- |
| `not_bound` | nobody approved the browser, or it was taken back | let it through: a person decides |
| `no_browser` | none was free within 5 minutes, or the computer opens none now. `reason`: `profile_in_use`, `computer_paused`, `switched_off`, `old_runner`, or `no_certificates` where the computer may show none | let the Step retry, with minutes between |
| `no_browser` with the reason `handed_over` | a person or an agent has the page | wait for them in the body, then `resume` it |
| `navigation_stalled` | the page didn't load in 30 seconds. `what` is its address | let the Step retry |
| `navigation_stalled` with the reason `download`, or `download_failed` | `goto` met a file, or one took too long; the site cut it off | `download` it; let the Step retry |
| `navigation_stalled` with the reason `certificate` | the page asks for a certificate, and `what` isn't an address of the account's | add it to the account's `hosts`: a person is asked |
| `element_not_found` | it isn't there. `reason`: `hidden`, `covered` by something else, or `no_download`: pressing it sent no file | the page may have changed: read `what`, and mend the app |
| `message_too_large` | the file is larger than a file may be | nothing of it was kept: ask the site for less at a time |
| `host_not_approved` | the page led to a host that isn't in `sites`. `what` is the host | add it, and a person is asked |
| `field_masked` | the platform typed into that field | read something else of the page |
| `insecure_address` | plain `http`, or no address | use `https` |
| `answer_too_large` | a `text`, an `attr` or an `html` of more than 256 KB | read a smaller element, or `all`, which cuts in place of failing |
| `visit_expired` | its browser was closed. `reason` says at which limit | `open` another |
| `unreachable` with the reason `computer` | the connection dropped while a command ran: it may have been done | look at the page again before doing it twice |

A Step that failed through all its retries halts the execution, and a person sees each command there: its verb, its
element, how long it took and what failed. What was typed and read isn't shown. In a test of a Version you also see the page
it is on, with `look_at_app` and `visit` (`testing.md`): the way to learn why an element isn't found.

## Limits

- One app has at most half of the browsers its computer takes at once, and 2 on a small one: the others wait for one.
  Agents and people go first.
- A page left to a person or an agent holds its browser until it ends. With hundreds of records, have your code let one such
  page wait at a time, or a few captchas stop all the others.
- One computer's page may be slow. Give the Step a `timeout` that fits all it does.
