/** One month: how many clients are done, and the ones that aren't, with what each waits for. */
import {
  Alert,
  Button,
  Confirm,
  Empty,
  Meter,
  Page,
  SearchInput,
  Select,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useRoute,
  useWatch,
  Tabs as Views,
  WatchView,
} from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";
import { Person } from "@agenteschat/app-kit/things";
import { useState } from "react";
import { lastDay, STATES, Stands, type State, Tabs, useMonth } from "./parts";

export function MonthPlace({ month: asked }: { month?: string }) {
  const { go } = useRoute();
  const called = useMonth();
  const months = useWatch("months.list", {});
  const month = asked ?? months.data?.months[0]?.month;
  return (
    <Page
      title="Monthly documents"
      width="wide"
      actions={
        months.data && months.data.months.length > 0 ? (
          <Select
            label="Month"
            value={month ?? null}
            options={months.data.months.map((one) => ({ value: one.month, title: called(one.month) }))}
            onChange={(value) => go(`/months/${value}`)}
          />
        ) : null
      }
    >
      <Tabs />
      <WatchView watch={months} isEmpty={() => false} skeleton={<Skeleton kind="list" count={8} />}>
        {(all) => (
          <Stack>
            <Begin all={all} />
            {month && <Clients key={month} month={month} />}
          </Stack>
        )}
      </WatchView>
    </Page>
  );
}

/** The month begins by itself. This is for the first one, and for clients that were added since. */
function Begin({ all: { now, missing, months } }: { all: ToolOutput<"months.list"> }) {
  const { go } = useRoute();
  const called = useMonth();
  const start = useCall("months.start");
  const [isAsking, setAsking] = useState(false);
  const isBegun = months.some(({ month }) => month === now);
  if (missing === 0 && months.length > 0) return null;
  if (missing === 0)
    return (
      <Empty
        icon="calendar"
        title="No month has begun yet"
        actions={<Button onPress={() => go("/clients")}>Add your clients</Button>}
      >
        It begins by itself on the first day of each month, for every client that is here by then.
      </Empty>
    );
  const some = missing === 1 ? "One client" : `${missing} clients`;
  return (
    <>
      <Alert
        title={isBegun ? `${some} came after ${called(now)} began` : `${called(now)} hasn't begun`}
        actions={
          <Button variant="main" icon="play" call={start} onPress={() => setAsking(true)}>
            {isBegun ? "Collect theirs too" : "Begin now"}
          </Button>
        }
      >
        {start.error?.message ??
          (isBegun ? "Next month they are among the others." : "By itself it begins on the first day of the month.")}
      </Alert>
      <Confirm
        open={isAsking}
        onClose={() => setAsking(false)}
        title={`Collect the documents of ${called(now)}?`}
        action="Begin"
        onPress={() => {
          setAsking(false);
          void start.run({}).then(
            () => go(`/months/${now}`),
            () => {},
          );
        }}
      >
        {`${some} will be signed in at their portals, a few at a time. Nothing is sent to anyone: each email is left as a draft.`}
      </Confirm>
    </>
  );
}

type Listed = ToolOutput<"months.read">["clients"][number];
const waitsFor = (state: State) => (state === "collecting" ? "Its documents" : "Nothing");
const VIEWS = ["all", "hand", "mail", "collecting", "done", "left"] as const;
type View = (typeof VIEWS)[number];

function Clients({ month }: { month: string }) {
  const { go } = useRoute();
  const { date, when } = useLocale();
  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const read = useWatch("months.read", { month, search, ...(view === "all" ? {} : { state: view }) });
  const its = read.data;
  const count = (state: State) => its?.counts[state] ?? 0;
  const all = Object.values(its?.counts ?? {}).reduce((sum, some) => sum + some, 0);
  const wanted = all - count("left");
  const isOver = count("done") === wanted;
  return (
    <Stack>
      {its?.due && (
        <Stack gap={2}>
          <Meter label={`Drafts ready: ${count("done")} of ${wanted}`} value={count("done")} max={wanted} />
          <span>
            {`${count("done")} of ${wanted} drafts ready. `}
            {isOver ? "" : `To be out by ${date(lastDay(its.due))}, ${when(lastDay(its.due))}.`}
          </span>
        </Stack>
      )}
      {its?.isLate && !isOver && (
        <Alert tone="danger" title="The date is over">
          The app stopped looking for what was missing by then. What still waits for a person can be tried again.
        </Alert>
      )}
      <Views
        label="Clients"
        value={view}
        onChange={setView}
        items={VIEWS.filter((some) => some === "all" || some === view || count(some) > 0).map((some) =>
          some === "all"
            ? { value: some, title: "All", count: all }
            : { value: some, title: STATES[some].title, count: count(some) },
        )}
      />
      <SearchInput label="Search clients" placeholder="Name or key" value={search} onChange={setSearch} />
      <WatchView
        watch={read}
        isEmpty={({ clients }) => clients.length === 0}
        skeleton={<Skeleton kind="list" count={8} />}
        empty={
          search ? (
            <Empty icon="search" title="No client is called that" />
          ) : (
            <Empty icon="check" title={view === "all" ? "Nobody is in this month" : "Nobody here"} />
          )
        }
      >
        {({ clients, isMore }) => (
          <Stack>
            <Table<Listed>
              label="Clients"
              rows={clients}
              rowId={({ client }) => client}
              onOpen={({ client }) => go(`/months/${month}/${client}`)}
              columns={[
                { id: "name", title: "Client", width: "wide", cell: ({ name }) => <span dir="auto">{name}</span> },
                { id: "state", title: "State", cell: ({ state }) => <Stands state={state} /> },
                { id: "papers", title: "Documents", width: "narrow", cell: ({ got, asked }) => `${got} of ${asked}` },
                {
                  id: "why",
                  title: "What it waits for",
                  width: "wide",
                  cell: ({ why, state }) => why ?? waitsFor(state),
                },
                {
                  id: "keeper",
                  title: "Looked after by",
                  cell: ({ keeper }) => (keeper ? <Person id={keeper} opens={false} /> : "Nobody"),
                },
              ]}
            />
            {isMore && <Alert>Only the first {clients.length} are listed. Search for the others by name.</Alert>}
          </Stack>
        )}
      </WatchView>
    </Stack>
  );
}
