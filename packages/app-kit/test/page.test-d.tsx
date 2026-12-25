/** A page as an app writes one, compiled by this package's own typecheck: what must be refused is marked so. */
import { Button, Field, Form, List, ListRow, Page, TextInput, useCall, useRoute, useWatch, WatchView } from "../index";
import { Table } from "../table";
import { Person, PersonPicker, Thing } from "../things";

interface Order {
  id: string;
  name: string;
}

declare module "../index" {
  interface Tools {
    list_orders: { reads: true; input: { status?: string }; output: Order[] };
    get_order: { reads: true; input: { id: string }; output: Order };
    rename_order: { reads: false; input: { id: string; name: string }; output: null };
  }
}

export default function Orders({ id }: { id: string | null }) {
  const orders = useWatch("list_orders");
  const order = useWatch(id ? "get_order" : null, id ? { id } : undefined);
  const rename = useCall("rename_order", {
    update: (input, lay) => lay("list_orders", (all) => all.map((o) => (o.id === input.id ? { ...o, ...input } : o))),
  });
  const { go } = useRoute();
  return (
    <Page title="Orders">
      <WatchView watch={orders} isEmpty={(all) => all.length === 0}>
        {(all) => (
          <Table
            label="Orders"
            rows={all}
            rowId={(o) => o.id}
            columns={[{ id: "name", title: "Name", cell: (o) => o.name }]}
            onOpen={(o) => go(`/orders/${o.id}`)}
          />
        )}
      </WatchView>
      <List>{order.data && <ListRow title={order.data.name} />}</List>
      <Person id="u1" size="md" />
      <Thing kind="wiki" id="w1" opens={false} />
      <Form submit="Save" call={rename} onSubmit={() => rename.run({ id: "1", name: "A" })}>
        <Field label="Name">
          <TextInput value="" onChange={(name) => name.trim()} />
        </Field>
        <Field label="Baker">
          <PersonPicker value={null} onChange={(id) => id.trim()} />
        </Field>
      </Form>
    </Page>
  );
}

export function Refused() {
  // @ts-expect-error: the app has no such tool
  useWatch("list_order");
  // @ts-expect-error: a Watch takes a read
  useWatch("rename_order", { id: "1", name: "A" });
  // @ts-expect-error: the tool needs its input
  useWatch("get_order");
  const rename = useCall("rename_order");
  // @ts-expect-error: a name is missing
  rename.run({ id: "1" });
  return (
    <>
      {/* @ts-expect-error: no part takes a style */}
      <Button style={{ color: "red" }}>Go</Button>
      {/* @ts-expect-error: a handler is handed no event */}
      <Button onPress={(e: MouseEvent) => e.preventDefault()}>Go</Button>
      {/* @ts-expect-error: a message is no thing with a name */}
      <Thing kind="message" id="m1" />
      {/* @ts-expect-error: the variants are three */}
      <Button variant="primary">Go</Button>
    </>
  );
}
