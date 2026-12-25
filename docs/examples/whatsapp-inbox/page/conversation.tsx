import {
  Alert,
  Button,
  Confirm,
  Field,
  Form,
  Icon,
  LongText,
  Page,
  Row,
  Skeleton,
  Stack,
  type ToolOutput,
  useCall,
  useLocale,
  useRoute,
  useViewer,
  useWatch,
  WatchView,
} from "@agenteschat/app-kit";
import type { AddedFile } from "@agenteschat/app-kit/files";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TEXT_CHARS } from "../lib/limits";
import { AddedFiles, AddFiles, isStuck, MessageFile, useAdded } from "./files";
import { hasIt, nameOf, sentence } from "./names";

type Read = ToolOutput<"inbox.read">;
type Message = Read["messages"][number];

/** What somebody began to answer. */
export interface Draft {
  text: string;
  files: AddedFile[];
  /** The agent's draft that was put in, by its id: it goes in once, whatever becomes of its words. */
  from: string | null;
}
export const NOTHING: Draft = { text: "", files: [], from: null };
/** By what it was: a file is added when its upload ends, whatever was written meanwhile. */
type OnDraft = (change: (draft: Draft) => Draft) => void;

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
.wa-file { width: min(100%, 44ch); border-radius: var(--radius-lg); background: var(--plate); }
.wa-message[data-mine] .wa-file { background: var(--agent-soft); }
.wa-sound { padding: var(--space-2) var(--space-4); }
.wa-line:not(:first-child) { border-top: 1px solid var(--line); }
.wa-line + * { border-top: 1px solid var(--line); }
.wa-sticker { max-width: 16ch; }
.wa-grows { flex: 1; min-width: 0; }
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

export function Conversation(props: { id: string; before?: string; draft: Draft; onDraft: OnDraft }) {
  const { id, before } = props;
  const read = useWatch("inbox.read", { conversation: id, before });
  const viewer = useViewer();
  const done = useCall("inbox.done");
  const take = useCall("inbox.take");
  const title = read.data ? nameOf(read.data.conversation) : "Conversation";
  const seen = read.data?.seen;
  const canEnd = read.data?.conversation.waiting && !before && seen;
  const { number, name, has } = read.data?.conversation ?? {};
  const isMine = has?.id === viewer.id;
  const about = [name && number && `+${number}`, has && hasIt(has, viewer)].filter(Boolean).join(" · ");
  return (
    <Page
      title={title}
      meta={about || undefined}
      actions={
        read.data && (
          <>
            <Button call={take} onPress={() => void take.run({ conversation: id, take: !isMine }).catch(() => {})}>
              {isMine ? "Let it go" : "Take it"}
            </Button>
            {canEnd && (
              <Button call={done} onPress={() => void done.run({ conversation: id, seen }).catch(() => {})}>
                No answer needed
              </Button>
            )}
          </>
        )
      }
    >
      <style>{STYLES}</style>
      {done.error && <Alert tone="danger">{done.error.message}</Alert>}
      {take.error && <Alert tone="danger">{take.error.message}</Alert>}
      <WatchView watch={read} isEmpty={() => false} skeleton={<Skeleton count={6} />}>
        {(data) => <Thread {...props} data={data} />}
      </WatchView>
    </Page>
  );
}

function Thread({
  data: { conversation, messages, earlier, seen, addTo, draft: drafted },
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
              <OneMessage message={message} seen={seen} from={nameOf(conversation)} />
            </Fragment>
          );
        })}
      </ol>
      {before ? (
        <Button onPress={() => back(`/inbox/${id}`)}>Newer messages</Button>
      ) : (
        <Answer
          conversation={conversation}
          seen={seen}
          addTo={addTo}
          drafted={drafted}
          draft={draft}
          onDraft={onDraft}
        />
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

function OneMessage({ message, seen, from }: { message: Message; seen: string; from: string }) {
  const { date, time } = useLocale();
  const { id, incoming, text, file, at, late, state, by, problem, sentAgain } = message;
  const stands = state && STANDS[state];
  const isLost = state === "failed" || state === "unsure";
  return (
    <li className="wa-message" data-mine={incoming ? undefined : ""}>
      {file && <MessageFile id={id} file={file} from={incoming ? from : (by ?? "the team")} />}
      {(text !== "" || !file) && (
        <div className="wa-text" dir="auto">
          {text}
        </div>
      )}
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
        Nobody knows whether the first one arrived. If it did, they get the same message twice.
      </Confirm>
    </>
  );
}

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16)).join("-");

