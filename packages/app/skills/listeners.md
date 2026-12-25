# Listeners: code that keeps running

Read this before an app has to stay connected: a service that sends what happens over one answer that never ends or over a
WebSocket, or anything else that has to be listened to all the time.

Look for something simpler first. A service that can call the app does so at an App webhook (`webhooks.md`). One that is
asked every few minutes is a schedule (`schedules.md`). Work that waits for days is a Durable function (`durable.md`). A
Listener is for what none of them can do, and an app that has one takes memory of the server all day.

```ts index.ts
import { AppError, defineApp, listener, mutation, query, z } from "@agenteschat/app";

const Event = z.object({ id: z.string(), parcel: z.string(), state: z.string() });

export default defineApp({
  name: "Parcels",
  description: "Follows what happens to the parcels of each depot, as it happens.",
  language: "en",
  hosts: ["feed.example.com"],
  listeners: {
    // One copy for each depot somebody follows. `run.key` is the depot.
    depot: listener({ keyed: true }, async (ctx, run) => {
      const { rows } = await ctx.sql.exec<{ last: string }>("select last from depots where name = $1", run.key);
      // Goes on after the last one that was kept, so nothing is lost while nobody listened.
      const response = await fetch(`https://feed.example.com/depots/${encodeURIComponent(run.key)}/events`, {
        headers: { accept: "application/x-ndjson", "last-event-id": rows[0]?.last ?? "" },
        signal: run.signal,
      });
      if (!response.ok || !response.body) throw new AppError("refused", `The feed answered ${response.status}`);
      run.status("Connected");
      let rest = "";
      for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + text).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          if (line === "") continue;
          const { id, parcel, state } = Event.parse(JSON.parse(line));
          await ctx.sql.batch([
            ["insert into parcels (id, state) values ($1, $2) on conflict (id) do update set state = $2", parcel, state],
            ["update depots set last = $1 where name = $2", id, run.key],
          ]);
        }
      }
      // The service hung up. Returning is an ending: the next copy connects again.
    }),
  },
  tools: {
    follow: mutation({ description: "Follows a depot", input: z.object({ depot: z.string().min(1).max(100) }) }, async (ctx, { depot }) => {
      await ctx.sql.exec("insert into depots (name) values ($1) on conflict do nothing", depot);
      await ctx.listeners.depot.start(depot);
    }),
    leave: mutation({ description: "Stops following a depot", input: z.object({ depot: z.string() }) }, (ctx, { depot }) =>
      ctx.listeners.depot.stop(depot),
    ),
    parcels: query({ description: "Every parcel and where it is", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec<{ id: string; state: string }>("select id, state from parcels order by id");
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_parcels.sql
create table depots (name text primary key, last text not null default '');
create table parcels (id text primary key, state text not null);
```

## What the server promises

- **One copy of each key runs, never two**, also while a Version goes live and when a server is lost. So a copy needs no
  lock, and may be the only one that writes a session.
- With `{ keyed: true }` nothing runs until your code starts a key: `ctx.listeners.depot.start(key)`. `stop(key)` stops it.
  `start` on one that runs does nothing. Without `keyed` there is one copy, which runs whenever the app is live, and
  `start()`, `stop()` and `send(message)` take no key.
- Which keys were started is remembered: they come back after a restart, a new Version and a pause. Don't start them again
  yourself.
- At most 50 keys of an app and 200 of a workspace, each of up to 200 characters. One more is refused with `limit_reached`.
  A key is a name people read on the app's "Manage" page: a depot, a mailbox, never a secret.
- After a server is lost, its keys start on another one within half a minute.

## A copy

- It has no time limit. It ends when it returns or throws.
- **Memory is not promised.** The next copy starts with nothing but its key, so whatever it has to know goes in the app's
  tables as it happens, what belongs together in one `ctx.sql.batch`.
- What came while no copy ran is not kept by the server. Ask the service for what was missed, as `last-event-id` does above.
- `run.reason` says why this copy started (`started`, `ended`, `killed`, `new_version`, `new_process`, `resumed`), and
  `run.attempt` which try it is. An app rarely needs either.
- `run.status("Connected")` is a short line people read beside the key. Say what a person would want to know, and change it
  when that changes, not with each message.
- Do little in it. Hand what takes long to a Durable function with a `key`, so that the copy goes back to listening. All of
  the app's calls share one process and its memory, so read a stream piece by piece and never keep it all.
- Nobody is there: `ctx.caller` is no person, and the copy may only do what the app itself may.
- Every wait has to be a real one: a `fetch`, a timer, a query. A loop that computes for 5 seconds without a pause ends the
  whole process, every key with it.

## When it has to stop

`run.signal` fires, with a word in `run.signal.reason`: `new_version`, `new_process`, `paused`, `workspace_hold`, `person`
or `app`. **Then the copy has 10 seconds**, and after them it can ask the server for nothing more.

- Pass the signal on: `fetch(url, { signal: run.signal })`. A copy that throws because of it was stopped, and doesn't count
  as a failure.
- To wait for it yourself, look before you listen. A signal that fired already never fires again:

```ts
await new Promise<void>((done) => {
  if (run.signal.aborted) return done();
  run.signal.addEventListener("abort", () => done(), { once: true });
});
```

- `run.stop("The depot was closed")` ends the copy on purpose, and it isn't started again until your code or a person starts
  the key. The words are shown to people. Use it where trying again can't help. Where it can, return or throw.
- Several times a day all copies may move to a new process, or to another server. That is no failure: they start again
  within seconds.

## When it ends by itself

- It is started again after 1 second, then 2, 4, 8 and so on. The count starts over once a copy ran for five minutes.
- **Five in a row, and that key is Halted.** The app's owner is told, and a person starts it on the app's "Manage" page, or
  a new Version goes live. Your `start` does nothing on it. The other keys go on.
- So don't loop inside the copy to connect again and again: end, and let the server wait. And don't hide an error: the
  message you throw is what a person reads there.
- Five times in a row that the whole process was ended for its memory or for computing, and every key is Halted.

## One that keeps a sign-in

Where the code itself signs in, such as a phone paired by a code, the account is `held()` and its whole example is in
`accounts.md`. Of the Listener there:

- Give it the account's key, so that one copy, and only one, uses each sign-in.
- Pair inside the copy. It writes the code to a table, which the page watches, and the sign-in once it has it.
- Signed out by the service is no failure to try again: clear what you kept, say `needsReconnect(key, reason)` and end with
  `run.stop(reason)`. The page's button starts the key again.
- The account's `onChange` stops the key before it signs out, so nothing dials in again behind it.

## Talking to one that runs

`run.onMessage(handler)` takes what the app's other code sends with `ctx.listeners.depot.send(key, message)`, and what the
handler returns is the answer:

```ts
run.onMessage(async (message) => {
  const { parcel } = Ask.parse(message);
  return { waits: waiting.has(parcel) };
});
```

- Set it before the first `await`. The message comes from the app's own code, maybe of an older Version: check it.
- A message weighs at most 1 MiB, its handler has 30 seconds, and several may run at once.
- **The server keeps no message.** With no copy up, `send` throws `not_running` at once, and `stopping` while it stops. Both
  are worth another try, so send what has to arrive from a Step (`durable.md`).
- A tool that only reads can't start, stop or send.

## Over a WebSocket

The same, where the service speaks both ways. This is a whole app; what a socket may do, and what each of its closings
means, is in `outside.md`.

```ts index.ts
import { AppError, type AppSocket, defineApp, listener, mutation, query, z } from "@agenteschat/app";

const Reading = z.object({ id: z.number().int(), scale: z.string(), grams: z.number() });
const Zero = z.object({ zero: z.string() });

export default defineApp({
  name: "Scales",
  description: "Keeps what the shop's scales weigh, and sets one to zero.",
  language: "en",
  hosts: ["stream.example.com"],
  listeners: {
    scales: listener({}, async (ctx, run) => {
      let socket: AppSocket | undefined;
      run.onMessage(async (message) => {
        if (!socket) throw new AppError("connecting", "The scales are not connected yet");
        socket.send(JSON.stringify(Zero.parse(message)));
      });
      const { rows } = await ctx.sql.exec<{ last: number }>("select coalesce(max(id), 0)::int as last from readings");

      socket = await ctx.openSocket("wss://stream.example.com/readings");
      const closed = new Promise<{ code: number }>((done) => socket?.addEventListener("close", done, { once: true }));
      // One after another, as they came. The first that can't be kept closes the socket, and the copy ends with why.
      let work = Promise.resolve();
      socket.addEventListener("message", ({ data }) => {
        work = work.then(async () => {
          const { id, scale, grams } = Reading.parse(JSON.parse(String(data)));
          const text = "insert into readings (id, scale, grams) values ($1, $2, $3) on conflict do nothing";
          await ctx.sql.exec(text, id, scale, grams);
        });
        work.catch(() => socket?.close());
      });
      const hangUp = () => socket?.close();
      if (run.signal.aborted) hangUp();
      run.signal.addEventListener("abort", hangUp, { once: true });

      // It sends again what came after the last one that was kept.
      socket.send(JSON.stringify({ after: rows[0]?.last ?? 0 }));
      run.status("Connected");
      const { code } = await closed;
      await work;
      if (!run.signal.aborted) throw new AppError("closed", `The scales' service closed the connection (${code})`);
    }),
  },
  tools: {
    zero: mutation({ description: "Sets a scale to zero", input: z.object({ scale: z.string() }) }, async (ctx, { scale }) => {
      await ctx.listeners.scales.send({ zero: scale });
    }),
    readings: query({ description: "What was weighed last", input: z.object({}) }, async (ctx) => {
      const text = "select id, scale, grams::float8 as grams from readings order by id desc limit 100";
      const { rows } = await ctx.sql.exec<{ id: number; scale: string; grams: number }>(text);
      return rows;
    }),
  },
});
```

```sql
-- migrations/0001_readings.sql
create table readings (id integer primary key, scale text not null, grams numeric not null);
```

- Its socket lives through the signal and the 10 seconds after it, so a goodbye still goes out.
- A copy holds at most 4 open. Some clients dial two and keep the first that answers.
- A socket that closes ends the copy, as above. The next one dials again after a wait that grows, which is what the service
  wants of you too.
- Its pings are answered for you. Where a service asks for a word of its own every so often, send it from a timer.

## How it comes to run

- A Version with a new Listener is kept and waits until a person who manages apps lets it keep running. Which hosts it may
  stay connected to is on that request. Another key asks nobody.
- They can take that back. Every key stops, and comes back once it is approved again.
- When a new Version goes live, the copies of the old one stop, then the new ones start. The person who makes it live reads
  how many. A Listener goes by its name: with another name it is a new one, and nobody approved it. So don't rename one.

## What people see of it

- The app's "Manage" page lists each key under "Activity": how it stands, your status line, how it ended last and why.
  Opened, a key has its connections, open and closed, its endings and what `console.log` wrote in it, for 30 days. There a
  person stops it, starts it or has it start anew. A person's stop holds: your `start` does nothing on it until a person
  starts it.
- Never write what a message said, or who sent it, to the log or the status.

## Trying one

- `test_app` starts, stops and restarts one before its Version is live, on data of the test's own, for 15 minutes a start
  (`testing.md`). It says what the Listener logged, how it ended and what it is connected to. An account the app signs in
  to by itself has no sign-in there, so what follows the pairing nobody has tried: say so.
