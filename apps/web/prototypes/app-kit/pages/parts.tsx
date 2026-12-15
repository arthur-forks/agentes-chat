// PROTOTYPE, throwaway. Every part nobody had seen yet, on one page whose tabs are routes of the app.
import { Alert, Button, Card, Checkbox, Chip, Confirm, Count, Dialog, Divider, Empty, ExecutionChip, Field, Form, Grid, Icon, Link, List, ListRow, LongText, Menu, MenuItem, MoreMenu, NavTabs, NotLent, Page, Person, PersonPicker, Row, SearchInput, Section, Segmented, Select, Skeleton, Stack, StepTrack, Switch, TextInput, Thing, useCall, useLocale, useRoute, useViewer, useWatch, Watch } from "@agenteschat/app-kit";
import { useState } from "react";

type Todo = { id: string; text: string; done: boolean; sending?: boolean };
type Exec = { id: string; title: string; state: "running" | "sleeping" | "waiting" | "halted" | "done" | "failed" | "cancelled"; step: number; since: number };
type Names = { long: string; people: string[]; things: { kind: "channel" | "file" | "page" | "task"; id: string }[] };

const CSS = `
.pt-label{color:var(--ink-muted);font-size:var(--text-sm)}
.pt-todo{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-2) 0}
.pt-todo[data-sending]{opacity:.55}
.pt-todo[data-done] span{text-decoration:line-through;color:var(--ink-muted)}
.pt-exec{display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-3) 0;border-block-end:1px solid var(--line)}
.pt-exec:last-child{border:0}
.pt-pair{display:grid;grid-template-columns:minmax(0,180px) minmax(0,1fr);gap:var(--space-2) var(--space-4);align-items:center}
@media (max-width:640px){.pt-pair{grid-template-columns:minmax(0,1fr)}}
`;
const STEPS = ["Read the order", "Charge the card", "Wait for the courier", "Tell the customer"];

function Basics({ names }: { names: Names }) {
  const [text, setText] = useState("");
  const [long, setLong] = useState("");
  const [q, setQ] = useState("");
  const [pick, setPick] = useState("");
  const [seg, setSeg] = useState("day");
  const [on, setOn] = useState(true);
  const [box, setBox] = useState(false);
  const name = names.long || "Marta Oliveira";
  return (
    <>
      <Section title="Acting">
        <Row>
          <Button kind="main" icon="plus">New order</Button>
          <Button>Export</Button>
          <Button kind="quiet" icon="filter">Filter</Button>
          <Button kind="danger" icon="trash">Delete</Button>
          <Button busy>Saving</Button>
          <Button disabled>Not now</Button>
          <Button icon="refresh" label="Refresh" />
          <Menu label="Sort" trigger={<Button icon="sortAsc">Sort</Button>}>
            <MenuItem icon="arrowUp">Oldest first</MenuItem>
            <MenuItem icon="arrowDown">Newest first</MenuItem>
          </Menu>
          <MoreMenu label={`Actions for ${name}`}>
            <MenuItem icon="edit">Rename</MenuItem>
            <MenuItem icon="copy">Duplicate</MenuItem>
            <MenuItem icon="trash" danger>Delete</MenuItem>
          </MoreMenu>
          <Link to="/things">A link to another route</Link>
        </Row>
      </Section>
      <Section title="Filling in">
        <Grid min={280}>
          <Form>
            <Field label="Customer" hint="As it shows on the receipt">
              <TextInput value={text} onChange={setText} placeholder={name} />
            </Field>
            <Field label="Note" error={long.length > 40 ? "Keep it under 40 characters" : null}>
              <LongText value={long} onChange={setLong} placeholder="Anything the courier should know" />
            </Field>
          </Form>
          <Form>
            <Field label="Status">
              <Select value={pick} onChange={setPick} placeholder="Pick one" options={[{ value: "new", label: "New" }, { value: "paid", label: "Paid", description: "The card was charged" }, { value: "sent", label: names.long || "Sent" }]} />
            </Field>
            <Field label="Search">
              <SearchInput value={q} onChange={setQ} placeholder="Search orders" />
            </Field>
            <Row>
              <Segmented label="Period" value={seg} onChange={setSeg} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month", count: 3 }]} />
              <Switch checked={on} onChange={setOn} label="Notify me" />
              <Checkbox checked={box} onChange={setBox} label="Gift" />
            </Row>
          </Form>
        </Grid>
      </Section>
      <Section title="Showing">
        <Grid min={280}>
          <div>
            <List>
              <ListRow lead={<Icon name="document" size={16} />} title={name} meta="Order 1042 · R$ 180,00" trailing={<Count>3</Count>} />
              <ListRow lead={<Icon name="document" size={16} />} title="Dona Cida" meta="Order 1041 · R$ 52,90" trailing={<Chip tone="done" icon="check">Paid</Chip>} />
              <ListRow lead={<Icon name="document" size={16} />} title="Oficina do Tito" meta="Order 1040 · R$ 1.240,00" trailing={<Chip tone="waiting" icon="waiting">Waits on you</Chip>} />
            </List>
          </div>
          <Stack>
            <Row>
              <Chip>Neutral</Chip>
              <Chip tone="info" icon="info">Info</Chip>
              <Chip tone="done" icon="check">Done</Chip>
              <Chip tone="waiting" icon="waiting">Waiting</Chip>
              <Chip>{name}</Chip>
            </Row>
            <Divider />
            <Skeleton rows={2} />
          </Stack>
        </Grid>
      </Section>
    </>
  );
}

