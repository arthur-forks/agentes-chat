import {
  Alert,
  Button,
  Confirm,
  Empty,
  List,
  ListAndPage,
  ListRow,
  open,
  Page,
  SearchInput,
  Section,
  Skeleton,
  Stack,
  useCall,
  useLocale,
  useRoute,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { useState } from "react";
import { begins, Tabs, Words } from "./parts";

const MOST = 200;

export function NotesPlace() {
  const { route } = useRoute();
  const { date } = useLocale();
  const [words, setWords] = useState("");
  const [limit, setLimit] = useState(50);
  const found = useWatch("notes.list", { words, limit });
  const [, id] = /^\/notes\/(\d+)/.exec(route) ?? [];
  const list = (
    <Page title="Second brain">
      <Tabs />
      <SearchInput label="Search the notes" placeholder="Search the notes" value={words} onChange={setWords} />
      <WatchView
        watch={found}
        isEmpty={({ notes }) => notes.length === 0}
        skeleton={<Skeleton kind="list" count={6} />}
        empty={
          words.trim() ? (
            <Empty icon="search" title="No note with these words" />
          ) : (
            <Empty icon="book" title="No notes yet">
              Each night, what was said in the channels you can read becomes notes here.
            </Empty>
          )
        }
      >
        {({ notes, more }) => (
          <Stack gap={3}>
            <List label="Notes">
              {notes.map(({ id, title, place, at }) => (
                <ListRow key={id} title={title} meta={place} trailing={date(at)} to={`/notes/${id}`} />
              ))}
            </List>
            {more && limit < MOST && <Button onPress={() => setLimit(MOST)}>Show more</Button>}
            {more && limit >= MOST && <p>These are the newest {MOST}. Search to find an older one.</p>}
          </Stack>
        )}
      </WatchView>
    </Page>
  );
  return (
    <ListAndPage
      to="/notes"
      title="Notes"
      list={list}
      empty={<Empty icon="book" title="Choose a note to read it" />}
    >
      {id && <Note key={id} id={id} />}
    </ListAndPage>
  );
}

function Note({ id }: { id: string }) {
  const { level } = useViewer();
  const { go } = useRoute();
  const { date, time } = useLocale();
  const read = useWatch("notes.read", { note: id });
  const drop = useCall("notes.drop");
  const [isAsking, setAsking] = useState(false);
  return (
    <Page
      title={read.data?.title ?? "Note"}
      meta={read.data && `${read.data.place}, ${date(read.data.at, "long")}`}
      actions={
        level === "edit" &&
        read.data && (
          <Button icon="trash" call={drop} onPress={() => setAsking(true)}>
            Delete
          </Button>
        )
      }
    >
      {drop.error && <Alert tone="danger">{drop.error.message}</Alert>}
      <WatchView watch={read} isEmpty={() => false} skeleton={<Skeleton count={4} />}>
        {({ text, sources }) => (
          <Stack gap={6}>
            <Words>{text}</Words>
            <Section
              title="What it was made of"
              hint="An agent wrote this note from these messages. Open one to read it where it was said."
            >
              <List label="Messages">
                {sources.map(({ message, who, text, at }) => (
                  <ListRow
                    key={message}
                    title={who}
                    trailing={`${date(at)}, ${time(at)}`}
                    meta={<span dir="auto">{begins(text, 400)}</span>}
                    onPress={() => open("message", message)}
                  />
                ))}
              </List>
            </Section>
          </Stack>
        )}
      </WatchView>
      <Confirm
        open={isAsking}
        onClose={() => setAsking(false)}
        title="Delete this note?"
        action="Delete note"
        variant="danger"
        onPress={() => {
          setAsking(false);
          void drop.run({ note: id }).then(
            () => go("/notes"),
            () => {},
          );
        }}
      >
        It goes for everyone, and no night writes it again. The messages stay in their channel.
      </Confirm>
    </Page>
  );
}
