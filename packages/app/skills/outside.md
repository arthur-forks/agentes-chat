# Calling outside: hosts, what is refused, and doing a thing once

An app calls services on the internet with `fetch`, from its tools and from the Steps of its Durable functions. It calls
only the hosts it declares, and a person approves each before the Version goes live.

```ts
export default defineApp({
  // …
  hosts: [
    "api.example.com",
    "files.example.com:8443",
    "*.shop.example.com",
    { host: "search.example.com", postReads: true },
  ],
});
```

## What to declare

- A host is a name, as in the address: no `https://`, no path, no IP address. The port is 443 unless you name one.
- `*.shop.example.com` is one label in the star's place: `north.shop.example.com`, and neither `shop.example.com` nor
  `a.north.shop.example.com`.
- Declare every host the code reaches, the ones behind a redirect and inside an npm package too. A download often moves
  to another host than the API's: look it up in the service's documentation.
- Declare what the app needs and nothing for later. Each host is a line a person has to trust.
- `publicWeb()` lets the app call any public site. It is for an app whose person gives it addresses to read. The request
  warns of it and leaves it unticked, because the app could then send its data anywhere. Never use it to save yourself
  the names. It doesn't stand in for the hosts you know: declare those by name.
- A Version with a new host is kept and waits. The report says so and the card asks: tell the person what each host is
  for. The Version before goes on working meanwhile. What happens to the request when you build another is in
  `versions.md`. A later Version that calls the same hosts asks for nothing, and
  what was declined is asked again by the next Version that declares it.
- A person may take a host back at any time, on the app's "Manage" page. Calls out to it end at once, and the live Version
  is refused it from then on. The person asks for it again there; building the same Version again isn't needed.

Where a service wants a password, a key or a token, declare an account (`accounts.md`): it has hosts of its own, and the
server adds the secret. Never ask the person to paste one into the app or the chat, and never put one in the source, in a
table or in an address.

## What a call may do

- Only `https`, and only services on the internet. An address inside someone's network is refused, however it is named.
- A `query` only reads, so it may `GET` and `HEAD` and nothing else. `postReads: true` lets it `POST` to that host too:
  say it only of an endpoint that changes nothing, such as a search or GraphQL's queries. The person reads that on the
  request.
- A tool that changes something is offered to agents as one that acts outside, once the app declares a host.
- Send your own headers, `Authorization` and `User-Agent` among them. No cookie is kept between two calls.
- Nothing of the page calls outside: a tool does, and the page calls the tool.
- Pass `ctx.signal`, so that the call ends with yours: `await fetch(url, { signal: ctx.signal })`.

## When it goes wrong

Two things fail, and they are not the same:

- **The platform refused it.** `fetch` throws a `PlatformError`, and trying again gives the same answer unless
  `retryable` is true.

| `code` | Why |
| --- | --- |
| `host_not_approved` | `what` is the host. It isn't declared, nobody approved it, a person took it back, or `reason` says `not_https` or `private` |
| `not_bound`, `needs_reconnect` | an account the call signs in with, in `what`, isn't connected or stopped working (`accounts.md`) |
| `read_only` | a `query` sent something other than a `GET` or a `HEAD` |
| `rate_limited` | over 1,200 requests in a minute, for the whole app: wait `seconds` |
| `limit_reached` | 100 requests are open already. An answer counts until its body is read or cancelled |
| `message_too_large` | what it sends is over 100 MB, or one message of a socket over 8 MiB |
| `paused` | the app is Paused |

