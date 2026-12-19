// PROTOTYPE, throwaway: never merged. How the people who may have an app changed say so: "Ask for a change" on the
// app's page, a mark on an element of the page with its comment, and the App conversation both land in.
import {
  AvatarStack,
  Button,
  Chip,
  CloseButton,
  cx,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FilterToggle,
  Icon,
  Message,
  MessageText,
  Textarea,
  Token,
} from "@agenteschat/ui";
import { type ReactNode, useMemo, useState } from "react";
import { BuildCard, FailedCard } from "./Card";
import { AppFrame, type Box, type Marked, type Placed } from "./Frame";
import {
  ADMIN,
  Agent,
  AppHost,
  appName,
  BUILDER,
  EDITOR,
  HostLine,
  LIVE,
  lookerOf,
  may,
  OWNER,
  openScreen,
  Person,
  Plain,
  TEST,
  useHostTheme,
  useNarrow,
  youAre,
} from "./parts";
import { proto, useProto } from "./store";
import "@/components/live/media/pins.css";

/** The builder's card in the conversation, as the person at the screen is told it. */
function ReadyCard() {
  const p = useProto();
  return <BuildCard state="ready" as={p.as} variant="B" />;
}

// ---------------------------------------------------------------------------------------------------------------
// The App conversation
// ---------------------------------------------------------------------------------------------------------------
type Who = { name: string; agent?: boolean };
/** What a post points at: always a route and a Version, and a marked element when it has a pin. */
type Ref = { route: string; version: number; live: boolean; pin?: number; what?: string; from?: string };
type Post = {
  id: string;
  by: Who;
  time: string;
  text: ReactNode;
  ref?: Ref;
  card?: ReactNode;
  resolved?: { by: string; at: string };
  sel?: string;
  joined?: string;
};

const W: Who = { name: OWNER };
const B: Who = { name: EDITOR };
const A: Who = { name: BUILDER, agent: true };

const face = (who: Who, size: "xs" | "sm" = "sm") =>
  who.agent ? <Agent name={who.name} size={size} /> : <Person name={who.name} size={size} />;

/** The line that says what a post is about: its pin, its element, the route and the Version it was made on. */
function RefLine({ r }: { r: Ref }) {
  return (
    <span className="pt-ref">
      {r.pin !== undefined && <span className="pt-ref__pin tabular">{r.pin}</span>}
      {r.what && <span className="pt-ref__what">{r.what}</span>}
      {r.from && <Chip icon="bell">{r.from}</Chip>}
      <Chip icon="link">
        <code>{r.route}</code>
      </Chip>
      <Chip icon="layers">
        Version {r.version}
        {r.live ? ", live" : ", a test"}
      </Chip>
    </span>
  );
}

const SELS = [
  ".wa-head .ac-btn",
  ".wa-msg:nth-of-type(2)",
  ".wa-head small",
  ".wa-compose .ac-btn--primary",
  ".ac-list__row:nth-of-type(1)",
  ".ac-list__row:nth-of-type(3)",
  ".wa-facts",
  ".wa-msg:nth-of-type(1)",
  ".wa-msg:nth-of-type(3)",
  ".wa-head h2",
  ".ak-page__head",
  ".wa-latest",
];
const WHATS = [
  'The "Close" button',
  "A reply of ours",
  "The phone number",
  'The "Send" button',
  "The first row of the list",
  "The third row of the list",
  "The line of who handles it",
  "The customer's first message",
  "The customer's last message",
  "The customer's name",
  "The page's title",
  "The line from the channel",
];

const COMMENTS: Post[] = [
  {
    id: "m1",
    by: B,
    time: "10:02 AM",
    text: "This should ask before it closes a conversation. I closed two by accident today.",
    ref: { route: "/c/c2", version: LIVE, live: true, pin: 1, what: WHATS[0] },
    sel: SELS[0],
  },
  { id: "m2", by: A, time: "10:05 AM", text: `Agreed. I added a confirmation, it is in Version ${TEST}.` },
  {
    id: "m3",
    by: W,
    time: "10:20 AM",
    text: "Our own replies are hard to tell from the customer's at a glance. Could they carry who wrote them first?",
    ref: { route: "/c/c2", version: LIVE, live: true, pin: 2, what: WHATS[1] },
    sel: SELS[1],
  },
  {
    id: "m4",
    by: W,
    time: "Yesterday",
    text: "Show the number in the international format everywhere.",
    ref: { route: "/c/c2", version: 6, live: false, pin: 3, what: WHATS[2] },
    sel: SELS[2],
    resolved: { by: BUILDER, at: "Yesterday, 4:12 PM" },
  },
];

