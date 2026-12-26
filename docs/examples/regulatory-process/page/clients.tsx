/** The clients: who they are, whom they belong to, and which of their accounts at the portals are missing. */
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Chip,
  Confirm,
  connect,
  Dialog,
  Empty,
  Field,
  Form,
  LongText,
  Page,
  Row,
  SearchInput,
  Section,
  Skeleton,
  Stack,
  Switch,
  TextInput,
  type ToolOutput,
  useCall,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";
import { Person, PersonPicker } from "@agenteschat/app-kit/things";
import { useState } from "react";
import { PASTED } from "../lib/limits";
import { Tabs } from "./parts";

type All = ToolOutput<"clients.list">;
type Client = All["clients"][number];
type Portals = All["portals"];
type PaperName = Client["papers"][number];

export function ClientsPlace() {
  const all = useWatch("clients.list", {});
  const [search, setSearch] = useState("");
  const [isPasting, setPasting] = useState(false);
  const [opened, setOpened] = useState<Client | "new" | null>(null);
  const [removing, setRemoving] = useState<Client | null>(null);
  const portals = all.data?.portals ?? [];
  const wanted = search.trim().toLowerCase();
  return (
    <Page
      title="Monthly documents"
      width="wide"
      actions={
        <Row>
          <Button onPress={() => setPasting(true)}>Add several</Button>
          <Button variant="main" icon="plus" onPress={() => setOpened("new")}>
            Add client
          </Button>
        </Row>
      }
    >
      <Tabs />
      <WatchView
        watch={all}
        isEmpty={({ clients }) => clients.length === 0}
        skeleton={<Skeleton kind="list" count={8} />}
        empty={
          <Empty icon="person" title="No clients yet">
            Add them one at a time, or several at once from a spreadsheet.
          </Empty>
        }
      >
        {({ clients }) => {
          const some = clients.filter(({ id, name }) => id.includes(wanted) || name.toLowerCase().includes(wanted));
          return (
            <Stack>
              <Missing portals={portals} clients={clients} />
              <SearchInput label="Search clients" placeholder="Name or key" value={search} onChange={setSearch} />
              <Table<Client>
                label="Clients"
                rows={some}
                rowId={({ id }) => id}
                onOpen={setOpened}
                empty={<Empty icon="search" title="No client is called that" />}
                columns={[
                  { id: "name", title: "Client", width: "wide", cell: ({ name }) => <span dir="auto">{name}</span> },
                  {
                    id: "accounts",
                    title: "Accounts",
                    width: "wide",
                    cell: ({ missing, isActive }) =>
                      !isActive ? (
                        <Chip size="sm">Stopped</Chip>
                      ) : missing.length === 0 ? (
                        <Chip size="sm" tone="done">
                          Connected
                        </Chip>
                      ) : (
                        `Missing: ${portals.flatMap(({ id, name }) => (missing.includes(id) ? [name] : [])).join(", ")}`
                      ),
                  },
                  { id: "key", title: "Key", cell: ({ id }) => id },
                  {
                    id: "keeper",
                    title: "Looked after by",
                    cell: ({ keeper }) => (keeper ? <Person id={keeper} opens={false} /> : "Nobody"),
                  },
                ]}
              />
            </Stack>
          );
        }}
      </WatchView>
      {opened && (
        <Edit
          key={opened === "new" ? "" : opened.id}
          client={opened === "new" ? null : opened}
          portals={portals}
          onClose={() => setOpened(null)}
          onRemove={(client) => {
            setOpened(null);
            setRemoving(client);
          }}
        />
      )}
      {isPasting && <Several portals={portals} onClose={() => setPasting(false)} />}
      {removing && <Remove client={removing} onClose={() => setRemoving(null)} />}
    </Page>
  );
}

/** Without its account at a portal nothing of a client's can be collected there. */
function Missing({ portals, clients }: { portals: Portals; clients: Client[] }) {
  const active = clients.filter(({ isActive }) => isActive);
  const some = portals.flatMap((portal) => {
    const count = active.filter(({ missing }) => missing.includes(portal.id)).length;
    return count > 0 ? [{ ...portal, count }] : [];
  });
  if (some.length === 0) return null;
  return (
    <Section
      title="Accounts to connect"
      hint="Under Manage, on the page of each account, Add several takes a file with all of them at once. The key of an account is the client's key."
    >
      <Stack gap={2}>
        {some.map(({ id, name, account, count }) => (
          <Card
            key={id}
            icon="plug"
            title={name}
            meta={count === 1 ? "One client has no working account" : `${count} clients have no working account`}
            actions={<Button onPress={() => connect(account)}>Connect</Button>}
          />
        ))}
      </Stack>
    </Section>
  );
}

