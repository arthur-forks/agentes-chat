// PROTOTYPE, throwaway. The same inbox as a React page, bundled to one inline script, over the same `window.app`.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

type Watched<T> = { status: "loading" | "slow" | "ok" | "error"; data?: T; error?: Error; retry?: () => void };
type Row = { id: string; name: string; last: string; lastAt: number; unread: number };
type Msg = { id?: string; tmp?: number; from: string; by?: string; text: string; at: number; state?: string };
type Conv = { id: string; name: string; phone: string; status: string; unread: number; windowOpen: boolean; messages: Msg[] };
declare const app: {
  locale: string;
  call(tool: string, input?: unknown): Promise<unknown>;
  watch(tool: string, input: unknown, fn: (s: Watched<unknown>) => void): () => void;
  go(path: string): void;
  onRoute(fn: (route: string) => void): () => void;
};

/** A read kept fresh. The last good data stays while a newer answer is on its way. */
function useWatch<T>(tool: string | null, input: unknown): Watched<T> & { stop: () => void } {
  const [s, set] = useState<Watched<T>>({ status: "loading" });
  const stop = useRef<() => void>(() => {});
  const key = JSON.stringify(input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the input by value
  useEffect(() => {
    if (!tool) return;
    set({ status: "loading" });
    const off = app.watch(tool, input, (next) =>
      set((prev) => (next.status === "ok" || next.status === "error" ? (next as Watched<T>) : { ...prev, status: next.status })),
    );
    stop.current = off;
    return off;
  }, [tool, key]);
  return { ...s, stop: () => stop.current() };
}

function useRoute() {
  const [route, set] = useState("/");
  useEffect(() => app.onRoute(set), []);
  return route;
}

const time = (t: number) => {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(app.locale, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString(app.locale, { day: "numeric", month: "short" });
};

function State({ title, line, action, onAction }: { title: string; line?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="ap-state">
      <b>{title}</b>
      {line && <span>{line}</span>}
      {action && (
        <button type="button" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}
const Skel = () => (
  <>
    <div className="ap-skel" />
    <div className="ap-skel" />
    <div className="ap-skel" />
  </>
);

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
          <input className="ac-in" type="search" placeholder="Search" aria-label="Search conversations" onChange={(e) => setQ(e.target.value.trim().toLowerCase())} />
          <div className="ac-seg" role="group">
            {["open", "closed"].map((v) => (
              <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}>
                {v === "open" ? "Open" : "Closed"}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ap-rows">
        {stopped ? (
          <State title="Stopped" action="Load again" onAction={() => setStopped(false)} />
        ) : list.status === "error" ? (
          <State title="Couldn't load the inbox" line={list.error?.message} action="Try again" onAction={list.retry} />
        ) : !list.data ? (
          <>
            <Skel />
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
              {c.unread > 0 && <i>{c.unread > 99 ? "99+" : c.unread}</i>}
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
    <button type="button" className="ap-sm ap-back" onClick={() => app.go("/")}>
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
        <Skel />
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
        <button type="button" className="ap-sm" onClick={() => app.call("setStatus", { id, status: c.status === "open" ? "closed" : "open" }).catch(() => {})}>
          {c.status === "open" ? "Close" : "Reopen"}
        </button>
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
          <button type="submit" data-lead="">
            Send
          </button>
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

const root = document.createElement("div");
root.style.display = "contents";
document.body.appendChild(root);
createRoot(root).render(<Inbox />);
