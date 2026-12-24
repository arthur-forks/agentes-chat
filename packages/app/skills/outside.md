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
| `message_too_large` | what it sends is over 100 MB |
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
