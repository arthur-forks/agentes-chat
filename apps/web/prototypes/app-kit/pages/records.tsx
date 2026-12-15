// PROTOTYPE, throwaway. A page that asks for the table, one of the heavy pieces: its build records the import and the
// platform writes the table into this page only.
import { BackRow, Button, Card, Chip, Confirm, Page, Person, Row, Section, useCall, useLocale, useRoute, useWatch, Watch } from "@agenteschat/app-kit";
import { type Column, Table } from "@agenteschat/app-kit/table";
import { useMemo, useState } from "react";

type Rec = { id: string; customer: string; status: string; total: number; items: number; at: number; owner: string } & Record<string, string | number>;

function Detail({ id }: { id: string }) {
  const { date, number } = useLocale();
  const rec = useWatch<Rec>("getRecord", { id });
  return (
    <Page title={rec.data ? rec.data.customer : "Order"} meta={rec.data ? `Order ${rec.data.id}` : undefined} back={<BackRow to="/" label="Orders" />}>
      <Watch watch={rec}>
        {(r) => (
          <Card>
            <Row gap={6}>
              <Chip tone={r.status === "Paid" ? "done" : "neutral"}>{r.status}</Chip>
              <span>{number(r.total, { style: "currency", currency: "BRL" })}</span>
              <span>{number(r.items)} items</span>
              <span>{date(r.at, "long")}</span>
              <Person id={r.owner} />
            </Row>
          </Card>
        )}
      </Watch>
    </Page>
  );
}

export default function Records() {
  const { route, go } = useRoute();
  const { date, number } = useLocale();
  const all = route === "/all";
  const list = useWatch<{ rows: Rec[]; extra: string[] }>("listRecords", {});
  const [picked, setPicked] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const archive = useCall<{ ids: string[] }>("archiveRecords");
  const extra = list.data?.extra.join("|") ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the extra columns by name
  const columns = useMemo<Column<Rec>[]>(
    () => [
      { key: "customer", label: "Customer", sortable: true },
      { key: "status", label: "Status", sortable: true, render: (r) => <Chip tone={r.status === "Paid" ? "done" : r.status === "Waits on you" ? "waiting" : "neutral"}>{r.status}</Chip> },
      { key: "total", label: "Total", sortable: true, number: true, render: (r) => number(r.total, { style: "currency", currency: "BRL" }) },
      { key: "items", label: "Items", sortable: true, number: true },
      { key: "at", label: "Placed", sortable: true, render: (r) => date(r.at) },
      { key: "owner", label: "Handled by", render: (r) => <Person id={r.owner} /> },
      ...(extra ? extra.split("|") : []).map((key) => ({ key, label: key, sortable: true })),
    ],
    [extra],
  );
  const id = /^\/r\/([^/]+)/.exec(route)?.[1];
  if (id) return <Detail id={id} />;
  return (
    <Page title="Orders" count={list.data ? number(list.data.rows.length) : undefined} actions={<Button kind="main" icon="plus">New order</Button>}>
      <Section title="Every order">
        <Watch watch={list} rows={6} isEmpty={() => false}>
          {(data) => (
            <Table
              label="Orders"
              rows={data.rows}
              columns={columns}
              rowKey={(r) => r.id}
              onOpen={(r) => go(`/r/${r.id}`)}
              selected={picked}
              onSelect={setPicked}
              step={all ? 100000 : 100}
              actions={() => (
                <Button small kind="danger" icon="archive" refused={archive.refused} onPress={() => setAsking(true)}>
                  Archive
                </Button>
              )}
              empty={{ title: "No orders yet", line: "The first one shows here.", action: <Button small kind="main">New order</Button> }}
            />
          )}
        </Watch>
      </Section>
      <Confirm
        open={asking}
        onClose={() => setAsking(false)}
        title={`Archive ${picked.length} ${picked.length === 1 ? "order" : "orders"}?`}
        line="They leave this list and stay in the archive."
        yes="Archive"
        danger
        busy={archive.pending}
        onYes={() =>
          archive.run({ ids: picked }).then(
            () => {
              setPicked([]);
              setAsking(false);
            },
            () => setAsking(false),
          )
        }
      />
    </Page>
  );
}
