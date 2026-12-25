import {
  Alert,
  Button,
  Chip,
  Confirm,
  Empty,
  Field,
  Form,
  List,
  ListAndPage,
  ListRow,
  LongText,
  open,
  Page,
  Section,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useRoute,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { useState } from "react";
import { QUESTION_CHARS } from "../lib/limits";
import { begins, Sources, Tabs, Words } from "./parts";

type Read = ToolOutput<"questions.read">;
const CHIPS: Partial<Record<Read["state"], string>> = {
  asked: "Being answered",
  nothing: "No answer",
  failed: "No answer",
  changed: "Ask again",
};

export function QuestionsPlace() {
  const { route, go } = useRoute();
  const { date } = useLocale();
  const [question, setQuestion] = useState("");
  const asked = useWatch("questions.list", {});
  const ask = useCall("questions.ask");
  const [, id] = /^\/questions\/(\d+)/.exec(route) ?? [];
  const send = async () => {
    const { id } = await ask.run({ question });
    setQuestion("");
    go(`/questions/${id}`);
  };
  const list = (
    <Page title="Second brain">
      <Tabs />
      <Form submit="Ask" call={ask} disabled={question.trim().length < 3} onSubmit={() => void send().catch(() => {})}>
        <Field
          label="Your question"
          hint="It is answered from the notes, channels, files and wiki pages you can read yourself. Only you see the question and its answer here."
        >
          <LongText rows={2} maxLength={QUESTION_CHARS} value={question} onChange={setQuestion} />
        </Field>
      </Form>
      <WatchView
        watch={asked}
        isEmpty={({ questions }) => questions.length === 0}
        skeleton={<Skeleton kind="list" count={4} />}
        empty={<Empty icon="question" title="You asked nothing yet" />}
      >
        {({ questions }) => (
          <List label="Your questions">
            {questions.map(({ id, question, state, at }) => (
              <ListRow
                key={id}
                title={begins(question)}
                trailing={date(at)}
                meta={CHIPS[state] && <Chip size="sm">{CHIPS[state]}</Chip>}
                to={`/questions/${id}`}
              />
            ))}
          </List>
        )}
      </WatchView>
    </Page>
  );
  return (
    <ListAndPage
      to="/questions"
      title="Questions"
      list={list}
      empty={<Empty icon="question" title="Ask something, or choose a question" />}
    >
      {id && <Question key={id} id={id} />}
    </ListAndPage>
  );
}

function Question({ id }: { id: string }) {
  const { back } = useRoute();
  const read = useWatch("questions.read", { question: id });
  const drop = useCall("questions.drop");
  const [isAsking, setAsking] = useState(false);
  const its = read.data?.question;
  return (
    <Page
      title="Question"
      actions={
        read.data && (
          <Button icon="trash" call={drop} onPress={() => setAsking(true)}>
            Delete
          </Button>
        )
      }
    >
      {drop.error && <Alert tone="danger">{drop.error.message}</Alert>}
      <WatchView watch={read} isEmpty={() => false} skeleton={<Skeleton count={5} />}>
        {(data) => (
          <>
            <Section title="You asked">
              <Words>{data.question}</Words>
            </Section>
            <Answer id={id} read={data} />
          </>
        )}
      </WatchView>
      {its && <Yours words={its} />}
      <Confirm
        open={isAsking}
        onClose={() => setAsking(false)}
        title="Delete this question?"
        action="Delete question"
        variant="danger"
        onPress={() => {
          setAsking(false);
          void drop.run({ question: id }).then(
            () => back("/questions"),
            () => {},
          );
        }}
      >
        Its answer goes with it.
      </Confirm>
    </Page>
  );
}

function Answer({ id, read: { question, state, answer, problem, sources } }: { id: string; read: Read }) {
  if (state === "asked")
    return (
      <Alert title="An agent is looking for the answer">
        It takes some minutes. You can leave this page, and the answer will be here.
      </Alert>
    );
  if (state === "answered" && answer)
    return (
      <>
        <Section title="Answer" hint="An agent wrote it from what is listed below. Open that to check it.">
          <Words>{answer}</Words>
        </Section>
        <Section title="What it rests on">
          <Sources label="What the answer rests on" sources={sources} />
        </Section>
      </>
    );
  const [title, why] = {
    nothing: ["Nothing here answers this", "Other words may find it. Below is what comes closest."],
    failed: ["No answer came", problem ?? "The agent gave none."],
    changed: [
      "Something this answer was made of has changed",
      "So the answer was deleted. Ask again for one of what is there now.",
    ],
    closed: ["You can no longer read something this answer was made of", "Ask again for one of what you can read now."],
  }[state as "nothing" | "failed" | "changed" | "closed"];
  return (
    <>
      <Alert title={title} actions={state !== "nothing" && <AskAgain id={id} question={question} />}>
        {why}
      </Alert>
      <Closest words={question} />
    </>
  );
}

function AskAgain({ id, question }: { id: string; question: string }) {
  const { go } = useRoute();
  const ask = useCall("questions.ask");
  const drop = useCall("questions.drop");
  const again = async () => {
    const made = await ask.run({ question });
    go(`/questions/${made.id}`);
    await drop.run({ question: id });
  };
  return (
    <>
      <Button call={ask} onPress={() => void again().catch(() => {})}>
        Ask again
      </Button>
      {ask.error && <span>{ask.error.message}</span>}
    </>
  );
}

/** Without an answer, what one could be made of. */
function Closest({ words }: { words: string }) {
  const found = useWatch("questions.find", { words });
  return (
    <WatchView
      watch={found}
      isEmpty={({ found }) => found.length === 0}
      empty={null}
      skeleton={<Skeleton kind="list" />}
    >
      {({ found }) => (
        <Section title="What comes closest">
          <Sources label="What comes closest" sources={found} />
        </Section>
      )}
    </WatchView>
  );
}

const OPENS = { message: "message", file: "file", page: "wiki", task: "task" } as const;
/** Beyond the brain: read in the viewer's name each time, and kept nowhere. */
function Yours({ words }: { words: string }) {
  const found = useWatch("questions.yours", { words });
  return (
    <Section
      title="Elsewhere in what you see"
      hint="A search over your own channels, files, pages and tasks. No answer is made of it, nobody else sees it, and the app keeps none of it."
    >
      <WatchView
        watch={found}
        isEmpty={({ found }) => found.length === 0}
        empty={<Empty size="line" title="Nothing else" />}
        skeleton={<Skeleton kind="list" />}
      >
        {({ found }) => (
          <List label="Elsewhere in what you see">
            {found.map(({ kind, id, title, text, channel }) => (
              <ListRow
                key={id}
                title={title}
                meta={
                  <Stack gap={1}>
                    {channel && <span>{channel}</span>}
                    <span dir="auto">{begins(text)}</span>
                  </Stack>
                }
                onPress={() => open(OPENS[kind], id)}
              />
            ))}
          </List>
        )}
      </WatchView>
    </Section>
  );
}
