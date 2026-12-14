import { useMemo, useState } from "react";
import { Button, Empty, Field, Stack, Table, usePath, useTool, useWatch } from "@agenteschat/app-kit";
import type { Note } from "./index";

export default function Page() {
  const [path, go] = usePath();
  const [title, setTitle] = useState("");
  const notes = useWatch<Note>("list", { limit: 50 });
  const save = useTool<Note, number>("save");
  const shown = useMemo(() => notes.rows.filter((n) => !path.startsWith("/pinned") || n.pinned), [notes.rows, path]);
  if (!notes.loading && shown.length === 0) return <Empty title="No notes yet">Write the first one.</Empty>;
  return (
    <Stack gap={12}>
      <Field label="Title" value={title} onChange={setTitle} placeholder="A new note" />
      <Button variant="primary" disabled={save.busy || !title} onPress={() => save.call({ id: String(Date.now()), title, body: "", tags: [] })}>Save</Button>
      <Table rows={shown} columns={[{ key: "title", title: "Title" }, { key: "body", title: "Text" }]} onOpen={(n) => go("/note/" + n.id)} />
    </Stack>
  );
}
