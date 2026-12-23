# The page: what people see

Read this before you write `page.tsx`.

An app has at most one page: `page.tsx`, whose default export is a React component. This server checks a page, builds it
and keeps it with the Version. It has no place to open one yet, so tell the person that the page is there and can't be
opened so far.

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

- A page imports from `react`, from `@agenteschat/app-kit` and from its three pieces, `/table`, `/chart` and `/date`.
  Never from `react-dom`: the platform draws the component.
- Use the kit's parts for everything it has: buttons, fields, tables, dialogs, empty and failed states. They follow the
  product's look, dark mode, the keyboard and the phone. Read `@agenteschat/app-kit/parts.d.ts` for each one's props.
- A part takes `className` for its outer box's size and margin alone. None takes `style`.

## Reading and changing

- `useWatch("bills.split", input)` reads a `query` and keeps the answer fresh. Draw it with `WatchView`, which has the
  waiting, the empty and the failed state. Never copy an answer into state of your own.
- `useCall("bills.settle")` runs a tool when the person asks. Give it to a `Button`, a `Form`, a `MenuItem` or a `Confirm`
  as `call`, which then shows that it is running and what was refused. Put a `Confirm` before what can't be taken back.
- The page's names and types of the tools come from `index.ts` at each build. When a type is wrong in the page, mend the
  tool's `output`.

## What a page can't do

It runs in a closed frame. `fetch`, cookies, storage, new windows, `alert`, and pictures or fonts from the web are not
there. What the page needs from outside, a tool of the app gets for it.

## Before you call it done

Think of the page with nothing in it, with one row, with thousands, with a very long name, at a phone's width, and for
someone who only uses the keyboard.
