import { useState } from "react";
import { Button, Field, Stack, Table, useTool, useWatch } from "@agenteschat/app-kit";

type Thread = { id: string; name: string; unread: number };
export default function Page() {
  const [text, setText] = useState("");
  const [open, setOpen] = useState<Thread | null>(null);
  const threads = useWatch<Thread>("threads");
  const send = useTool<{ number: string; to: string; text: string }, string>("send");
  return (
    <Stack gap={12}>
      <Table rows={threads.rows} columns={[{ key: "name", title: "Conversation" }, { key: "unread", title: "Unread" }]} onOpen={setOpen} />
      {open && <Field label={"Reply to " + open.name} value={text} onChange={setText} />}
      {open && <Button variant="primary" disabled={send.busy || !text} onPress={() => send.call({ number: "main", to: open.id, text })}>Send</Button>}
    </Stack>
  );
}