function Over() {
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState("");
  const [who, setWho] = useState<string | undefined>();
  const [kind, setKind] = useState("");
  return (
    <Section title="Over the page">
      <p className="pt-label">A dialog tells the host, which dims the rest of the window to match. Escape, a press on the dimmed part or leaving the app closes it.</p>
      <Row>
        <Button onPress={() => setDialog(true)} className="t-dialog">Open a dialog</Button>
        <Button kind="danger" onPress={() => setConfirm(true)} className="t-confirm">Ask before deleting</Button>
        <Menu label="A menu" trigger={<Button className="t-menu">Open a menu</Button>}>
          <MenuItem icon="edit">Rename</MenuItem>
          <MenuItem icon="copy">Duplicate</MenuItem>
          <MenuItem icon="trash" danger>Delete</MenuItem>
        </Menu>
        <Select className="t-select" value={kind} onChange={setKind} placeholder="A select" options={[{ value: "a", label: "Delivery" }, { value: "b", label: "Pick up at the shop", description: "Ready in two hours" }, { value: "c", label: "Courier" }]} />
      </Row>
      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="New order"
        description="It goes to the kitchen as soon as it is saved."
        size="md"
        actions={
          <>
            <Button onPress={() => setDialog(false)}>Cancel</Button>
            <Button kind="main" onPress={() => setDialog(false)}>Save</Button>
          </>
        }
      >
        <Form>
          <Field label="Customer">
            <TextInput value={name} onChange={setName} placeholder="Marta Oliveira" />
          </Field>
          <Field label="Delivery">
            <Select value={kind} onChange={setKind} placeholder="Pick one" options={[{ value: "a", label: "Delivery" }, { value: "b", label: "Pick up at the shop" }, { value: "c", label: "Courier" }]} />
          </Field>
          <Field label="Who takes it">
            <PersonPicker value={who} onChange={setWho} label="Who takes it" />
          </Field>
        </Form>
      </Dialog>
      <Confirm open={confirm} onClose={() => setConfirm(false)} title="Delete order 1042?" line="The customer is not told. This cannot be undone." yes="Delete" danger onYes={() => setConfirm(false)} />
    </Section>
  );
}