const PLAIN: Post[] = [
  {
    id: "p1",
    by: W,
    time: "9:41 AM",
    text: "Can a closed conversation go grey in the list? I keep opening old ones.",
    ref: { route: "/", version: LIVE, live: true },
  },
  {
    id: "p2",
    by: A,
    time: "9:44 AM",
    text: "Yes. I'll dim closed rows and keep them under the open ones.",
    card: <ReadyCard />,
  },
  ...COMMENTS.slice(0, 2),
  {
    id: "p5",
    by: W,
    time: "10:31 AM",
    text: "@Atlas can you check the reminders against the clinic's calendar before this goes live?",
    joined: "Atlas joined, mentioned by Walter. It may build apps.",
  },
  {
    id: "p6",
    by: { name: "Atlas", agent: true },
    time: "10:33 AM",
    text: "On it. I'll fire the schedule in a Test run and post what it would have sent.",
  },
];

const ASKED: Post[] = [
  ...PLAIN.slice(0, 2),
  {
    id: "k1",
    by: W,
    time: "11:20 AM",
    text: "The rebuild on App kit 2 failed. Please fix it.",
    ref: { route: "/", version: LIVE, live: true, from: "From the rebuild notice" },
    card: <FailedCard kit variant="B" />,
  },
  {
    id: "k2",
    by: A,
    time: "11:26 AM",
    text: "Four props were renamed in App kit 2 and Watch is now WatchView. The topic file for this kit lists them. Fixed.",
    card: <ReadyCard />,
  },
];

function forty(): Post[] {
  const people = [W, B, A, { name: ADMIN }];
  const words = [
    "Too small to press on a phone.",
    "This wraps badly when the name is long.",
    "Wrong colour in the dark theme.",
    "Can this show the time too?",
    "The spacing here is off against the row above.",
    "Please keep this in view while the list scrolls.",
    "A customer asked what this means.",
    "Typo.",
    "This number looks stale after a reply.",
    "Move this next to the name.",
  ];
  return Array.from({ length: 40 }, (_, i) => {
    const elsewhere = i % 3 === 2;
    const at = i % SELS.length;
    return {
      id: `f${i}`,
      by: people[i % people.length] as Who,
      time: `${9 + Math.floor(i / 6)}:${String((i * 7) % 60).padStart(2, "0")} AM`,
      text: words[i % words.length],
      ref: {
        route: elsewhere ? (["/", "/number", "/c/c1"][i % 3] ?? "/") : "/c/c2",
        version: i % 5 === 0 ? 6 : LIVE,
        live: i % 5 !== 0,
        pin: i + 1,
        what: WHATS[at],
      },
      sel: elsewhere ? undefined : SELS[at],
      resolved: i % 8 === 3 ? { by: BUILDER, at: "Yesterday, 4:12 PM" } : undefined,
    };
  });
}

function PostRow({ post, focused, onFocus }: { post: Post; focused?: boolean; onFocus?: () => void }) {
  const [done, setDone] = useState(Boolean(post.resolved));
  const pinned = post.ref?.pin !== undefined;
  return (
    <>
      <Message
        className={cx("pt-post", focused && "pt-post--on")}
        avatar={face(post.by)}
        author={post.by.name}
        time={post.time}
        agent={post.by.agent}
        onClickCapture={onFocus}
        aside={
          pinned ? (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="check"
              aria-label={done ? "Reopen" : "Resolve"}
              aria-pressed={done}
              onClick={() => setDone((v) => !v)}
            />
          ) : undefined
        }
      >
        {post.ref && <RefLine r={post.ref} />}
        <MessageText>{post.text}</MessageText>
        {post.card}
        {done && pinned && (
          <p className="pt-resolved ac-iconline">
            <Icon name="check" size={14} />
            <span>
              Resolved by {post.resolved?.by ?? OWNER} · {post.resolved?.at ?? "now"}
            </span>
          </p>
        )}
      </Message>
      {post.joined && <p className="pt-joined">{post.joined}</p>}
    </>
  );
}

