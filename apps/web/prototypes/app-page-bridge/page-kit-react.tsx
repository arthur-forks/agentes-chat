// PROTOTYPE, throwaway. The same inbox as a React page on what the platform puts in the frame: React, the product's
// components and the hooks over `window.app`. The page carries only its own code, one component of its own included.
import { Button, mount, Segmented, Skeleton, State, TextField, useRoute, useWatch } from "@agenteschat/app-kit";
import { useEffect, useRef, useState } from "react";

type Watched<T> = { status: "loading" | "slow" | "ok" | "error"; data?: T; error?: Error; retry?: () => void };
type Row = { id: string; name: string; last: string; lastAt: number; unread: number };
type Msg = { id?: string; tmp?: number; from: string; by?: string; text: string; at: number; state?: string };
type Conv = { id: string; name: string; phone: string; status: string; unread: number; windowOpen: boolean; messages: Msg[] };
declare const app: {
  locale: string;
  call(tool: string, input?: unknown): Promise<unknown>;
  watch(tool: string, input: unknown, fn: (s: Watched<unknown>) => void): () => void;
  go(path: string): void;
  back(fallback: string): void;
  onRoute(fn: (route: string) => void): () => void;
};

const time = (t: number) => {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(app.locale, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString(app.locale, { day: "numeric", month: "short" });
};

/** The app's own component: nothing of the platform's draws an unread count, so the app made one. */
const Unread = ({ n }: { n: number }) => (n ? <i>{n > 99 ? "99+" : n}</i> : null);

function List({ current }: { current: string | null }) {
  const [filter, setFilter] = useState("open");
  const [q, setQ] = useState("");
  const [stopped, setStopped] = useState(false);
  const list = useWatch<Row[]>(stopped ? null : "listConversations", { status: filter });
  const shown = (list.data ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
  return (
    <aside className="ap-list">
      <div className="ap-head">
        <h1 className="ap-title">Inbox</h1>
        <div className="ap-tools">
          <TextField type="search" placeholder="Search" aria-label="Search conversations" onChange={(e) => setQ(e.target.value.trim().toLowerCase())} />
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "open", label: "Open" },
              { value: "closed", label: "Closed" },
            ]}
          />
        </div>
      </div>
      <div className="ap-rows">
        {stopped ? (
          <State title="Stopped" action="Load again" onAction={() => setStopped(false)} />
        ) : list.status === "error" ? (
          <State title="Couldn't load the inbox" line={list.error?.message} action="Try again" onAction={list.retry} />
        ) : !list.data ? (
          <>
            <Skeleton />
            {list.status === "slow" && (
              <div className="ap-slow">
                Still loading.{" "}
                <button type="button" className="ap-link" onClick={() => setStopped(true)}>
                  Stop
                </button>
              </div>
            )}
          </>
        ) : !shown.length ? (
          <State
            title={q ? "Nothing matches" : filter === "open" ? "No open conversations" : "No closed conversations"}
            line={q ? undefined : "A customer's message shows here as soon as it arrives."}
          />
        ) : (
          shown.map((c) => (
            <button key={c.id} type="button" className="ap-row" data-unread={c.unread ? "" : undefined} aria-current={c.id === current} onClick={() => app.go(`/c/${c.id}`)}>
              <b>{c.name}</b>
              <time>{time(c.lastAt)}</time>
              <span>{c.last}</span>
              <Unread n={c.unread} />
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

function Detail({ id }: { id: string }) {
  const conv = useWatch<Conv>("getConversation", { id });
  const [sending, setSending] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const thread = useRef<HTMLDivElement>(null);
  const read = useRef(false);
  const c = conv.data;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per conversation
  useEffect(() => {
    if (c && c.unread && !read.current) {
      read.current = true;
      app.call("markRead", { id }).catch(() => {});
    }
  }, [c?.id]);
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = 1e9;
  });
  const back = (
    <button type="button" className="ap-sm ap-back" onClick={() => app.back("/")}>
      Back
    </button>
  );
  const send = (body: string) => {
    const m: Msg = { tmp: Date.now() + Math.random(), from: "us", text: body, at: Date.now(), state: "sending" };
    setSending((all) => [...all, m]);
    app.call("reply", { id, text: body }).then(
      () => setSending((all) => all.filter((x) => x.tmp !== m.tmp)),
      () => setSending((all) => all.map((x) => (x.tmp === m.tmp ? { ...x, state: "failed" } : x))),
    );
  };
  if (conv.status === "error")
    return (
      <main className="ap-main">
        <div className="ap-bar">{back}<div /></div>
        <State title="Couldn't open this conversation" line={conv.error?.message} action="Try again" onAction={conv.retry} />
      </main>
    );
  if (!c)
    return (
      <main className="ap-main">
        <div className="ap-bar">{back}<div /></div>
        <Skeleton />
        {conv.status === "slow" && <div className="ap-slow">Still loading. You can go back and it keeps trying.</div>}
      </main>
    );
  return (
    <main className="ap-main">
      <div className="ap-bar">
        {back}
        <div>
          <h2>{c.name}</h2>
          <small>
            {c.phone} · {c.status === "open" ? "Open" : "Closed"}
          </small>
        </div>
        <Button small onClick={() => app.call("setStatus", { id, status: c.status === "open" ? "closed" : "open" }).catch(() => {})}>
          {c.status === "open" ? "Close" : "Reopen"}
        </Button>
      </div>
      <div className="ap-thread" ref={thread}>
        {[...c.messages, ...sending].map((m) => (
          <div key={m.id ?? m.tmp} className="ap-msg" data-us={m.from === "us" ? "" : undefined} data-state={m.state}>
            {m.text}
            <small>
              {m.state === "sending" ? (
                "Sending"
              ) : m.state === "failed" ? (
                <>
                  Not sent.{" "}
                  <button
                    type="button"
                    className="ap-link"
                    onClick={() => {
                      setSending((all) => all.filter((x) => x.tmp !== m.tmp));
                      send(m.text);
                    }}
                  >
                    Try again
                  </button>
                </>
              ) : (
                `${m.from === "us" ? `${m.by} · ` : ""}${time(m.at)}`
              )}
            </small>
          </div>
        ))}
      </div>
      {c.windowOpen ? (
        <form
          className="ap-compose"
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim();
            if (!t) return;
            setText("");
            send(t);
          }}
        >
          <textarea
            className="ac-in"
            rows={1}
            placeholder="Reply"
            aria-label="Reply"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <Button type="submit" lead>
            Send
          </Button>
        </form>
      ) : (
        <div className="ap-note">The 24-hour window closed. Only an approved template can be sent now.</div>
      )}
    </main>
  );
}

function Inbox() {
  const route = useRoute();
  const id = /^\/c\/(.+)$/.exec(route)?.[1] ?? null;
  return (
    <div className="ap" data-view={id ? "detail" : "list"}>
      <List current={id} />
      {id ? (
        <Detail key={id} id={id} />
      ) : (
        <main className="ap-main">
          <State title="Pick a conversation" line="Its messages and the reply box show here." />
        </main>
      )}
    </div>
  );
}

mount(<Inbox />);