function Things({ names }: { names: Names }) {
  const [who, setWho] = useState<string | undefined>();
  return (
    <>
      <Section title="A person">
        <p className="pt-label">By id, for the people who can open this app. Anyone else reads "Someone": the page never learns the name.</p>
        <Stack>
          {names.people.map((id) => (
            <Person key={id} id={id} handle />
          ))}
        </Stack>
      </Section>
      <Section title="Picking a person">
        <div className="pt-pair">
          <span className="pt-label">Among the app's audience</span>
          <PersonPicker value={who} onChange={setWho} label="Who handles it" />
        </div>
      </Section>
      <Section title="A channel, file, wiki page or task">
        <p className="pt-label">One chip. It shows the name only where the app's reach covers it. A press opens the thing in the product, under the person's own access.</p>
        <Row>
          {names.things.map((t) => (
            <Thing key={t.id} kind={t.kind} id={t.id} />
          ))}
        </Row>
      </Section>
    </>
  );
}

function Executions() {
  const { when } = useLocale();
  const list = useWatch<Exec[]>("listExecutions", {});
  return (
    <Section title="Executions">
      <p className="pt-label">The chip and the step track only draw. The page read these rows through its own app's tool, and retry and cancel are the app's buttons.</p>
      <Card>
        <Watch watch={list} empty={{ title: "Nothing ran yet" }}>
          {(rows) => (
            <div>
              {rows.map((e) => (
                <div key={e.id} className="pt-exec">
                  <Row justify="between">
                    <b>{e.title}</b>
                    <Row gap={2}>
                      <span className="pt-label">{when(e.since)}</span>
                      <ExecutionChip state={e.state} />
                      {e.state === "halted" && <Button small>Retry</Button>}
                      {(e.state === "running" || e.state === "sleeping" || e.state === "waiting") && <Button small kind="quiet">Cancel</Button>}
                    </Row>
                  </Row>
                  <StepTrack label={`Steps of ${e.title}`} steps={STEPS.map((label, i) => ({ key: String(i), label, state: i < e.step ? "done" : i === e.step ? (e.state === "halted" || e.state === "failed" ? "failed" : e.state === "done" ? "done" : "now") : "after" }))} />
                </div>
              ))}
            </div>
          )}
        </Watch>
      </Card>
    </Section>
  );
}

function States() {
  const slow = useWatch<unknown[]>("slowRead", {});
  const broken = useWatch<unknown[]>("brokenRead", {});
  const none = useWatch<unknown[]>("emptyRead", {});
  const posts = useWatch<{ id: string; text: string }[]>("channelPosts", {});
  return (
    <>
      <Section title="A watch's states, drawn by one part">
        <Grid min={260}>
          <Card>
            <p className="pt-label">Loading, then "still loading" after two seconds</p>
            <Watch watch={slow} rows={3}>{() => <p>Loaded.</p>}</Watch>
          </Card>
          <Card>
            <p className="pt-label">An error, with a retry</p>
            <Watch watch={broken}>{() => <p>Loaded.</p>}</Watch>
          </Card>
          <Card>
            <p className="pt-label">Nothing there</p>
            <Watch watch={none} empty={{ icon: "inbox", title: "No orders yet", line: "The first one shows here.", action: <Button small kind="main">New order</Button> }}>
              {() => <p>Loaded.</p>}
            </Watch>
          </Card>
        </Grid>
      </Section>
      <Section title="What the person did not lend">
        <Grid min={260}>
          <Card>
            <p className="pt-label">A read of the workspace through the person's lent view</p>
            <Watch watch={posts} rows={3} empty={{ title: "No posts" }}>
              {(rows) => (
                <List>
                  {rows.map((p) => (
                    <ListRow key={p.id} title={p.text} />
                  ))}
                </List>
              )}
            </Watch>
          </Card>
          <Card>
            <p className="pt-label">The same part, placed by the page itself</p>
            <NotLent what="files" />
          </Card>
        </Grid>
      </Section>
      <Section title="Alerts and empty places">
        <Grid min={260}>
          <Stack>
            <Alert title="Heads up">The kitchen closes at 22:00 today.</Alert>
            <Alert tone="warn" title="Two orders wait on you">They were paid more than an hour ago.</Alert>
            <Alert tone="danger" title="The card was refused" action={<Button small>Try again</Button>}>The bank answered "insufficient funds".</Alert>
          </Stack>
          <Card>
            <Empty icon="search" title="Nothing matches">Try another word.</Empty>
          </Card>
        </Grid>
      </Section>
    </>
  );
}

