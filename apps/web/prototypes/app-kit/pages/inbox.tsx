// PROTOTYPE, throwaway. An app's page as an agent would write it: one component on the App kit, with two parts of its
// own (a message bubble, the thread) drawn from the tokens. It imports nothing but React's hooks and the kit.
import { Alert, Button, Chip, Count, Dialog, Empty, List, ListAndPage, ListRow, LongText, MenuItem, MoreMenu, Page, Person, PersonPicker, Row, SearchInput, Segmented, Thing, useCall, useLocale, useRoute, useViewer, useWatch, Watch } from "@agenteschat/app-kit";
import { useEffect, useRef, useState } from "react";

type RowOf = { id: string; name: string; last: string; lastAt: number; unread: number; status: string };
type Msg = { id: string; from: "us" | "them"; by?: string; text: string; at: number; sending?: boolean };
type Conv = { id: string; name: string; phone: string; status: "open" | "closed"; unread: number; windowOpen: boolean; owner?: string; channel?: string; messages: Msg[] };

const CSS = `
.wa-list{display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-3)}
.wa-conv{display:flex;flex-direction:column;flex:1;min-height:0}
.wa-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2) var(--space-4);padding:var(--space-3) var(--space-4);border-block-end:1px solid var(--line)}
.wa-head h2{margin:0;font-size:var(--text-md);line-height:24px}
.wa-head small{display:block;color:var(--ink-muted);font-size:var(--text-sm)}
.wa-facts{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-4);padding:var(--space-2) var(--space-4);border-block-end:1px solid var(--line);font-size:var(--text-sm);color:var(--ink-muted)}
.wa-latest{padding:var(--space-2) var(--space-4);border-block-end:1px solid var(--line);font-size:var(--text-sm);color:var(--ink-muted)}
.wa-thread{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-4)}
.wa-msg{align-self:flex-start;max-width:min(78%,560px);padding:var(--space-2) var(--space-3);border-radius:var(--radius-lg);background:var(--surface-sunken);white-space:pre-wrap}
.wa-msg[data-us]{align-self:flex-end;background:var(--ink);color:var(--bg)}
.wa-msg[data-sending]{opacity:.6}
.wa-msg small{display:block;margin-block-start:2px;font-size:var(--text-xs);opacity:.7}
.wa-compose{display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-3) var(--space-4);border-block-start:1px solid var(--line)}
.wa-compose__row{display:flex;align-items:flex-end;gap:var(--space-2)}
.wa-compose__row>:first-child{flex:1;min-width:0}
.wa-time{color:var(--ink-muted);font-size:var(--text-xs);white-space:nowrap}
`;

function Conversations({ current }: { current: string | null }) {
  const { go } = useRoute();
  const { when } = useLocale();
  const [status, setStatus] = useState("open");
  const [q, setQ] = useState("");
  const list = useWatch<RowOf[]>("listConversations", { status });
  return (
    <div className="wa-list">
      <SearchInput value={q} onChange={setQ} placeholder="Search conversations" />
      <Segmented
        label="Which conversations"
        value={status}
        onChange={setStatus}
        small
        options={[
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
        ]}
      />
      <Watch watch={list} rows={5} empty={{ icon: "inbox", title: status === "open" ? "No open conversations" : "No closed conversations", line: "A customer's message shows here as soon as it arrives." }}>
        {(rows) => {
          const shown = rows.filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
          if (!shown.length) return <Empty icon="search" title="Nothing matches" />;
          return (
            <List>
              {shown.map((c) => (
                <ListRow
                  key={c.id}
                  title={c.name}
                  meta={c.last}
                  current={c.id === current}
                  onPress={() => go(`/c/${c.id}`)}
                  trailing={
                    <Row gap={2} wrap={false}>
                      {c.unread > 0 && <Count>{c.unread > 99 ? "99+" : c.unread}</Count>}
                      <span className="wa-time">{when(c.lastAt)}</span>
                    </Row>
                  }
                />
              ))}
            </List>
          );
        }}
      </Watch>
    </div>
  );
}

