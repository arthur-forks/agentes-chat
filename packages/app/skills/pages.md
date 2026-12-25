# The page: what people see

Read this before you write `page.tsx`.

An app has at most one page: `page.tsx`, whose default export is a React component. The person opens it with the button
"Open" on the card of your reply, on the web and on the phone, or at `/apps/<handle>`. A page someone has open keeps the
look of the Version it opened with, while its calls already run the live one. A line over it says that there is a new
Version, with a button that opens it, which clears what they haven't saved. So keep a tool that open pages still call
working.

```tsx page.tsx
import { Card, Field, Form, Page, TextInput, useCall, useWatch, WatchView } from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";
import { useState } from "react";

export default function BillPage() {
  const [names, setNames] = useState("Ana, Bruno");
  const people = names.split(",").map((name) => name.trim()).filter(Boolean);
  const shares = useWatch(people.length > 0 ? "bills.split" : null, { cents: 10_000, people });
  const settle = useCall("bills.settle");
  return (
    <Page title="Bill splitter">
      <Card>
        <Form submit="Settle the first share" call={settle} onSubmit={() => settle.run({ name: people[0] ?? "", people })}>
          <Field label="Who is paying">
            <TextInput value={names} onChange={setNames} />
          </Field>
        </Form>
      </Card>
      <WatchView watch={shares} isEmpty={(rows) => rows.length === 0}>
        {(rows) => (
          <Table
            label="Shares"
            rows={rows}
            rowId={(row) => row.name}
            columns={[
              { id: "name", title: "Name", cell: (row) => row.name },
              { id: "cents", title: "Cents", cell: (row) => String(row.cents) },
            ]}
          />
        )}
      </WatchView>
    </Page>
  );
}
```

## What a page is made of

- A page imports from `react`, from `@agenteschat/app-kit` and from its five pieces: `/table`, `/chart`, `/date`,
  `/files` (`files.md` has the pictures, files, sounds, picker and recorder) and `/things` (people and things of the
  workspace, below). Never from `react-dom`: the platform draws the component.
- Use the kit's parts for everything it has: buttons, fields, tables, dialogs, empty and failed states. They follow the
  product's look, dark mode, the keyboard and the phone. Read `@agenteschat/app-kit/parts.d.ts` for each one's props.
- A part takes `className` for its outer box's size and margin alone. None takes `style`.
- For what the kit has no part for, such as the messages of a conversation, write elements of your own with classes of your
  own, in a `<style>` in the page. Take every colour, size, space and corner from the kit's variables, as in
  `padding: var(--space-3); background: var(--plate)`. Their names are in `@agenteschat/app-kit/names.d.ts`. So it
  follows dark mode and the workspace's colour.

## Reading and changing

- `useWatch("bills.split", input)` reads a `query` and keeps the answer fresh. Draw it with `WatchView`, which has the
  waiting, the empty and the failed state. Never copy an answer into state of your own.
- `useCall("bills.settle")` runs a tool when the person asks. Give it to a `Button`, a `Form`, a `MenuItem` or a `Confirm`
  as `call`, which then shows that it is running and what was refused. Put a `Confirm` before what can't be taken back.
- The page's names and types of the tools come from `index.ts` at each build. When a type is wrong in the page, mend the
  tool's `output`.
- A Watch is read again when a table it read changes, whoever changed it: this page, another person's or an agent's
  call. Nothing has to be asked for again, so write no timer and no "Refresh" button. What others change shows after
  about a second, and after a few more when many people have the page open. A page nobody is looking at catches up once
  it is seen again.
- Only the app's own tables wake a Watch. A `query` that reads elsewhere, the clock or an outside service, reads again
  after a change in the tables it read too, and after any change of the app's if it read none.
- A change can show before it is kept: `useCall("bills.settle", { update: (input, lay) => lay("bills.open", (bills) =>
  bills.filter((bill) => bill.id !== input.id)) })`. It is laid over the Watches of that tool at once, and taken back by
  itself when the call fails. Use it where the outcome is as good as sure, such as a tick or a move in a list.

## People and things of the workspace

Keep the **id** of a person, a channel, a file, a wiki page or a task, never its name. The page draws it by the name it
has now, and a press opens it in the product:

```tsx
import { Person, PersonPicker, Thing } from "@agenteschat/app-kit/things";

<Person id={order.baker} />
<Thing kind="task" id={order.task} />
<PersonPicker value={baker} onChange={setBaker} />
```

- `Thing` takes `channel`, `file`, `wiki` or `task`. The ids are the ones your app read in its places (`places.md`),
  through a view it was lent (`views.md`), made itself (`makes.md`), or from `ctx.caller` and `ctx.workspace`.
- A name shows only where **the app** may know it: a person the app is open to, a thing in a place it was given or in the
  view that whoever looks lent it, one it made and named. Everything else reads "Someone", "A channel", "A file", "A wiki page" or "A task", and
  the page isn't told why. A press still opens it for whoever may see it. So never write a name of your own beside it,
  and don't tell the person that something is wrong.
- `PersonPicker` offers the people the app is open to. It gives an id, and the tool that keeps it checks it with
  `ctx.workspace.people()`, as it checks any input.
- Where the whole thing is already pressed, such as the first cell of a `Table` whose rows open, give `opens={false}`.
- A message has no name to draw: give a button of your own `open("message", id)`. It opens at its place in the
  conversation.

## Moving inside the page

- `useRoute()` gives `route`, the rest of the address after the app's own, which starts with `/`. Draw from it what is
  open, so that the back button, a reload and a link to one record all work. Keep it out of state of your own.
- `go("/orders/42")` moves forward. `back("/orders")` goes one step back, or to that route when the page was opened
  straight on this one. Give `back` to the button that leaves a record, never `go`.
- On the phone, a step back (the bar's button, a swipe from the edge) closes an open dialog first, then goes back one
  route, and leaves the app from the first one. So whatever a person opens to look at has a route of its own.
- While there is a route to go back to, the iPhone keeps the 24 pixels along the left edge for that swipe. Put nothing
  there that has to be pressed.
- A route is written as in an address. Put `encodeURIComponent` around anything of the app's data that goes into one,
  and `decodeURIComponent` around what you take out.

## What a page can't do

It runs in a closed frame. `fetch`, cookies, storage, new windows, `alert`, and pictures or fonts from the web are not
there. What the page needs from outside, a tool of the app gets for it. A plain link to another address, or a
`<form>` of your own that the browser sends, closes the page. Move with `go`, open something of the workspace with
`open(kind, id)`, and use the kit's `Form`. `open` and `copy` do something only right after the person's press: call
them in a button's handler, before you await anything slow.

## When a page breaks

What went wrong in it is kept. `read_app` with the app alone ends with its newest errors: the Version, the route, the
message and a stack. Read them before you ask the person what they saw. A stack names the file and the line of your own
source, `page.tsx:12:7`. A place in the kit or the platform is left as it is, so go by the nearest one of yours.

`look_at_app` shows you the page itself, and what went wrong in it as it opened (`testing.md`).

## Before you call it done

Think of the page with nothing in it, with one row, with thousands, with a very long name, at a phone's width, and for
someone who only uses the keyboard.