function Writes() {
  const viewer = useViewer();
  const todos = useWatch<Todo[]>("listTodos", {});
  const [text, setText] = useState("");
  // Shown at once. The platform runs these writes one at a time and reads the list again before the next one.
  const add = useCall<{ text: string }>("addTodo", { update: (input, lay) => lay<Todo[]>("listTodos", {}, (all) => [...all, { id: `tmp${all.length}`, text: input.text, done: false, sending: true }]) });
  const toggle = useCall<{ id: string; done: boolean }>("toggleTodo", { update: (input, lay) => lay<Todo[]>("listTodos", {}, (all) => all.map((t) => (t.id === input.id ? { ...t, done: input.done } : t))) });
  const plain = useCall<{ text: string }>("addTodo");
  const submit = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    add.run({ text: body }).catch(() => setText(body));
  };
  return (
    <Section title="A write that shows before it lands">
      <p className="pt-label">
        {viewer.name}, use "Fail the next write" in the prototype's bar, then add something: it shows at once, the write fails, the line goes away and the words come back.
      </p>
      <Grid min={300}>
        <Card>
          <Stack>
            {(add.error || toggle.error) && (
              <Alert tone="danger" title="Not saved">
                {(add.error ?? toggle.error)?.message}
              </Alert>
            )}
            <Watch watch={todos} empty={{ title: "Nothing to do" }}>
              {(all) => (
                <div>
                  {all.map((t) => (
                    <div key={t.id} className="pt-todo" data-sending={t.sending ? "" : undefined} data-done={t.done ? "" : undefined}>
                      <Checkbox checked={t.done} onChange={(done) => toggle.run({ id: t.id, done }).catch(() => {})} label={t.text} />
                      <span>{t.text}</span>
                      {t.sending && <Chip>Saving</Chip>}
                    </div>
                  ))}
                </div>
              )}
            </Watch>
            <Row wrap={false}>
              <TextInput value={text} onChange={setText} placeholder="Something to do" label="Something to do" />
              <Button kind="main" refused={add.refused} onPress={submit} className="t-add">Add</Button>
            </Row>
          </Stack>
        </Card>
        <Card>
          <Stack>
            <p className="pt-label">The same write with no update: the button is busy until the answer comes.</p>
            {plain.error && <Alert tone="danger" title="Not saved">{plain.error.message}</Alert>}
            <Row>
              <Button busy={plain.pending} refused={plain.refused} onPress={() => plain.run({ text: "Call the courier" }).catch(() => {})} className="t-plain">
                Add "Call the courier"
              </Button>
            </Row>
          </Stack>
        </Card>
      </Grid>
    </Section>
  );
}

export default function Parts() {
  const { route } = useRoute();
  const names = useWatch<Names>("names", {});
  const n = names.data ?? { long: "", people: [], things: [] };
  return (
    <Page title="Parts" meta="What an app's page is built from">
      <style>{CSS}</style>
      <NavTabs
        label="Kinds of parts"
        items={[
          { to: "/", label: "Basics" },
          { to: "/over", label: "Over the page" },
          { to: "/things", label: "Workspace things" },
          { to: "/executions", label: "Executions", count: 7 },
          { to: "/states", label: "States" },
          { to: "/writes", label: "Writes" },
        ]}
      >
        <Stack gap={6}>
          {route.startsWith("/over") ? <Over /> : route.startsWith("/things") ? <Things names={n} /> : route.startsWith("/executions") ? <Executions /> : route.startsWith("/states") ? <States /> : route.startsWith("/writes") ? <Writes /> : <Basics names={n} />}
        </Stack>
      </NavTabs>
    </Page>
  );
}