function Conversation({ id }: { id: string }) {
  const viewer = useViewer();
  const { when } = useLocale();
  const conv = useWatch<Conv>("getConversation", { id });
  const [text, setText] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [owner, setOwner] = useState<string | undefined>();
  const thread = useRef<HTMLDivElement>(null);
  // The reply shows at once, marked as on its way. If the write fails the kit drops it, and the words go back to the box.
  const reply = useCall<{ id: string; text: string }>("reply", {
    update: (input, lay) => lay<Conv>("getConversation", { id: input.id }, (c) => ({ ...c, messages: [...c.messages, { id: `tmp${c.messages.length}`, from: "us", by: viewer.name, text: input.text, at: Date.now(), sending: true }] })),
  });
  const setStatus = useCall<{ id: string; status: string }>("setStatus", {
    update: (input, lay) => lay<Conv>("getConversation", { id: input.id }, (c) => ({ ...c, status: input.status as Conv["status"] })),
  });
  const assign = useCall<{ id: string; owner: string }>("assign");
  const markRead = useCall<{ id: string }>("markRead");
  const c = conv.data;
  // A read of the workspace in the person's name: the kit draws "Not shown" by itself when they lent no view.
  const posts = useWatch<{ id: string; text: string }[]>(c?.channel ? "channelPosts" : null);
  const count = c?.messages.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per conversation
  useEffect(() => {
    if (c?.unread && !markRead.refused) markRead.run({ id }).catch(() => {});
  }, [c?.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new message
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = 1e9;
  }, [count]);
  const send = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    reply.run({ id, text: body }).catch(() => setText(body));
  };
  return (
    <div className="wa-conv">
      <Watch watch={conv} rows={6}>
        {(c) => (
          <>
            <div className="wa-head">
              <div>
                <h2>{c.name}</h2>
                <small>{c.phone}</small>
              </div>
              <Row gap={2}>
                <Chip tone={c.status === "open" ? "info" : "neutral"}>{c.status === "open" ? "Open" : "Closed"}</Chip>
                <Button small refused={setStatus.refused} onPress={() => setStatus.run({ id, status: c.status === "open" ? "closed" : "open" }).catch(() => {})}>
                  {c.status === "open" ? "Close" : "Reopen"}
                </Button>
                <MoreMenu label={`Actions for ${c.name}`}>
                  <MenuItem icon="person" disabled={Boolean(assign.refused)} onPress={() => setAssigning(true)}>
                    Assign to someone
                  </MenuItem>
                  <MenuItem icon="copy" onPress={() => {}}>
                    Copy the number
                  </MenuItem>
                </MoreMenu>
              </Row>
            </div>
            <div className="wa-facts">
              <span>Handled by</span>
              {c.owner ? <Person id={c.owner} /> : <span>nobody yet</span>}
              {c.channel && (
                <>
                  <span>Posts to</span>
                  <Thing kind="channel" id={c.channel} />
                </>
              )}
            </div>
            {c.channel && (
              <div className="wa-latest">
                <Watch watch={posts} rows={1}>
                  {(rows) => <span>Latest there: {rows[0]?.text}</span>}
                </Watch>
              </div>
            )}
            <div className="wa-thread" ref={thread}>
              {c.messages.map((m) => (
                <div key={m.id} className="wa-msg" data-us={m.from === "us" ? "" : undefined} data-sending={m.sending ? "" : undefined} dir="auto">
                  {m.text}
                  <small>{m.sending ? "Sending" : `${m.from === "us" ? `${m.by} · ` : ""}${when(m.at)}`}</small>
                </div>
              ))}
            </div>
            {c.windowOpen ? (
              <div className="wa-compose">
                {reply.error && (
                  <Alert tone="danger" title="Not sent" action={<Button small onPress={send}>Try again</Button>}>
                    {reply.error.message} Your words are back in the box.
                  </Alert>
                )}
                <div className="wa-compose__row">
                  <LongText value={text} onChange={setText} rows={1} placeholder="Reply" label="Reply" onEnter={reply.refused ? undefined : send} />
                  <Button kind="main" icon="send" refused={reply.refused} onPress={send}>
                    Send
                  </Button>
                </div>
              </div>
            ) : (
              <div className="wa-compose">
                <Alert tone="warn">The 24-hour window closed. Only an approved template can be sent now.</Alert>
              </div>
            )}
            <Dialog
              open={assigning}
              onClose={() => setAssigning(false)}
              title="Assign this conversation"
              description="They get a notification. Only people who can open this app are listed."
              actions={
                <>
                  <Button onPress={() => setAssigning(false)}>Cancel</Button>
                  <Button
                    kind="main"
                    disabled={!owner}
                    busy={assign.pending}
                    onPress={() =>
                      owner &&
                      assign.run({ id, owner }).then(
                        () => setAssigning(false),
                        () => {},
                      )
                    }
                  >
                    Assign
                  </Button>
                </>
              }
            >
              <PersonPicker value={owner} onChange={setOwner} label="Who handles it" />
              {assign.error && <Alert tone="danger">{assign.error.message}</Alert>}
            </Dialog>
          </>
        )}
      </Watch>
    </div>
  );
}

export default function Inbox() {
  const { route } = useRoute();
  const id = /^\/c\/([^/]+)/.exec(route)?.[1] ?? null;
  return (
    <Page title="Inbox" meta="WhatsApp messages from customers" fill>
      <style>{CSS}</style>
      <ListAndPage open={Boolean(id)} back={{ to: "/", label: "Inbox" }} list={<Conversations current={id} />}>
        {id ? (
          <Conversation key={id} id={id} />
        ) : (
          <Empty icon="message" title="Pick a conversation">
            Its messages and the reply box show here.
          </Empty>
        )}
      </ListAndPage>
    </Page>
  );
}