/** What is about to be sent: the route and the Version the page shows, and the marked element when there is one. */
type Draft = { text: string; route: string; version: number; live: boolean; what?: string };

function Compose({ draft, onSend, onDrop }: { draft?: Draft; onSend?: () => void; onDrop?: () => void }) {
  const [text, setText] = useState(draft?.text ?? "");
  return (
    <div className="pt-compose">
      {draft && (
        <span className="pt-compose__about">
          {draft.what && (
            <Token size="sm" leading={<Icon name="pin" size={14} />} removeLabel="Drop the mark" onRemove={onDrop}>
              {draft.what}
            </Token>
          )}
          <Token
            size="sm"
            leading={<Icon name="link" size={14} />}
            fixed
            tip="The page you are on. The builder opens the same one."
          >
            <code>{draft.route}</code>
          </Token>
          <Token size="sm" leading={<Icon name="layers" size={14} />} fixed tip="The Version this page is drawn by.">
            Version {draft.version}
            {draft.live ? ", live" : ", a test"}
          </Token>
        </span>
      )}
      <span className="pt-compose__row">
        <Textarea
          aria-label={`Ask ${BUILDER} for a change`}
          placeholder={`Ask ${BUILDER} for a change`}
          rows={1}
          autoGrow
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button variant="primary" iconOnly icon="send" aria-label="Send" onClick={onSend} />
      </span>
    </div>
  );
}

