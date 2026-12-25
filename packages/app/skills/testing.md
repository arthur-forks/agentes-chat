# Testing: run a Version on data of its own before people use it

Read this before you tell a person that an app works, and before you make a Version live that others will use.

`test_app` runs one piece of a Version now and says what came of it. `query_app_test_data` looks into the tables it worked on,
and fills them.

## Which data it runs on

| The Version | What a try works on |
| --- | --- |
| Isn't live | Data of its own, begun empty by its App migrations, with files of its own. Nothing in it is the app's. |
| Is live | The app itself. Trying it is using it: what it writes stays, and what it posts is read by people. |

So keep a change with `build_only` of `change_app`, try that number, and publish it once it does what was asked. A Draft's
Version is live as soon as it is built, so its tries write in the Draft, which only its owner uses.

On the live Version of an app others use you call only its tools, and a person is asked first about one that changes
something. In a Draft you also fire its schedules and send it made-up calls and messages.

## What is real in a test

**Calls to outside services are real.** They go to the approved hosts with the app's connected accounts, and what they do
there happens: a payment is charged, an email is sent, a row is deleted. No service knows that it is a test.

- Before a try that would send, charge or delete something outside, tell the person what it will do and to whom, and wait
  for their yes. Better, give the tool an input that harms nobody: the service's own test customer, or their own address.
- Read the list of real calls in the answer, and tell the person of any that did something.
- Work the app gives an agent is really done by that agent, whose brief says that it is a test. It uses AI, and what it
  changes is changed.

**Everything people would get is written down and given to nobody.** Posts, notifications, and the files, pages and tasks of
`ctx.makes` come back in the answer with their content. The app's code goes on as if they had it: it gets
an id, and may edit or delete what it "posted". Nobody answers it, so send the answer yourself with `run: "message"`.

What it reads of the workspace is the real thing, in the places a person gave the app.

## What it runs

| `run` | What it does |
| --- | --- |
| `tool` | Calls the tool `name` with `input`, as the person who asked would on the page. `as_agent` calls it as an agent does. |
| `schedule` | Fires it now. `firing.slot` is the moment it stands for, and `missed` how many it passed over. |
| `webhook` | Hands it a made-up `call`, signed as it asks. `signature: "invalid"` or `"missing"` shows that it is refused. |
| `message` | Hands it a made-up `message`, as if somebody wrote it in the channel of the Need `name`. |
| `listener` | Starts, stops or restarts it. It runs for 15 minutes a start and never starts by itself. The app's code may start it too, and gives it no more time. |
| `execution` | Moves one along, by its id: `wake` ends its sleep now, `answer` sends the event it waits for, and `retry` and `cancel` are what a person does to a Halted one. |

Without `run` it says how the test stands: what was written down, the real calls, the Durable executions with what each
waits for, and the Listeners with their log. With an execution's id as `name` it says its Steps and what they answered.

A Durable execution really runs, so a call that starts one answers before the work is done. Look again a few seconds
later. Nobody is told of one that is Halted: only you see it.

## What it is refused

It may do only what a person approved for the app. The rest is refused with `needs_approval` and the name of what needs it, a
host, an account, a channel, a webhook. You can't try that part yet: `publish_app` has the person asked. Say so, and which
part nobody has tried.

- An account that nobody connected is refused as in the live app. The person connects it on the app's page.
- An account the app signs in to by itself has no sign-in in a test, and the live one is never lent to it. A person signs
  in again on the page opened as a test, for that test only.
- A browser opens in the live app only: in a test `open` answers `no_browser` with the reason `test`. Try the rest of
  that work with values you give it, and say that nobody has tried the site.
- `ctx.webhooks.<name>.url()` answers `not_bound`: calls to the app's address go to the live Version, never to a test.
- A Paused app answers only its reading tools, as a person would call them: no SQL and no new start either. One that is
  archived has no test.

## Its data

- `query_app_test_data` with no `sql` lists the tables, their columns and their rows. With `sql` it runs what the app's own
  code could, writes too, all or none. Fill the tables this way when a try needs rows to work on.
- Write made-up data: never copy the live app's there.
- One `EXPLAIN` alone, without `ANALYZE`, says how a statement would run. At most 200 rows come back.
- It never changes the shape of a table. That is an App migration, in the next Version.
- `start_over` begins the test again with nothing in it. Do that to see what a person sees the first time.

An app keeps the tests of 3 Versions, and a fourth takes the place of the one unused for longest. A test goes, with its
data, once its Version is live or nobody used it for 7 days. It holds at most 1 GiB, and an app has 120 tries an hour.
What it has open or in flight counts with the app's own.
Each Version has a test of its own, so what you filled for one isn't in the next.

## A round of it

1. `change_app` with `build_only`. Fill what it needs with `query_app_test_data`.
2. Try the way through that the person asked for, then the ways it goes wrong: nothing there, a wrong input, a signature
   that isn't valid, a service that refuses.
3. Mend, build, and try the new number.
4. You don't see its page, so have the person open it: "Open as a test", on the app's page while the Version waits and on
   the Version's own page, for the owner and whoever can change the app. They use it on this same test, with what you
   filled, as somebody who can only use the app, on a phone, in another language or while reads fail.
5. `publish_app` once it does what was asked. Say what you tried, what really happened outside, and what nobody has tried.
