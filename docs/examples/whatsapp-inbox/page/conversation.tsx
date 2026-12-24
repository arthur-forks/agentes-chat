import {
  Alert,
  Button,
  Confirm,
  Field,
  Form,
  Icon,
  LongText,
  Page,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useRoute,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TEXT_CHARS } from "../lib/limits";
import { nameOf } from "./names";

type Read = ToolOutput<"inbox.read">;
type Message = Read["messages"][number];

/** The kit has no part for a message: these are its tokens, so that they follow the theme and the workspace's colour. */
const STYLES = `
.wa-messages { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; padding: 0; }
.wa-day { align-self: center; color: var(--muted); font-size: var(--text-sm); }
.wa-message { display: flex; flex-direction: column; gap: var(--space-1); align-items: flex-start; max-width: min(85%, 64ch); }
.wa-message[data-mine] { align-self: flex-end; align-items: flex-end; }
.wa-text { padding: var(--space-2) var(--space-3); border-radius: var(--radius-lg); background: var(--plate); white-space: pre-wrap; overflow-wrap: anywhere; }
.wa-message[data-mine] .wa-text { background: var(--agent-soft); }
.wa-about { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); color: var(--muted); font-size: var(--text-sm); }
.wa-message[data-mine] .wa-about { justify-content: flex-end; text-align: end; }
.wa-stands { display: inline-flex; align-items: center; gap: var(--space-1); }
.wa-until { color: var(--muted); font-size: var(--text-sm); }
`;

