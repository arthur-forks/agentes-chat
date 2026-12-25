# @agenteschat/app-kit

The types of the App kit: the parts, the hooks and the functions a Workspace app's page is written with on
[agentes.chat](https://agentes.chat).

```tsx
import { Button, Page, useCall, useWatch, WatchView } from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";

export default function Orders() {
  const orders = useWatch("list_orders");
  const sync = useCall("sync_orders");
  return (
    <Page title="Orders" actions={<Button call={sync} onPress={() => sync.run()}>Sync</Button>}>
      <WatchView watch={orders} isEmpty={(o) => o.length === 0}>
        {(rows) => (
          <Table label="Orders" rows={rows} rowId={(o) => o.id} columns={[{ id: "name", title: "Name", cell: (o) => o.name }]} />
        )}
      </WatchView>
    </Page>
  );
}
```

There is no code here. agentes.chat puts the kit itself in the page's frame, so a page carries its own code alone and
follows the product's look without a rebuild. A page imports from `react`, `@agenteschat/app-kit` and its five
pieces (`/table`, `/chart`, `/date`, `/files`, `/things`), and nothing of `react-dom`.

## What is promised

Inside a major the kit only grows. The parts, their props and the props' values, the hooks' shapes, the functions, the
names of the tokens and the icons, and the error codes are neither removed nor change meaning. A name on its way out is
marked `@deprecated` with what replaces it, and goes with the next major. Looks, the kit's own words, the widths at which
a layout changes and the class names in the page are promised to nobody.

## License

MIT. The kit these types describe is part of agentes.chat, under the AGPL-3.0-only.