function Papers(props: { portals: Portals; value: PaperName[]; onChange: (value: PaperName[]) => void }) {
  const { portals, value, onChange } = props;
  return (
    <Field label="Documents">
      <Stack gap={2}>
        {portals.map(({ id, name, paper }) => (
          <Checkbox
            key={id}
            value={value.includes(id)}
            onChange={(isWanted) => onChange(isWanted ? [...value, id] : value.filter((one) => one !== id))}
          >
            {`${paper} (${name})`}
          </Checkbox>
        ))}
      </Stack>
    </Field>
  );
}

const KEEPER =
  "The drafts of their emails are made in this person's mailbox, and this person hears when a date is at risk.";

function Edit(props: {
  client: Client | null;
  portals: Portals;
  onClose: () => void;
  onRemove: (client: Client) => void;
}) {
  const { client, portals, onClose, onRemove } = props;
  const save = useCall("clients.save");
  const [id, setId] = useState(client?.id ?? "");
  const [name, setName] = useState(client?.name ?? "");
  const [email, setEmail] = useState(client?.email ?? "");
  const [keeper, setKeeper] = useState(client?.keeper ?? null);
  const [papers, setPapers] = useState(client?.papers ?? portals.map((portal) => portal.id));
  const [isActive, setActive] = useState(client?.isActive ?? true);
  const isKey = /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
  return (
    <Dialog open onClose={onClose} title={client ? "Change client" : "Add a client"}>
      <Form
        submit={client ? "Save" : "Add client"}
        call={save}
        disabled={!isKey || !name.trim() || !email.includes("@") || papers.length === 0}
        onSubmit={() =>
          void save.run({ id, name, email, keeper, papers, isActive, isNew: client === null }).then(onClose, () => {})
        }
      >
        <Field label="Name">
          <TextInput value={name} maxLength={200} onChange={setName} />
        </Field>
        <Field
          label="Key"
          hint="Their accounts at the portals are connected under the same key. It can't be changed later."
          example={client ? undefined : "Small letters, digits and dashes: north-bakery"}
        >
          <TextInput
            value={id}
            maxLength={40}
            disabled={client !== null}
            onChange={(typed) => setId(typed.toLowerCase())}
          />
        </Field>
        <Field label="Email" hint="Who the draft is addressed to.">
          <TextInput kind="email" value={email} maxLength={200} onChange={setEmail} />
        </Field>
        <Field label="Looked after by" hint={KEEPER}>
          <PersonPicker value={keeper} placeholder="Nobody" onChange={setKeeper} />
        </Field>
        <Papers portals={portals} value={papers} onChange={setPapers} />
        {client && (
          <Switch value={isActive} onChange={setActive}>
            Collect their documents each month
          </Switch>
        )}
        {client && (
          <Row>
            <Button size="sm" icon="trash" onPress={() => onRemove(client)}>
              Remove client
            </Button>
          </Row>
        )}
      </Form>
    </Dialog>
  );
}

function Several({ portals, onClose }: { portals: Portals; onClose: () => void }) {
  const paste = useCall("clients.paste");
  const [rows, setRows] = useState("");
  const [keeper, setKeeper] = useState<string | null>(null);
  const [papers, setPapers] = useState(portals.map((portal) => portal.id));
  return (
    <Dialog open onClose={onClose} title="Add several clients" meta="Never paste a password here.">
      <Form
        submit="Add them"
        call={paste}
        disabled={!rows.trim() || papers.length === 0}
        onSubmit={() => void paste.run({ rows, keeper, papers }).then(onClose, () => {})}
      >
        <Field
          label="Clients"
          hint="Copy three columns of a spreadsheet: key, name and email. A client that is here already gets the new name and email, and keeps the rest."
          example={`One in each line, up to ${PASTED}: north-bakery, North Bakery, office@north.example.com`}
        >
          <LongText rows={6} value={rows} maxLength={200_000} onChange={setRows} />
        </Field>
        <Field label="Looked after by" hint={KEEPER}>
          <PersonPicker value={keeper} placeholder="Nobody" onChange={setKeeper} />
        </Field>
        <Papers portals={portals} value={papers} onChange={setPapers} />
      </Form>
    </Dialog>
  );
}

function Remove({ client, onClose }: { client: Client; onClose: () => void }) {
  const remove = useCall("clients.remove");
  return (
    <Confirm
      open
      onClose={onClose}
      title={`Remove ${client.name}?`}
      action="Remove client"
      variant="danger"
      call={remove}
      onPress={() => void remove.run({ client: client.id }).then(onClose, () => {})}
    >
      {remove.error ? (
        <Alert tone="danger">{remove.error.message}</Alert>
      ) : (
        "All of their documents, their accounts at the portals and every month go too. It can't be taken back. To keep them and only stop, open the client and switch off collecting."
      )}
    </Confirm>
  );
}