/** Now, again every half a minute: the 24 hours end while the page is open. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const ticking = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(ticking);
  }, []);
  return now;
}

export function Conversation(props: { id: string; before?: string; draft: string; onDraft: (text: string) => void }) {
  const { id, before } = props;
  const read = useWatch("inbox.read", { conversation: id, before });
  const done = useCall("inbox.done");
  const title = read.data ? nameOf(read.data.conversation) : "Conversation";
  const seen = read.data?.seen;
  const canEnd = read.data?.conversation.waiting && !before && seen;
  const { number, name } = read.data?.conversation ?? {};
  return (
    <Page
      title={title}
      meta={name && number ? `+${number}` : undefined}
      actions={
        canEnd ? (
          <Button call={done} onPress={() => void done.run({ conversation: id, seen }).catch(() => {})}>
            No answer needed
          </Button>
        ) : undefined
      }
    >
      <style>{STYLES}</style>
      {done.error && <Alert tone="danger">{done.error.message}</Alert>}
      <WatchView watch={read} isEmpty={() => false} skeleton={<Skeleton count={6} />}>
        {(data) => <Thread {...props} data={data} />}
      </WatchView>
    </Page>
  );
}

function Thread({
  data: { conversation, messages, earlier, seen },
  id,
  before,
  draft,
  onDraft,
}: { data: Read } & Parameters<typeof Conversation>[0]) {
  const { go, back } = useRoute();
  const { date } = useLocale();
  // A conversation is read from its end, and what comes while it is open shows there.
  useLayoutEffect(() => {
    if (!before) document.scrollingElement?.scrollTo(0, document.scrollingElement.scrollHeight);
  }, [seen, before]);
  let day = "";
  return (
    <Stack>
      {earlier && messages[0] && (
        <Button onPress={() => go(`/inbox/${id}/before/${messages[0]?.id}`)}>Earlier messages</Button>
      )}
      <ol className="wa-messages">
        {messages.map((message) => {
          const its = date(message.at, "long");
          const isNewDay = its !== day;
          day = its;
          return (
            <Fragment key={message.id}>
              {isNewDay && <li className="wa-day">{its}</li>}
              <OneMessage message={message} seen={seen} />
            </Fragment>
          );
        })}
      </ol>
      {before ? (
        <Button onPress={() => back(`/inbox/${id}`)}>Newer messages</Button>
      ) : (
        <Answer conversation={conversation} seen={seen} draft={draft} onDraft={onDraft} />
      )}
    </Stack>
  );
}

const STANDS = {
  sending: { icon: "clock", words: "Sending" },
  sent: { icon: "check", words: "Sent" },
  delivered: { icon: "checks", words: "Delivered" },
  read: { icon: "eye", words: "Read" },
  failed: { icon: "alert", words: "Not sent" },
  unsure: { icon: "question", words: "May not have arrived" },
} as const;

/** Meta's own words end with a full stop or without. */
const sentence = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`);

function OneMessage({ message, seen }: { message: Message; seen: string }) {
  const { date, time } = useLocale();
  const { incoming, text, at, late, state, by, problem, sentAgain } = message;
  const stands = state && STANDS[state];
  const isLost = state === "failed" || state === "unsure";
  return (
    <li className="wa-message" data-mine={incoming ? undefined : ""}>
      <div className="wa-text" dir="auto">
        {text}
      </div>
      <div className="wa-about">
        <span>{by ? `${by}, ${time(at)}` : time(at)}</span>
        {late && <span>{`Came late, ${date(late)} at ${time(late)}`}</span>}
        {stands && (
          <span className="wa-stands">
            <Icon name={stands.icon} size="sm" tone={isLost ? "danger" : undefined} />
            {stands.words}
          </span>
        )}
      </div>
      {state === "sending" && problem && (
        <div className="wa-about">{sentence(problem)} It is tried again by itself.</div>
      )}
      {isLost && (
        <div className="wa-about">
          {state === "failed"
            ? sentence(problem ?? "WhatsApp refused it")
            : "WhatsApp didn't confirm it. If it did arrive, this changes by itself."}
          {sentAgain && " It was sent again below."}
        </div>
      )}
      {isLost && !sentAgain && <SendAgain message={message} seen={seen} />}
    </li>
  );
}

function SendAgain({ message: { id, state }, seen }: { message: Message; seen: string }) {
  const again = useCall("inbox.again");
  const [isAsking, setAsking] = useState(false);
  const send = () => {
    setAsking(false);
    void again.run({ message: id, seen }).catch(() => {});
  };
  return (
    <>
      <Button size="sm" call={again} onPress={state === "unsure" ? () => setAsking(true) : send}>
        Send again
      </Button>
      {again.error && <Alert tone="danger">{again.error.message}</Alert>}
      <Confirm
        open={isAsking}
        onClose={() => setAsking(false)}
        title="Send this answer again?"
        action="Send again"
        onPress={send}
      >
        Nobody knows whether the first one arrived. If it did, they get the same text twice.
      </Confirm>
    </>
  );
}

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16)).join("-");

function Answer({
  conversation,
  seen,
  draft,
  onDraft,
}: { conversation: Read["conversation"]; seen: string } & Pick<
  Parameters<typeof Conversation>[0],
  "draft" | "onDraft"
>) {
  const { date, time } = useLocale();
  const now = useNow();
  const answer = useCall("inbox.answer");
  // Pressed again after an error, the same text is the same attempt: the first may have been kept, with its reply lost.
  const attempts = useRef({ text: "", is: "" });
  const { until } = conversation;
  if (!until || Date.parse(until) <= now)
    return (
      <Alert title="WhatsApp takes no answer now">
        They last wrote more than 24 hours ago. Until they write again only a template that Meta approved may go out,
        and this inbox can't send one.
      </Alert>
    );
  const send = async () => {
    const attempt = attempts.current.text === draft ? attempts.current.is : random();
    attempts.current = { text: draft, is: attempt };
    await answer.run({ conversation: conversation.id, text: draft, seen, attempt });
    attempts.current = { text: "", is: "" };
    onDraft("");
  };
  return (
    <Stack gap={2}>
      <Form submit="Send" call={answer} disabled={draft.trim() === ""} onSubmit={() => void send().catch(() => {})}>
        <Field
          label="Your answer"
          hint="Only text goes out from here: no pictures, files, voice messages or templates."
        >
          <LongText rows={2} maxLength={TEXT_CHARS} value={draft} onChange={onDraft} />
        </Field>
      </Form>
      <span className="wa-until">
        {`WhatsApp takes answers until ${date(until)}, ${time(until)}: 24 hours after they last wrote.`}
      </span>
    </Stack>
  );
}
