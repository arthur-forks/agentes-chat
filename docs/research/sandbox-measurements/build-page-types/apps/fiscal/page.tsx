import { useState } from "react";
import { Button, Chip, Page, TextInput, useCall, useLocale, useWatch, WatchView } from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";

export default function Statements() {
  const [clientId, setClientId] = useState("7");
  const { date, number } = useLocale();
  const list = useWatch("statements.list", clientId ? { clientId } : { clientId: "7" });
  const count = useWatch("statements.count", { clientId });
  const collect = useCall("statements.collect");
  return (
    <Page title="Statements" count={count.data?.count} actions={<Button variant="main" call={collect} onPress={() => collect.run({ clientId }).then((r) => r.started)}>Collect</Button>}>
      <TextInput label="Client" value={clientId} onChange={setClientId} />
      <WatchView watch={list}>
        {(rows) => (
          <Table label="Statements" rows={rows} rowKey={(r) => r.id} columns={[
            { key: "month", label: "Month" },
            { key: "total", label: "Total", number: true, render: (r) => number(r.total) },
            { key: "filedAt", label: "Filed", render: (r) => (r.filedAt ? date(r.filedAt) : <Chip tone="waiting">Not yet</Chip>) },
          ]} />
        )}
      </WatchView>
    </Page>
  );
}