- **The service didn't answer.** `fetch` throws `TypeError: fetch failed`, with the system's word in `cause.code`
  (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`). An answer of 404 or 500 is no error: look at `response.ok`.

A library that tries again by itself tries a refused call again too. Turn its retries off, or have it stop on an error
whose `code` is one of these.

A redirect is followed for you, and each hop is a call like any other: one that leads to a host that isn't approved
throws `host_not_approved` with that host. Declare it, or pass `redirect: "manual"` and read the `location` yourself.

Tell people in the app's own words what didn't work. Let a refusal you can't mend through as it is: they read a sentence
for it in their language.

## Large answers

A body comes in pieces and nobody holds it for you. `await response.arrayBuffer()` holds all of it in the app's memory:
for anything that may be large, read `response.body` piece by piece and keep only what you need. A compressed answer
grows as it is read. Always read a body you asked for, or `await response.body?.cancel()`.

To keep an answer as a file, or to send a file out, let the server move the bytes: `ctx.files.write(path, response)` and
`ctx.files.send(url, …)` (`files.md`).

## A connection that stays open

For a service that speaks over a WebSocket. `ctx.openSocket` opens one to a host the app declares:

```ts
const socket = await ctx.openSocket("wss://stream.example.com/prices", { headers: { "x-client": "prices" } });
const answer = new Promise<string>((done, fail) => {
  socket.addEventListener("message", ({ data }) => done(String(data)), { once: true });
  socket.addEventListener("close", ({ code }) => fail(new Error(`closed with ${code}`)), { once: true });
});
socket.send(JSON.stringify({ ask: "coffee" }));
const price = await answer;
socket.close();
```

- **It lives as long as the code that opened it.** In a tool, a Step or a handler it is closed the moment the call is
  over, and what was sent and hasn't left yet is lost. So wait for the service's answer, or `close()` it and wait for its
  `close`, before you return. Only a Listener keeps one open: `listeners.md` has a whole app that does.
- **Add its listeners at once**, before any other `await`: a message that comes before them is missed.
- Messages arrive whole and in order. Text is a string and bytes are an `ArrayBuffer`. They come as fast as the service
  sends them, so do little for each one and keep none.
- One message is at most 8 MiB. Measure what you send, for `send` throws `message_too_large` and the socket stays open.
- `send` never waits. What a slow service hasn't taken yet waits in the app's memory: with much to send, look at
  `socket.bufferedAmount` and go on once it is low.
- `protocols` offers sub-protocols. Offer one only where the service's documentation names it: a service that chooses none
  of those offered fails the opening. `socket.protocol` is the chosen one.
- An account's secret goes in the address, a header or a sub-protocol as in a `fetch` (`accounts.md`), and never in a
  message, where the stand-in would go out as it is. For a service that takes its key in a message, declare the field
  `readable: true`.
- A `query` opens one only to a host with `postReads: true`, since what goes over a socket may change something.
- An app has at most 50 open, a workspace 200, and one copy of a Listener 4.

An npm package that makes a `new WebSocket` for itself gets the same thing, headers included. Where it is refused it hears
an `error` event with the `PlatformError` in `error`, and then a `close` with 1006. Pass no package `ws`: give it the global
`WebSocket`.

An opening that is refused throws a `PlatformError`, one of those above or:

| `code` | Why |
| --- | --- |
| `handshake_failed` | `reason` says how: `tls`, `no_answer`, `protocol`, `unknown`, or `status 401` with the service's number |
| `redirected` | the service sent it elsewhere, which is never followed: look up the right address |
| `too_many_sockets` | as many as may be are open. One that closes makes room |
| `stopping` | the call that asks is over, or the server is about to restart |

When it closes, `code` and `reason` are the service's own, or agentes.chat's:

| `code` | `reason` | Why, and what to do |
| --- | --- | --- |
| 4403 | `host_removed`, `account_removed` | a person took the host or the account back: stop, a new try is refused |
| 1009 | `message_too_big` | the service sent more than 8 MiB in one message |
| 1013 | `too_slow` | the service read less than 512 KiB in a minute while more waited: send less |
| 1012 | `restarting` | the server restarts: open it again, in a Listener by returning |
| 1001 | `call_ended`, `generation_retired` | the code that opened it is over |
| 1006 | | it was cut: the network, or a service that broke the rules |

## Doing a thing once

What takes long, or has to happen even if the page is closed, goes in a Step (`durable.md`). A Step may run more than
once, and the service hears each of them. Your tables are safe, the service isn't. So where a call pays, sends or
creates:

- Send the Step's key, where the service ignores a repeat by one: `"Idempotency-Key": ctx.step.key`. It is the same on
  every try.
- Where it has no such thing, look first whether it was done (ask for the order by your own number), or write down that
  you are about to, so that a second try stops and asks a person. Look for that note with a `select` before you write it:
  a write made again answers as it did the first time, so its answer never tells a second try from the first. Each time
  the body means to call again takes a Step of its own, with a number of its own in the note.
- No answer in time is not a no: the service may have done it. Show the person that nobody knows, and let them decide.
- One call to a Step. With two, the second one failing repeats the first.
