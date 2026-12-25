import {
  Alert,
  Button,
  Chip,
  Empty,
  List,
  ListAndPage,
  ListRow,
  Page,
  Row,
  SearchInput,
  Segmented,
  Skeleton,
  Stack,
  type ToolOutput,
  useLocale,
  useRoute,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { useState } from "react";
import { MOST } from "../lib/limits";
import { Conversation, type Draft, NOTHING } from "./conversation";
import { Duty } from "./duty";
import { hasIt, nameOf, sentence } from "./names";
import { Away } from "./phone";

type Found = ToolOutput<"inbox.list">;
type Line = Found["conversations"][number];

export function InboxPlace() {
  const { route, go } = useRoute();
  const [show, setShow] = useState<"all" | "waiting">("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  // What somebody began to write to each, so that a look at another conversation doesn't lose it.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const found = useWatch("inbox.list", { show, search, limit });
  const setup = useWatch("setup.state", {});
  const [, id, before] = /^\/inbox\/(\d+)(?:\/before\/(\d+))?/.exec(route) ?? [];
  const isBroken = setup.data?.accounts.number === "broken";
  const { on, number, phone } = setup.data ?? {};
  const isPaired = phone?.state === "paired";
  const isNew = on === false && !isPaired;
  const numbers = [on && number, isPaired && `+${phone.number}`].filter(Boolean).join(" · ");

  const list = (
    <Page
      title="WhatsApp"
      meta={numbers || undefined}
      actions={<Button icon="settings" label="The numbers and their setup" onPress={() => go("/setup")} />}
    >
      {isBroken && (
        <Alert
          tone="danger"
          title="The number needs reconnecting"
          actions={<Button onPress={() => go("/setup/meta")}>See how</Button>}
        >
          Meta no longer takes its token. No answer goes out until it has a new one. What people write still comes in.
        </Alert>
      )}
      {phone?.state === "over" && phone.wasPaired && (
        <Alert
          tone="danger"
          title="The phone needs pairing again"
          actions={<Button onPress={() => go("/setup/phone")}>Pair it again</Button>}
        >
          {`${sentence(phone.problem ?? "Its connection is over")} Nothing comes in or goes out by it until then.`}
        </Alert>
      )}
      {phone?.downSince && isPaired && <Away since={phone.downSince} />}
      <Stack gap={3}>
        {(on || isPaired) && <Duty />}
        <SearchInput
          label="Search by name or number"
          placeholder="Name or number"
          value={search}
          onChange={setSearch}
        />
        <Segmented
          label="Which conversations"
          value={show}
          onChange={setShow}
          options={[
            { value: "all", title: "All" },
            { value: "waiting", title: "Waiting", count: found.data?.waiting },
          ]}
        />
      </Stack>
      <WatchView
        watch={found}
        isEmpty={({ conversations }) => conversations.length === 0}
        skeleton={<Skeleton kind="list" count={6} />}
        empty={<Nothing isNew={isNew} isSearch={search.trim() !== ""} isWaiting={show === "waiting"} />}
      >
        {({ conversations, more }) => (
          <Stack gap={3}>
            <List label="Conversations">
              {conversations.map((line) => (
                <ConversationRow key={line.id} line={line} />
              ))}
            </List>
            {more && limit < MOST && <Button onPress={() => setLimit(Math.min(limit * 2, MOST))}>Show more</Button>}
            {more && limit >= MOST && <p>These are the newest {MOST}. Search to find an older one.</p>}
          </Stack>
        )}
      </WatchView>
    </Page>
  );
  return (
    <ListAndPage
      to="/inbox"
      title="Conversations"
      list={list}
      empty={<Empty icon="message" title="Choose a conversation to read it" />}
    >
      {id && (
        <Conversation
          key={id}
          id={id}
          before={before}
          draft={drafts[id] ?? NOTHING}
          onDraft={(change) => setDrafts((all) => ({ ...all, [id]: change(all[id] ?? NOTHING) }))}
        />
      )}
    </ListAndPage>
  );
}

function ConversationRow({ line }: { line: Line }) {
  const viewer = useViewer();
  const { date, time } = useLocale();
  const at = new Date(line.at);
  const isToday = at.toDateString() === new Date().toDateString();
  // A row says what it is about. The whole message is one press away.
  const last = line.last.replace(/\s+/g, " ");
  const begins = last.length > 70 ? `${last.slice(0, 70).trimEnd()}…` : last;
  return (
    <ListRow
      title={nameOf(line)}
      to={`/inbox/${line.id}`}
      trailing={isToday ? time(at) : date(at)}
      meta={
        <Stack gap={1}>
          <span dir="auto">{line.mine ? `Team: ${begins}` : begins}</span>
          {(line.waiting || line.has) && (
            <Row>
              {line.waiting && (
                <Chip tone="waiting" size="sm">
                  {line.mine && line.state === "failed" ? "Not sent" : "Waiting"}
                </Chip>
              )}
              {line.has && <span>{hasIt(line.has, viewer)}</span>}
            </Row>
          )}
        </Stack>
      }
    />
  );
}

function Nothing({ isNew, isSearch, isWaiting }: { isNew: boolean; isSearch: boolean; isWaiting: boolean }) {
  const { go } = useRoute();
  if (isSearch) return <Empty icon="search" title="Nobody by that name or number" />;
  if (isWaiting) return <Empty icon="check" title="Nobody waits for an answer" />;
  if (!isNew)
    return (
      <Empty icon="message" title="No messages yet">
        Whoever writes to the number shows here within a few seconds.
      </Empty>
    );
  return (
    <Empty
      icon="phone"
      title="No number yet"
      actions={
        <Button variant="main" onPress={() => go("/setup")}>
          Connect a number
        </Button>
      }
    >
      What people write to it on WhatsApp shows here, for the whole team to answer.
    </Empty>
  );
}