/** The App conversation: who is in it, its posts, and its field. A column beside the app, or a page of its own. */
function Talk({
  posts,
  draft,
  focus,
  onFocus,
  onClose,
  onSend,
  onDrop,
  page,
  filters,
}: {
  posts: Post[];
  draft?: Draft;
  focus?: string | null;
  onFocus?: (id: string) => void;
  onClose?: () => void;
  onSend?: () => void;
  onDrop?: () => void;
  page?: boolean;
  filters?: ReactNode;
}) {
  const narrow = useNarrow();
  return (
    <aside className={cx("pt-talk", page && "pt-talk--page")} aria-label="App conversation">
      <header className="pt-talk__head">
        {(page || narrow) && (
          <Button variant="ghost" size="sm" icon="chevronLeft" onClick={onClose}>
            {appName(false)}
          </Button>
        )}
        <span className="pt-talk__title">
          <b>App conversation</b>
          <span className="small muted">
            {OWNER}, {EDITOR} and {BUILDER}, its builder
          </span>
        </span>
        <AvatarStack>
          <Person name={OWNER} size="xs" />
          <Person name={EDITOR} size="xs" />
          <Agent name={BUILDER} size="xs" />
        </AvatarStack>
        {!page && !narrow && <CloseButton label="Close the conversation" onClick={onClose} />}
      </header>
      {filters}
      <div className="pt-talk__posts">
        <p className="pt-talk__who small muted">
          Read by the app's owner and the people with the edit level. The agent that last built the app answers here.
          Another agent joins when someone mentions it.
        </p>
        {posts.map((post) => (
          <PostRow
            key={post.id}
            post={post}
            focused={focus === post.id}
            onFocus={onFocus ? () => onFocus(post.id) : undefined}
          />
        ))}
      </div>
      <Compose key={draft ? `${draft.what}-${draft.text}` : "none"} draft={draft} onSend={onSend} onDrop={onDrop} />
    </aside>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Pins over the frame
// ---------------------------------------------------------------------------------------------------------------
type Pin = { id: string; n: number; by: Who; faded?: boolean; more?: number; words: string };

/** The comments' pins over the page, each on its element, as the product draws them on an agent's page. */
function Pins({
  pins,
  placed,
  focus,
  onOpen,
  draft,
  hover,
}: {
  pins: Pin[];
  placed: Map<string, Placed>;
  focus?: string | null;
  onOpen: (id: string) => void;
  draft?: Box | null;
  hover?: Box | null;
}) {
  const area = focus ? placed.get(focus) : undefined;
  const boxStyle = (b: Box) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
  return (
    <div className="mf-pins pt-pins">
      {area && !area.gone && <span className="mf-area" style={boxStyle(area)} aria-hidden="true" />}
      {hover && <span className="mf-area mf-area--draft" style={boxStyle(hover)} aria-hidden="true" />}
      {draft && (
        <>
          <span className="mf-area mf-area--draft" style={boxStyle(draft)} aria-hidden="true" />
          <span className="mf-pin mf-pin--on mf-pin--draft" style={{ left: draft.x, top: draft.y }}>
            <Person name={OWNER} size="xs" />
            <span className="mf-pin__n tabular">{pins.length + 1}</span>
          </span>
        </>
      )}
      {pins.map((pin) => {
        const at = placed.get(pin.id);
        if (!at || at.gone) return null;
        return (
          <button
            key={pin.id}
            type="button"
            className={cx("mf-pin", pin.id === focus && "mf-pin--on", pin.faded && "mf-pin--faded")}
            style={{ left: at.x, top: Math.max(at.y, 22) }}
            aria-label={`Comment ${pin.n}, by ${pin.by.name}`}
            title={`${pin.by.name}: ${pin.words}`}
            onClick={() => onOpen(pin.id)}
          >
            {face(pin.by, "xs")}
            <span className="mf-pin__n tabular">
              {pin.n}
              {pin.more ? ` +${pin.more}` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The screens
// ---------------------------------------------------------------------------------------------------------------
const ReadyLine = () => {
  const p = useProto();
  const can = may(p.as);
  return (
    <HostLine
      icon={<Icon name="layers" size={16} />}
      title={`Version ${TEST} is ready.`}
      actions={
        <>
          <Button size="sm" onClick={() => openScreen("test", { state: "ok" })}>
            Open as a test
          </Button>
          {can.goLive && (
            <Button size="sm" variant="primary">
              Review and make live
            </Button>
          )}
        </>
      }
    >
      {can.goLive ? "It goes live when you say so." : `${OWNER}, its owner, makes it live.`}
    </HostLine>
  );
};

function AskDialog({
  open,
  sent,
  onClose,
  onSend,
}: {
  open: boolean;
  sent?: boolean;
  onClose: () => void;
  onSend: () => void;
}) {
  const [text, setText] = useState("Can a closed conversation go grey in the list? I keep opening old ones.");
  return (
    <Dialog
      open={open && !sent}
      onOpenChange={(o) => !o && onClose()}
      title="Ask for a change"
      description={`${BUILDER}, who built ${appName(false)}, answers in the App conversation.`}
      size="sm"
    >
      <DialogBody>
        <Field label="What should change">
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <span className="pt-compose__about pt-compose__about--dialog">
          <Token
            size="sm"
            leading={<Icon name="link" size={14} />}
            fixed
            tip="The page you are on. The builder opens the same one."
          >
            <code>/c/c2</code>
          </Token>
          <Token size="sm" leading={<Icon name="layers" size={14} />} fixed tip="The Version this page is drawn by.">
            Version {LIVE}, live
          </Token>
        </span>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={onSend}>
          Send to {BUILDER}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function AskScreen() {
  const hostTheme = useHostTheme();
  const p = useProto();
  const narrow = useNarrow();
  const me = youAre(p.as);
  const open = p.state === "open";
  const sent = p.state === "sent";
  const beside = p.variant === "A";
  const mine: Post = {
    id: "new",
    by: { name: me },
    time: "11:02 AM",
    text: "Can a closed conversation go grey in the list? I keep opening old ones.",
    ref: { route: "/c/c2", version: LIVE, live: true },
  };
  const posts = sent ? [...COMMENTS.slice(0, 2), mine] : COMMENTS.slice(0, 2);
  const talk = beside && (open || sent);
  const frame = (
    <AppFrame
      page="inbox"
      route="/c/c2"
      title={`${appName()}, as ${me}`}
      appName={appName(false)}
      viewer={lookerOf(p.as === "edit" ? "edit" : "owner")}
      theme={hostTheme}
      lang="en"
      lent
      worst={p.data === "worst"}
    />
  );
  return (
    <AppHost
      version={LIVE}
      standing="live"
      onAsk={() => proto.set({ state: open ? "closed" : "open" })}
      askOn={open}
      onTalk={() => openScreen("talk")}
      talkCount={sent ? 3 : 2}
      talkOpen={Boolean(talk)}
      sideOpen={Boolean(talk)}
      side={
        <Talk
          posts={posts}
          draft={open ? { text: mine.text as string, route: "/c/c2", version: LIVE, live: true } : undefined}
          focus={sent ? "new" : null}
          onClose={() => proto.set({ state: "closed" })}
          onSend={() => proto.set({ state: "sent" })}
        />
      }
      lines={
        <>
          {p.state === "closed" && <ReadyLine />}
          {!beside && sent && (
            <HostLine
              icon={<Icon name="check" size={16} />}
              title="Posted in the App conversation."
              actions={
                <Button size="sm" onClick={() => openScreen("talk")}>
                  Open it
                </Button>
              }
            >
              {BUILDER} answers there.
            </HostLine>
          )}
        </>
      }
    >
      {narrow && talk ? null : (
        <div className="pt-device" data-w="fill">
          {frame}
        </div>
      )}
      <AskDialog
        open={!beside && open}
        sent={sent}
        onClose={() => proto.set({ state: "closed" })}
        onSend={() => proto.set({ state: "sent" })}
      />
    </AppHost>
  );
}

export function MarksScreen() {
  const hostTheme = useHostTheme();
  const p = useProto();
  const narrow = useNarrow();
  const [placed, setPlaced] = useState(new Map<string, Placed>());
  const [hover, setHover] = useState<Box | null>(null);
  const [picked, setPicked] = useState<Marked | null>(null);
  const [focus, setFocus] = useState<string | null>(p.state === "list" ? "m1" : null);
  const many = p.state === "forty";
  const showResolved = p.state === "resolved" || many;
  const drafting = p.state === "draft";
  const posts = useMemo(() => (many ? forty() : COMMENTS), [many]);
  const pinned = posts.filter((x) => x.sel && x.ref?.pin !== undefined && (showResolved || !x.resolved));
  // Several comments on one element share one pin: the oldest one's face and number, and how many more.
  const groups = new Map<string, Post[]>();
  for (const x of pinned) groups.set(x.sel as string, [...(groups.get(x.sel as string) ?? []), x]);
  const pins: Pin[] = [...groups.values()].map((g) => {
    const first = g[0] as Post;
    return {
      id: first.id,
      n: first.ref?.pin ?? 0,
      by: first.by,
      faded: Boolean(first.resolved) || first.ref?.version !== LIVE,
      more: g.length > 1 ? g.length - 1 : undefined,
      words: String(first.text),
    };
  });
  const track = [...groups.entries()].map(([sel, g]) => ({ id: (g[0] as Post).id, sel }));
  if (drafting) track.push({ id: "draft", sel: SELS[3] as string });
  const draftBox = picked ?? (drafting ? placed.get("draft") : undefined) ?? null;
  const closed = p.state === "closed" || (narrow && drafting);
  const elsewhere = posts.filter((x) => x.ref?.pin !== undefined && !x.sel).length;
  const resolvedCount = posts.filter((x) => x.resolved).length;
  const talkPosts = showResolved ? posts : posts.filter((x) => !x.resolved);
  return (
    <AppHost
      stack
      version={LIVE}
      standing="live"
      onAsk={() => openScreen("ask", { state: "open" })}
      onTalk={() => proto.set({ state: closed ? "list" : "closed" })}
      talkCount={posts.length}
      talkOpen={!closed}
      sideOpen={!closed}
      side={
        <Talk
          posts={talkPosts}
          focus={focus}
          onFocus={setFocus}
          onClose={() => proto.set({ state: "closed" })}
          draft={
            drafting
              ? {
                  text: "",
                  route: "/c/c2",
                  version: LIVE,
                  live: true,
                  what: picked?.text ? `"${picked.text.slice(0, 40)}"` : WHATS[3],
                }
              : undefined
          }
          onDrop={() => proto.set({ state: "list" })}
          filters={
            many ? (
              <div className="pt-talk__filters">
                <FilterToggle pressed={false} onPressedChange={() => {}} count={posts.length - elsewhere}>
                  This page
                </FilterToggle>
                <FilterToggle pressed={false} onPressedChange={() => {}} count={elsewhere}>
                  Other pages
                </FilterToggle>
              </div>
            ) : undefined
          }
        />
      }
    >
      {
        <div className="pt-marked">
          <div className="pt-device" data-w="fill">
            <AppFrame
              page="inbox"
              route="/c/c2"
              title={appName()}
              appName={appName(false)}
              viewer={lookerOf("owner")}
              theme={hostTheme}
              lang="en"
              lent
              track={track}
              picking={drafting}
              onPlaces={(list) => setPlaced(new Map(list.map((x) => [x.id, x])))}
              onHover={setHover}
              onMarked={setPicked}
            />
            <Pins
              pins={pins}
              placed={placed}
              focus={drafting ? null : focus}
              onOpen={(id) => {
                setFocus(id);
                if (closed) proto.set({ state: "list" });
              }}
              draft={draftBox}
              hover={drafting && !picked ? hover : null}
            />
          </div>
          <div className="pt-markbar" role="toolbar" aria-label="Comments on this page">
            <Button
              size="sm"
              icon="comment"
              variant={drafting ? "primary" : "default"}
              aria-pressed={drafting}
              onClick={() => {
                setPicked(null);
                proto.set({ state: drafting ? "list" : "draft" });
              }}
            >
              {drafting ? "Press an element of the page" : "Comment on an element"}
            </Button>
            {resolvedCount > 0 && (
              <FilterToggle
                pressed={showResolved}
                onPressedChange={(v) => proto.set({ state: v ? "resolved" : "list" })}
                count={resolvedCount}
              >
                Resolved
              </FilterToggle>
            )}
            {drafting && (
              <Button size="sm" variant="ghost" onClick={() => proto.set({ state: "list" })}>
                Done
              </Button>
            )}
          </div>
        </div>
      }
    </AppHost>
  );
}

export function TalkScreen() {
  const hostTheme = useHostTheme();
  const p = useProto();
  const narrow = useNarrow();
  const can = may(p.as);
  const kit = p.state === "kit";
  const asked = p.state === "asked";
  const posts = asked ? ASKED : PLAIN;
  const lines =
    kit && can.owner ? (
      <HostLine
        tone="danger"
        icon={<Icon name="alert" size={16} />}
        title={`${appName(false)} could not be rebuilt on App kit 2.`}
        actions={
          <Button size="sm" variant="primary" onClick={() => proto.set({ state: "asked" })}>
            Ask the builder to fix it
          </Button>
        }
      >
        It keeps running on App kit 1 as Version {LIVE}. Nothing is broken for the people who use it.
      </HostLine>
    ) : kit ? (
      <HostLine
        tone="warn"
        icon={<Icon name="alert" size={16} />}
        title={`${appName(false)} could not be rebuilt on App kit 2.`}
      >
        It keeps running on App kit 1. {OWNER}, its owner, was told and can ask the builder to fix it.
      </HostLine>
    ) : asked ? (
      <HostLine icon={<Icon name="check" size={16} />} title={`You asked ${BUILDER} to fix the rebuild at 11:20 AM.`}>
        {appName(false)} keeps running on App kit 1 until a fixed Version is live.
      </HostLine>
    ) : undefined;
  if (p.variant === "B")
    return (
      <Plain className="pt-talkpage">
        {lines}
        <Talk page posts={posts} onClose={() => openScreen("ask", { state: "closed" })} />
      </Plain>
    );
  return (
    <AppHost
      version={LIVE}
      standing="live"
      onAsk={() => openScreen("ask", { state: "open" })}
      onTalk={() => openScreen("ask", { state: "closed" })}
      talkCount={posts.length}
      talkOpen
      sideOpen
      side={<Talk posts={posts} onClose={() => openScreen("ask", { state: "closed" })} />}
      lines={lines}
    >
      {narrow ? null : (
        <div className="pt-device" data-w="fill">
          <AppFrame
            page="inbox"
            route="/"
            title={appName()}
            appName={appName(false)}
            viewer={lookerOf("owner")}
            theme={hostTheme}
            lang="en"
            lent
          />
        </div>
      )}
    </AppHost>
  );
}
