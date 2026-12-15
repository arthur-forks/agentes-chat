# PROTOTYPE, throwaway: never merged

**Question:** how does an app's activity look up close, for the people who manage it?

A workspace app runs durable executions, answers webhooks, fires on schedules, keeps Listeners running and visits
websites in a browser. The page that manages one app has an Activity tab. This prototype draws what that tab opens into
three ways, to be flipped side by side: an execution opened to its steps, a webhook's calls, a schedule's firings, a
Listener's key, a Visit, and the app's own history.

Nothing here is real. The state lives in memory (`store.ts`), the names and numbers are made up (`data.ts`), and every
button only changes that memory. It is turned on by its story alone (`enableProto`) and is never drawn in a production
build. It borrows the stylesheet of the prototype of managing apps (`../prototype-app-manage/proto-manage.css`), whose
page it sits on.

## Run it

```sh
bun run catalog:dev
```

Then open the story **Prototype / App activity**:

`http://127.0.0.1:6006/iframe.html?id=prototype-app-activity--activity&viewMode=story&variant=A&screen=activity&open=halted`

The dark bar at the foot flips the variant (its arrows, or the keyboard's left and right arrows) and picks the screen,
what is open and the app's state. The address keeps what you picked, so a link reopens the same picture.

## The three variants

| `variant` | Name                    | The Activity tab                                              | What you click opens                                                     | An execution's steps                                    |
| --------- | ----------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------- |
| `A`       | A panel beside the list | Sections on one page, what needs a person first               | In a panel beside the page, the list still in sight                      | A timeline, each step unfolding in place                |
| `B`       | A page of its own       | A list per kind, picked on the left                           | As a page with a way back                                                | Steps on the left, the picked step on the right         |
| `C`       | One stream that unfolds | One stream of everything that happened, newest first, a filter | Where it is, the row unfolding in the stream                             | A log, a line a step, each unfolding                    |

**The one chosen** is `variant=D`, a mix: the tab of A (sections, what needs a person first) and the way of opening of
B (a page with a way back, an execution's steps on the left and the picked step on the right). A page has an address,
which the hand-off card, a notification and the list across every app link to.

What a step holds is the same in the three: its attempts, its error, its result, the outside calls as host, method,
status and time, the changes to the app's data as a count per table, the lines the code logged and, for a Visit, its
commands as verb and selector. So are a webhook's calls, a schedule's firings, a Listener's key and the history.

The same in every variant: the list across every app (`screen=all`), a person's own reads (`screen=mine`), the hand-off
card posted as the app (`screen=chat`) and the phone (`screen=phone`).

## Parameters

| Parameter | Values                                                                                               | What it picks                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `variant` | `A`, `B`, `C`, `D`                                                                                   | The variant, `D` the one chosen                                                          |
| `screen`  | `activity`, `all`, `mine`, `chat`, `phone`                                                           | One app's Activity tab, every app's executions, a person's own reads, a channel, phones  |
| `open`    | `none`, `halted`, `waiting`, `big`, `long`, `live`, `hook`, `schedule`, `listener`, `history`        | What is open                                                                             |
| `as`      | `owner`, `holder`                                                                                    | The owner, or someone who manages apps and is outside this app's audience                |
| `state`   | `live`, `paused`, `back`, `nobrowser`                                                                | The app as usual, paused, back from a suspension, waiting for its browser                |
| `calls`   | `thousand`                                                                                           | A thousand halted calls on the webhook                                                   |
| `list`    | `executions`, `listeners`, `hooks`, `schedules`, `history`                                           | In B, the list picked on the left                                                        |

`open=long` and `open=live` are executions of a second app, Tax filings, the one that visits a website: the page becomes
that app's while either is open.

## The data that tries to break it

- `open=big`: an execution of 300 steps, 287 done, one of them at its second attempt. A and C fold a run of done steps
  into one row. B lists them all and offers "Not plainly done".
- `open=long`: a step whose error is 63 lines. It shows its first lines and "Show all 63 lines".
- `calls=thousand`: 1,000 halted calls, grouped by what went wrong (812, 181 and 7), each group and the lot with Retry
  and Discard.
- `screen=all`: an app name of 90 letters, an app called "Q", a title in Arabic, one in Japanese, and one with no space
  to break at.

## What is where

- `data.ts`: the executions, rows, calls, firings, keys and history.
- `store.ts`: what is picked, read from and written to the address.
- `ProtoActivity.tsx`: every screen. `StepsTimeline`, `StepsSplit` and `StepsLog` are the three ways to show steps,
  `ActivityA`, `ActivityB` and `ActivityC` the three tabs, `Side`, `OwnPage` and the unfolding `Line` the three ways
  something opens.
- `proto-activity.css`: the styles that are this prototype's own.
- `pictures/`: the pictures taken of it, at 1280 wide and, with `-390` in the name, at 390.