function Answer({
  conversation,
  seen,
  addTo,
  drafted,
  draft,
  onDraft,
}: Pick<Read, "conversation" | "seen" | "addTo"> & { drafted: Read["draft"] } & Pick<
    Parameters<typeof Conversation>[0],
    "draft" | "onDraft"
  >) {
  const { date, time } = useLocale();
  const now = useNow();
  const answer = useCall("inbox.answer");
  const { added, error } = useAdded(conversation.id, draft.files);
  // Pressed again after an error, the same answer is the same attempt: the first may have been kept, with its reply lost.
  const attempts = useRef({ of: "", is: "" });
  const { go } = useRoute();
  const { until, way, paired } = conversation;
  if (way === "phone" && !paired)
    return (
      <Alert
        title="The phone they wrote to isn't paired"
        actions={<Button onPress={() => go("/setup/phone")}>See the phone</Button>}
      >
        Once it is paired with this inbox again they can be answered here. Until then only the phone itself can.
      </Alert>
    );
  if (way === "meta" && (!until || Date.parse(until) <= now))
    return (
      <Alert title="WhatsApp takes no answer now">
        They last wrote more than 24 hours ago. Until they write again only a template that Meta approved may go out,
        and this inbox can't send one.
      </Alert>
    );
  const send = async () => {
    const { text } = draft;
    const files = draft.files.map(({ path }) => path);
    const of = JSON.stringify([text, files]);
    const attempt = attempts.current.of === of ? attempts.current.is : random();
    attempts.current = { of, is: attempt };
    await answer.run({ conversation: conversation.id, text, files, seen, attempt });
    attempts.current = { of: "", is: "" };
    // What was still on its way as it went is the next answer's.
    onDraft((now) => ({ ...now, text: "", files: now.files.filter(({ path }) => !files.includes(path)) }));
  };
  return (
    <Stack gap={2}>
      <FromAgent conversation={conversation.id} drafted={drafted} draft={draft} onDraft={onDraft} />
      <Form
        submit="Send"
        call={answer}
        disabled={(draft.text.trim() === "" && draft.files.length === 0) || isStuck(added)}
        onSubmit={() => void send().catch(() => {})}
      >
        <Field
          label="Your answer"
          hint="A screenshot you copied can be pasted here. Each file goes out as a message, and what you write goes with the first."
        >
          <LongText
            rows={2}
            maxLength={TEXT_CHARS}
            value={draft.text}
            onChange={(text) => onDraft((now) => ({ ...now, text }))}
          />
        </Field>
        {added.length > 0 && (
          <AddedFiles
            added={added}
            onRemove={(path) => onDraft((now) => ({ ...now, files: now.files.filter((one) => one.path !== path) }))}
          />
        )}
        {error && <Alert tone="danger">{error.message}</Alert>}
        <AddFiles
          to={addTo}
          many={draft.files.length}
          disabled={answer.pending}
          onAdd={(files) => onDraft((now) => ({ ...now, files: [...now.files, ...files] }))}
        />
      </Form>
      {until && (
        <span className="wa-until">
          {`WhatsApp takes answers until ${date(until)}, ${time(until)}: 24 hours after they last wrote.`}
        </span>
      )}
    </Stack>
  );
}

/** What an agent drafts goes into an empty field by itself, and beside words of the person's own only as they say so. */
function FromAgent({
  conversation,
  drafted,
  draft,
  onDraft,
}: { conversation: string; drafted: Read["draft"] } & Pick<Parameters<typeof Conversation>[0], "draft" | "onDraft">) {
  const ask = useCall("draft.ask");
  const drop = useCall("draft.drop");
  const isIn = drafted !== null && draft.from === drafted.id;
  const isEmpty = draft.text === "";
  const put = () => drafted && onDraft((now) => ({ ...now, text: drafted.text, from: drafted.id }));
  useEffect(() => {
    if (drafted?.state === "ready" && !isIn && isEmpty) put();
  });
  const again = () => void ask.run({ conversation }).catch(() => {});
  // Its words go too, as long as they are still the agent's.
  const letGo = () =>
    void drop.run({ conversation }).then(
      () => onDraft((now) => (now.text === drafted?.text ? { ...now, text: "" } : now)),
      () => {},
    );
  const wrong = ask.error ?? drop.error;
  const problem = wrong && <Alert tone="danger">{wrong.message}</Alert>;
  if (!drafted)
    return (
      <Row>
        {problem}
        <Button size="sm" icon="agent" call={ask} onPress={again}>
          Draft an answer
        </Button>
      </Row>
    );
  if (drafted.state === "asked")
    return (
      <>
        {problem}
        <Alert
          title="An agent is drafting an answer"
          actions={
            <Button size="sm" call={drop} onPress={letGo}>
              Stop waiting
            </Button>
          }
        >
          It takes a minute or more, and nothing is sent. You can write your own meanwhile.
        </Alert>
      </>
    );
  const isReady = drafted.state === "ready";
  const old = drafted.old ? " They wrote again since." : "";
  return (
    <>
      {problem}
      <Alert
        tone={isReady && !drafted.note && !drafted.old ? "neutral" : "warn"}
        title={
          isReady
            ? isIn
              ? "An agent drafted this. Read it before you send it."
              : "An agent's draft is ready"
            : "No draft came"
        }
        actions={
          <>
            <Button size="sm" call={drop} onPress={letGo}>
              {isReady ? "Discard it" : "Close"}
            </Button>
            {(!isReady || drafted.old) && (
              <Button size="sm" call={ask} onPress={again}>
                Draft again
              </Button>
            )}
            {isReady && !isIn && (
              <Button size="sm" onPress={put}>
                Put it in place of yours
              </Button>
            )}
          </>
        }
      >
        {`${isReady ? (drafted.note ? `Check first: ${sentence(drafted.note)}` : "") : sentence(drafted.note ?? "The agent gave none")}${old}`.trim() ||
          undefined}
      </Alert>
    </>
  );
}
