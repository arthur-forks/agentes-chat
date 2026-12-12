// PROTOTYPE, throwaway: never merged. What a person sees when they grant a workspace app something of their own, and
// when they take it back, in three variants switchable with `?variant=A|B|C` on its own story
// (apps/web/stories/prototype/AppGrants.stories.tsx).
//
//   A  asked with one card before the app's page      what was lent: Settings, your account, one app at a time
//   B  asked by a sheet when the page needs a thing   what was lent: a "You" button on the app, a panel beside its page
//   C  asked by an item in the inbox                  what was lent: one page by kind, one timeline across apps
//
// Words are written here in English and nothing is saved: the question is how it reads, not how it is built.
import {
  AccessDialog,
  type AccessSubject,
  AppMark,
  ApprovalCard,
  Avatar,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Chip,
  CloseButton,
  ComputerPortrait,
  CountBadge,
  DayDivider,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  FactLine,
  GroupHeading,
  Icon,
  type IconName,
  InfoHint,
  List,
  MenuItem,
  Message,
  MessageText,
  MoreMenu,
  Notice,
  PageHeader,
  SearchField,
  Segmented,
  Select,
  Switch,
  TabPanel,
  Tabs,
  Toolbar,
} from "@agenteschat/ui";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
// The real inbox's own two columns (`.ib`): the ask is drawn in them as an item would be.
import "../../pages/notifications.css";
import { ConnectorIcon } from "../ConnectorIcon";
import {
  type Account,
  ANA,
  type AppFace,
  COPIES,
  channelApps,
  computerApps,
  DATA_SETS,
  type DataSet,
  ENDS,
  FILE,
  type Held,
  holds,
  KEEPS,
  LEVEL_SAID,
  LEVEL_WORDS,
  LEVEL_WORDS_ACCOUNT,
  LEVELS,
  MUTE_WORDS,
  NEVER,
  NOTIFY,
  PERSON_STATES,
  type PersonState,
  PIECE_GROUPS,
  type Piece,
  type PieceKind,
  READ_KINDS,
  READS,
  type ReadEntry,
  type ReadKind,
  readsOf,
  SINCE_SAID,
  SINCES,
  timelineOf,
  WHATSAPP,
  waitsOn,
  whatsappOf,
} from "./data";
import "./proto-grants.css";
import { levelOf, proto, SCREENS, type Screen, STEPS, type Step, tickedOf, useProto, VARIANTS } from "./store";

const things = (n: number) => (n === 1 ? "one thing" : `${n} things`);
const count = (n: number) => n.toLocaleString("en-US");
const PIECE_ICON: Record<PieceKind, IconName> = { view: "eye", account: "key", notify: "bell" };

const BRANDS: Record<string, string> = {
  googlecalendar: "#4285F4",
  googledrive: "#4285F4",
  googledocs: "#4285F4",
  googlesheets: "#34A853",
  gmail: "#EA4335",
  notion: "#000000",
};
/** Whose account it is, by its maker's own mark. */
const Brand = ({ mark, name, small }: { mark: string; name: string; small?: boolean }) => (
  <span className="pg-brand" data-small={small || undefined}>
    <ConnectorIcon def={{ iconUrl: `/connectors/${mark}.svg`, brandColor: BRANDS[mark] ?? null }} label={name} />
  </span>
);

const Hosts = ({ hosts, fresh }: { hosts: string[]; fresh?: boolean }) => (
  <span className="pg-hosts">
    {hosts.map((h) => (
      <code key={h} className="ac-inlinecode pg-host" data-new={fresh || undefined}>
        {h}
      </code>
    ))}
  </span>
);

// ---------------------------------------------------------------------------------------------------------------
// A piece of the ask: its words, what to know, its choices. The same row in every variant.
// ---------------------------------------------------------------------------------------------------------------

function LevelChoice({ piece, block }: { piece: Piece; block?: boolean }) {
  const p = useProto();
  if (piece.kind === "notify")
    return (
      <Segmented
        size="sm"
        block={block}
        label="Notifications"
        value={p.notify}
        onValueChange={proto.notify}
        options={NOTIFY}
      />
    );
  return (
    <Segmented
      size="sm"
      block={block}
      label={`When ${piece.title.toLowerCase()}`}
      value={levelOf(p, piece.id)}
      onValueChange={(v) => proto.level(piece.id, v)}
      options={LEVELS}
    />
  );
}

/** A view's second choice: how far back it reads the channels. */
function SinceChoice({ block }: { block?: boolean }) {
  const p = useProto();
  return (
    <Segmented size="sm" block={block} label="Channels" value={p.since} onValueChange={proto.since} options={SINCES} />
  );
}

function PieceMore({ piece, mid }: { piece: Piece; mid?: ReactNode }) {
  const p = useProto();
  return (
    <>
      {piece.words.map((w) => (
        <p key={w} className="pg-words">
          {w}
        </p>
      ))}
      {piece.hosts && (
        <p className="pg-words">
          It goes only to <Hosts hosts={piece.hosts} />
        </p>
      )}
      {mid}
      {piece.kind !== "notify" && (
        <p className="pg-words">{(piece.kind === "view" ? LEVEL_WORDS : LEVEL_WORDS_ACCOUNT)[levelOf(p, piece.id)]}</p>
      )}
      {piece.warn?.map((w) => (
        <p key={w} className="pg-warn ac-iconline">
          <Icon name="alert" size={14} tone="warn" />
          <span>{w}</span>
        </p>
      ))}
    </>
  );
}

function PieceRow({ piece, lone }: { piece: Piece; lone: boolean }) {
  const p = useProto();
  const on = tickedOf(p, piece);
  const id = `pg-tick-${piece.id}`;
  const fixed = piece.kind === "notify" || lone;
  return (
    <li className="pg-piece" data-off={!on || undefined}>
      <span className="pg-piece__box">
        {fixed ? (
          <Icon name={PIECE_ICON[piece.kind]} size={16} tone="muted" />
        ) : (
          <Checkbox id={id} checked={on} onCheckedChange={(v) => proto.tick(piece.id, v)} />
        )}
      </span>
      <div className="pg-piece__text">
        <div className="pg-piece__line ac-actline">
          <label htmlFor={fixed ? undefined : id} className="pg-piece__title">
            {piece.mark && <Brand mark={piece.mark} name={piece.title} small />}
            <span>{piece.title}</span>
          </label>
          <LevelChoice piece={piece} />
        </div>
        <PieceMore
          piece={piece}
          mid={
            piece.kind === "view" && (
              <div className="pg-piece__line pg-piece__sub ac-actline">
                <span className="pg-label">How far back it reads your channels</span>
                <SinceChoice />
              </div>
            )
          }
        />
      </div>
    </li>
  );
}

const groupsOf = (pieces: Piece[]) => {
  const out: { group: string; pieces: Piece[] }[] = [];
  for (const piece of pieces) {
    const group = PIECE_GROUPS[piece.kind];
    const held = out.find((o) => o.group === group);
    if (held) held.pieces.push(piece);
    else out.push({ group, pieces: [piece] });
  }
  return out;
};

const titleOf = (name: string, n: number) => `${name} asks for ${things(n)} of yours`;

/** What was allowed, in a line. */
function allowedLine(p: ReturnType<typeof useProto>) {
  return p.ticked
    .map((x) =>
      x.kind === "view"
        ? `Reads the workspace as you, ${LEVEL_SAID[levelOf(p, x.id)].toLowerCase()}, ${SINCE_SAID[p.since].toLowerCase()}`
        : `${x.title.replace("Use your ", "")}, ${LEVEL_SAID[levelOf(p, x.id)].toLowerCase()}`,
    )
    .join(" · ");
}

/** Decided: one line, with a way back to the request. */
function Decided({ how }: { how: "done" | "later" }) {
  const p = useProto();
  const n = p.pieces.length;
  const mark = <AppMark color={p.ask.app.color} name={p.ask.app.name} size={20} />;
  const again = (
    <MoreMenu label={`Actions for ${p.ask.app.name}`}>
      <MenuItem icon="replay" onSelect={() => proto.step("start")}>
        Show the request again
      </MenuItem>
    </MoreMenu>
  );
  return how === "done" ? (
    <ApprovalCard
      compact
      status="approved"
      avatar={mark}
      who={
        <>
          <b>{p.ask.app.name}</b> can now use {things(p.ticked.length)} of yours
        </>
      }
      statusLabel="Allowed by you · now"
      title={allowedLine(p)}
      actions={again}
    />
  ) : (
    <ApprovalCard
      compact
      status="refused"
      avatar={mark}
      who={
        <>
          <b>{p.ask.app.name}</b> asked for {things(n)} of yours
        </>
      }
      statusLabel="Not now · now"
      actions={
        <Button size="sm" onClick={() => proto.step("start")}>
          Review
        </Button>
      }
    />
  );
}

/**
 * The request: one card, a row a piece with its checkbox and its choice beside it, grouped under headings past six,
 * one button for what is ticked. The same card an administrator gets for an app's reach.
 */
/** Where each variant keeps what a person lent. */
const FIND_LATER = {
  A: "Find it later in Settings, under Apps and you.",
  B: "Find it later under You, on this app's page.",
  C: "Find it later under What you lent.",
} as const;

function Request({ wide, settles }: { wide?: boolean; settles?: boolean }) {
  const p = useProto();
  const { ask, pieces, ticked } = p;
  const n = pieces.length;
  const lone = n === 1;
  const long = ask.pieces.length > 6;
  if (settles && (p.step === "done" || p.step === "later")) return <Decided how={p.step} />;
  const buttons = (
    <>
      <Button size="sm" variant="primary" disabled={ticked.length === 0} onClick={() => proto.step("done")}>
        {lone ? "Allow" : `Allow ${ticked.length}`}
      </Button>
      <Button size="sm" onClick={() => proto.step("later")}>
        Not now
      </Button>
    </>
  );
  return (
    <ApprovalCard
      className="pg-req"
      wide={wide}
      status="waiting"
      avatar={<AppMark color={ask.app.color} name={ask.app.name} size={20} />}
      who={
        <>
          Version {count(ask.version)} by <b>{ask.by}</b> · owner {ask.owner}
        </>
      }
      statusLabel="Waiting for you"
      title={titleOf(ask.app.name, n)}
      action={
        <div className="pg-req__body">
          {long ? (
            groupsOf(ask.pieces).map((g) => (
              <div key={g.group} className="pg-group">
                <GroupHeading level={4} title={g.group} count={g.pieces.length > 1 ? g.pieces.length : undefined} />
                <ul className="pg-pieces">
                  {g.pieces.map((piece) => (
                    <PieceRow key={piece.id} piece={piece} lone={lone} />
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <ul className="pg-pieces">
              {ask.pieces.map((piece) => (
                <PieceRow key={piece.id} piece={piece} lone={lone} />
              ))}
            </ul>
          )}
          <p className="pg-words">
            {ENDS} {FIND_LATER[p.variant]}
          </p>
          {/* A long list keeps its buttons in sight: they ride the foot of the card while it scrolls. */}
          {long && (
            <div className="pg-stick ac-acts">
              {buttons}
              <span className="pg-stick__note">
                {ticked.length} of {n} ticked
              </span>
            </div>
          )}
        </div>
      }
      actions={long ? undefined : buttons}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The app's own page: the app draws it, so here it is a grey stand-in. Its header is the product's.
// ---------------------------------------------------------------------------------------------------------------

type ZoneState = "shown" | "waiting" | "missing";

function Zone({ title, state, onAllow }: { title: string; state: ZoneState; onAllow?: () => void }) {
  return (
    <div className="pg-zone" data-state={state}>
      <span className="pg-zone__title">{title}</span>
      {state === "shown" && (
        <>
          <i />
          <i />
          <i />
        </>
      )}
      {state === "waiting" && <span className="pg-zone__note">Waiting for your answer</span>}
      {state === "missing" && (
        <span className="pg-zone__note">
          Not shown.{" "}
          {onAllow && (
            <Button variant="link" onClick={onAllow}>
              Allow
            </Button>
          )}
        </span>
      )}
    </div>
  );
}

function AppHead({ app, you, onYou }: { app: AppFace; you?: boolean; onYou?: () => void }) {
  const p = useProto();
  return (
    <header className="pg-own__head">
      <AppMark color={app.color} name={app.name} size={28} />
      <b>{app.name}</b>
      <span className="pg-own__acts ac-acts">
        {/* Drawn by the product, never by the app: what this person lent it, and for who manages apps, the app. */}
        {p.variant === "B" && (
          <Button size="sm" variant={you ? "default" : "ghost"} icon="person" aria-pressed={you} onClick={onYou}>
            You
          </Button>
        )}
        {p.manager && (
          <Button size="sm" variant="ghost" icon="settings">
            Manage
          </Button>
        )}
      </span>
    </header>
  );
}

function OwnPage({
  app,
  you,
  onYou,
  channels = "shown",
  day = "shown",
  onAllow,
  strip,
  children,
}: {
  app: AppFace;
  you?: boolean;
  onYou?: () => void;
  channels?: ZoneState;
  day?: ZoneState;
  onAllow?: (piece: number) => void;
  strip?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="pg-own">
      <AppHead app={app} you={you} onYou={onYou} />
      {strip}
      <div className="pg-own__page">
        <span className="pg-own__name">{app.name}'s own page</span>
        <Zone title="Conversations from your channels" state={channels} onAllow={onAllow && (() => onAllow(0))} />
        <Zone title="Your day" state={day} onAllow={onAllow && (() => onAllow(1))} />
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Being asked
// ---------------------------------------------------------------------------------------------------------------

/** A: a panel the product draws where the app's page would be, the first time the person opens the app. */
function AskA() {
  const p = useProto();
  const { ask } = p;
  const n = p.pieces.length;
  if (p.step === "later" || p.step === "done") {
    const off = p.step === "later";
    return (
      <section className="pg-page" aria-label={ask.app.name}>
        <OwnPage
          app={ask.app}
          channels={off ? "missing" : "shown"}
          day={off && n > 1 ? "missing" : "shown"}
          strip={
            off && (
              <Notice
                className="pg-strip"
                icon="info"
                title={`${ask.app.name} is missing ${things(n)} of yours.`}
                action={
                  <Button size="sm" onClick={() => proto.step("start")}>
                    Review
                  </Button>
                }
              >
                Parts of this page stay empty until you allow them.
              </Notice>
            )
          }
        />
      </section>
    );
  }
  return (
    <section className="pg-page" aria-label={ask.app.name}>
      <AppHead app={ask.app} />
      <div className="pg-gate">
        <div className="pg-gate__col">
          <p className="pg-gate__lead">
            Before {ask.app.name} opens, it asks for something of your own. An administrator already approved what the
            app itself may reach.
          </p>
          <Request wide />
        </div>
      </div>
    </section>
  );
}

/** B: the page opens at once, and a sheet asks for one thing when the page needs it. */
function AskB() {
  const p = useProto();
  const { ask, pieces } = p;
  // What each piece was answered, from the step the address says and then from what is pressed here.
  const from = (step: Step): Record<string, "yes" | "no"> => {
    const all = (v: "yes" | "no") => Object.fromEntries(pieces.map((x) => [x.id, v]));
    if (step === "done") return all("yes");
    if (step === "later") return all("no");
    if (step === "second" && pieces[0]) return { [pieces[0].id]: "yes" };
    return {};
  };
  const [answers, setAnswers] = useState(() => from(p.step));
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bar's step and data restart the walk
  useEffect(() => setAnswers(from(p.step)), [p.step, p.data]);
  const current = pieces.find((x) => !answers[x.id]);
  const zone = (i: number): ZoneState => {
    const piece = pieces[i];
    if (!piece) return "shown";
    return answers[piece.id] === "yes" ? "shown" : answers[piece.id] === "no" ? "missing" : "waiting";
  };
  const answer = (v: "yes" | "no") => current && setAnswers({ ...answers, [current.id]: v });
  const reopen = (i: number) => {
    const piece = pieces[i];
    if (!piece) return;
    const next = { ...answers };
    delete next[piece.id];
    setAnswers(next);
  };
  const at = current ? pieces.indexOf(current) + 1 : 0;
  return (
    <section className="pg-page" aria-label={ask.app.name}>
      <OwnPage app={ask.app} channels={zone(0)} day={zone(1)} onAllow={reopen} onYou={() => proto.screen("app")}>
        {current && (
          <>
            <div className="pg-scrim" />
            <section className="pg-sheet" aria-label={current.need}>
              <header className="pg-sheet__head">
                <AppMark color={ask.app.color} name={ask.app.name} size={20} />
                <span className="pg-sheet__who">
                  {ask.app.name} asks{pieces.length > 1 && ` · ${at} of ${pieces.length}`}
                </span>
                <CloseButton label="Not now" onClick={() => answer("no")} />
              </header>
              <div className="pg-sheet__body">
                <h2 className="pg-sheet__title">
                  {current.mark && <Brand mark={current.mark} name={current.title} small />}
                  <span>{current.need || `${ask.app.name} needs to ${current.title.toLowerCase()}`}</span>
                </h2>
                <div className="pg-sheet__choices">
                  <div className="pg-choice">
                    <span className="pg-label">
                      {current.kind === "view" ? "When it reads as you" : "When it is used"}
                    </span>
                    <LevelChoice piece={current} block />
                  </div>
                  {current.kind === "view" && (
                    <div className="pg-choice">
                      <span className="pg-label">How far back it reads your channels</span>
                      <SinceChoice block />
                    </div>
                  )}
                </div>
                <PieceMore piece={current} />
              </div>
              <footer className="pg-sheet__foot ac-acts">
                <Button onClick={() => answer("no")}>Not now</Button>
                <Button variant="primary" onClick={() => answer("yes")}>
                  Allow
                </Button>
              </footer>
            </section>
          </>
        )}
      </OwnPage>
    </section>
  );
}

const INBOX_ROWS = [
  {
    id: "r2",
    who: "Atlas",
    what: "finished Monthly report",
    sub: "The file is in Drive",
    when: "8:40 AM",
    agent: true,
  },
  {
    id: "r3",
    who: "Tiago Nunes",
    what: "mentioned you in #front-desk",
    sub: "Can you check the printer order?",
    when: "Yesterday",
    agent: false,
  },
  {
    id: "r4",
    who: "Ada",
    what: "asks before sending an email",
    sub: "To supplier@example.com",
    when: "Yesterday",
    agent: true,
  },
];

/** C: the ask is an item in the person's inbox, like an approval. */
function AskC() {
  const p = useProto();
  const { ask } = p;
  const n = p.pieces.length;
  const waits = p.step !== "done" && p.step !== "later";
  if (p.step === "page")
    return (
      <section className="pg-page" aria-label={ask.app.name}>
        <AppHead app={ask.app} />
        <div className="pg-gate">
          <div className="pg-wait">
            <AppMark color={ask.app.color} name={ask.app.name} size={36} />
            <h2 className="pg-wait__title">Waiting for you</h2>
            <p className="pg-wait__text">
              {ask.app.name} asks for {things(n)} of yours before it opens. The request is in your inbox.
            </p>
            <Button variant="primary" onClick={() => proto.step("start")}>
              Open it in the inbox
            </Button>
          </div>
        </div>
      </section>
    );
  return (
    <section className="pg-page" aria-label="Inbox">
      <div className="nt ib ib--open">
        <aside className="ib-list" aria-label="Inbox">
          <PageHeader className="ib-head" title="Inbox" count={waits ? "2 unread" : "1 unread"} />
          <div className="ib-group">
            <GroupHeading title="Today" level={3} />
            <button type="button" className={`ib-row is-on${waits ? " is-unread" : ""}`}>
              <span className="ib-row__face">
                <AppMark color={ask.app.color} name={ask.app.name} size={24} />
              </span>
              <span className="ib-row__text">
                <span className="ib-row__line nt-what">
                  <b>{ask.app.name}</b> asks for {things(n)} of yours
                </span>
                <span className="ib-row__sub">
                  {n === 1 ? "To read the workspace as you" : "Your view of the workspace, your Google Calendar"}
                </span>
              </span>
              <span className="ib-row__end">9:12 AM</span>
            </button>
            {INBOX_ROWS.map((r, i) => (
              <button key={r.id} type="button" className={`ib-row${i === 0 ? " is-unread" : ""}`}>
                <span className="ib-row__face">
                  <Avatar kind={r.agent ? "agent" : "person"} name={r.who} size="sm" />
                </span>
                <span className="ib-row__text">
                  <span className="ib-row__line nt-what">
                    <b>{r.who}</b> {r.what}
                  </span>
                  <span className="ib-row__sub">{r.sub}</span>
                </span>
                <span className="ib-row__end">{r.when}</span>
              </button>
            ))}
          </div>
        </aside>
        <section className="ib-read" aria-label={titleOf(ask.app.name, n)}>
          <div className="ib-read__in">
            <header className="ib-read__top">
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="chevronLeft"
                className="ib-read__back"
                aria-label="Back"
              />
              <span className="ib-read__face">
                <AppMark color={ask.app.color} name={ask.app.name} size={36} />
              </span>
              <MoreMenu label="Actions for this item">
                <MenuItem icon="external" onSelect={() => proto.step("page")}>
                  Open the app
                </MenuItem>
                <MenuItem icon="archive">Archive</MenuItem>
              </MoreMenu>
            </header>
            <div className="ib-item">
              <p className="ib-read__who">An app in this workspace · you opened it today at 9:12 AM</p>
              <h2 className="ib-read__title">{ask.app.name} asks for something of your own</h2>
              <p className="ib-read__say">
                Only you can answer. An administrator already approved what the app itself may reach.
              </p>
              <div className="pg-inbox__req">
                <Request wide settles />
              </div>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// What an app holds of the person: the same rows in every variant. What holds them differs.
// ---------------------------------------------------------------------------------------------------------------

/** A bordered list on a page, bare rows inside a panel. */
function Rows({ flat, label, children }: { flat?: boolean; label: string; children: ReactNode }) {
  return (
    <div className="pg-ctr">
      {flat ? <div className="pg-flat">{children}</div> : <List aria-label={label}>{children}</List>}
    </div>
  );
}

function Row({
  face,
  head,
  end,
  children,
  off,
  keep,
}: {
  face: ReactNode;
  head: ReactNode;
  end?: ReactNode;
  children?: ReactNode;
  off?: boolean;
  /** The end is one small thing that keeps its place on the name's line (a switch, a time, a menu) however narrow. */
  keep?: boolean;
}) {
  return (
    <div className="ac-list__row ac-mediarow ac-mediarow--row pg-row" data-off={off || undefined}>
      <span className="ac-mediarow__face">{face}</span>
      <span className="ac-mediarow__head pg-row__head">{head}</span>
      {end && <span className={keep ? "ac-mediarow__end" : "ac-mediarow__end ac-mediarow__end--wrap"}>{end}</span>}
      {children && <span className="ac-mediarow__body small muted pg-row__body">{children}</span>}
    </div>
  );
}

const Flag = ({ icon = "alert", children }: { icon?: IconName; children: ReactNode }) => (
  <span className="pg-flag ac-iconline">
    <Icon name={icon} size={14} tone="warn" />
    <span>{children}</span>
  </span>
);

const viewFacts = (h: Held) =>
  h.view
    ? `${LEVEL_SAID[h.view.level]} · ${SINCE_SAID[h.view.since]} · ${count(h.view.channels)} channels · since ${h.view.when}`
    : "";

/** A lent view: its level, its history, since when, and the way to take it back. */
function ViewRow({ h, lead, name }: { h: Held; lead?: ReactNode; name?: ReactNode }) {
  const dead = h.state === "left";
  if (!h.view)
    return (
      <Row
        face={lead ?? <Icon name="eyeOff" size={16} tone="muted" />}
        head={name ?? "Does not read the workspace as you"}
        off
      >
        {h.ended?.how === "taken" && (
          <span>You took your view back {h.ended.when}. Copies may remain where the app kept them.</span>
        )}
        {h.ended?.how === "left" && (
          <span>
            Your view ended on {h.ended.when}, when you lost access to the app. Copies may remain where the app kept
            them.
          </span>
        )}
        {!h.ended && !dead && <span>It asks when it needs to.</span>}
      </Row>
    );
  return (
    <Row
      face={lead ?? <Icon name="eye" size={16} tone="muted" />}
      head={name ?? "Reads the workspace as you"}
      end={
        <Button size="sm" onClick={() => proto.confirm(h.app.id)}>
          Take back
        </Button>
      }
    >
      <span>{viewFacts(h)}</span>
      {!name && (
        <span>
          {READS} {NEVER}
        </span>
      )}
      {h.state === "paused" && <Flag icon="pause">Paused: it reads nothing as you until it is resumed</Flag>}
    </Row>
  );
}

const accountKey = (h: Held, a: Account) => `${h.app.id}:${a.id}`;

/** A person's own account: its state, the addresses it goes to, the new one to agree to. */
function AccountRow({ h, a, by }: { h: Held; a: Account; by?: boolean }) {
  const key = accountKey(h, a);
  return (
    <Row
      face={<Brand mark={a.mark} name={a.name} />}
      head={
        <>
          <span>{a.name}</span>
          {a.state === "reconnect" && (
            <Chip tone="waiting" icon="alert">
              Needs reconnect
            </Chip>
          )}
          {a.state === "newhost" && (
            <Chip tone="waiting" icon="alert">
              New address
            </Chip>
          )}
        </>
      }
      end={
        <>
          {a.state === "reconnect" && (
            <Button size="sm" variant="primary">
              Reconnect
            </Button>
          )}
          {a.state === "newhost" && (
            <Button size="sm" variant="primary" onClick={() => proto.agree(key)}>
              Agree to the new address
            </Button>
          )}
          <Button size="sm" onClick={() => proto.disconnect(key)}>
            Disconnect
          </Button>
        </>
      }
    >
      <span>
        {by && `Used by ${h.app.name} · `}
        {a.address} · {LEVEL_SAID[a.level]} · since {a.since}
      </span>
      <span>
        Goes only to <Hosts hosts={a.hosts} />
      </span>
      {a.state === "newhost" && a.adds && (
        <Flag>
          Until you agree, your account goes only to the addresses above. Version {count(a.addedBy ?? 0)} adds{" "}
          <Hosts hosts={a.adds} fresh />
        </Flag>
      )}
      {a.state === "reconnect" && (
        <Flag>The sign-in expired. The app can't use this account until you reconnect it.</Flag>
      )}
    </Row>
  );
}

/** The mute switch, with what muting does. */
function MuteRow({ h, lead, bare }: { h: Held; lead?: ReactNode; bare?: boolean }) {
  return (
    <Row
      face={lead ?? <Icon name="bell" size={16} tone="muted" />}
      head={bare ? h.app.name : `Mute ${h.app.name}`}
      keep
      end={
        <Switch checked={h.muted} onCheckedChange={(v) => proto.mute(h.app.id, v)} aria-label={`Mute ${h.app.name}`} />
      }
    >
      {!bare && <span>{MUTE_WORDS}</span>}
    </Row>
  );
}

/** One thing an app read: where, what of it, whether the person was behind it, when. */
function ReadRow({ e, app }: { e: ReadEntry; app?: boolean }) {
  return (
    <Row
      face={
        app ? (
          <AppMark color={e.app.color} name={e.app.name} size={24} />
        ) : (
          <Icon name={READ_KINDS[e.kind].icon} size={16} tone="muted" />
        )
      }
      head={
        <>
          {app && <Icon name={READ_KINDS[e.kind].icon} size={14} tone="muted" />}
          <span>{e.place}</span>
        </>
      }
      keep
      end={<span className="pg-time">{e.time}</span>}
    >
      <span>
        {app && `${e.app.name} · `}
        {e.what} · {e.how}
      </span>
    </Row>
  );
}

const daysOf = (entries: ReadEntry[]) => {
  const out: { day: string; entries: ReadEntry[] }[] = [];
  for (const e of entries) {
    const last = out.at(-1);
    if (last?.day === e.day) last.entries.push(e);
    else out.push({ day: e.day, entries: [e] });
  }
  return out;
};

function ReadDays({ entries, flat, app }: { entries: ReadEntry[]; flat?: boolean; app?: boolean }) {
  return (
    <div className="pg-days">
      {daysOf(entries).map((d) => (
        <div key={d.day} className="pg-day">
          <GroupHeading level={4} title={d.day} count={d.entries.length} />
          <Rows flat={flat} label={d.day}>
            {d.entries.map((e) => (
              <ReadRow key={e.id} e={e} app={app} />
            ))}
          </Rows>
        </div>
      ))}
    </div>
  );
}

const mainReads = (p: ReturnType<typeof useProto>, h: Held) =>
  readsOf(h.app, h.reads, h.view?.level === "away" || p.person === "away", p.data === "worst");

function Sec({ title, n, aside, children }: { title: string; n?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="pg-sec" aria-label={title}>
      <GroupHeading title={title} count={n === undefined ? undefined : count(n)} aside={aside} level={3} />
      {children}
    </section>
  );
}

function StateBanner({ h }: { h: Held }) {
  if (h.state === "paused")
    return (
      <Notice tone="warn" icon="pause" title="Paused by Rafael Lima.">
        It reads nothing as you and uses none of your accounts while it is paused. What you lent stays as it is.
      </Notice>
    );
  if (h.state === "left")
    return (
      <Notice icon="eyeOff" title="You no longer have access to this app.">
        What you lent it ended on {h.ended?.when ?? "3 December"}. Copies of what it read may remain where the app kept
        them.
      </Notice>
    );
  return null;
}

/** Everything one app holds of the person: on a page (A) or in a panel beside the app (B). */
function Detail({ h, flat }: { h: Held; flat?: boolean }) {
  const p = useProto();
  const reads = h.reads > 0 ? mainReads(p, h) : [];
  return (
    <div className="pg-secs">
      <StateBanner h={h} />
      <Sec title="Your view">
        <Rows flat={flat} label="Your view">
          <ViewRow h={h} />
        </Rows>
      </Sec>
      <Sec title="Your accounts" n={h.accounts.length || undefined}>
        <Rows flat={flat} label="Your accounts">
          {h.accounts.length === 0 ? (
            <Row face={<Icon name="key" size={16} tone="muted" />} head="Uses no account of yours" off />
          ) : (
            h.accounts.map((a) => <AccountRow key={a.id} h={h} a={a} />)
          )}
        </Rows>
      </Sec>
      <Sec title="Notifications">
        <Rows flat={flat} label="Notifications">
          <MuteRow h={h} />
        </Rows>
      </Sec>
      <Sec
        title="What it read as you"
        n={h.reads || undefined}
        aside={
          h.reads > 0 && (
            <Button variant="link" onClick={() => proto.screen("read")}>
              See all {count(h.reads)}
            </Button>
          )
        }
      >
        {reads.length === 0 ? (
          <Rows flat={flat} label="What it read as you">
            <Row face={<Icon name="clock" size={16} tone="muted" />} head="Nothing yet" off />
          </Rows>
        ) : (
          <Rows flat={flat} label="What it read as you">
            {reads.slice(0, 4).map((e) => (
              <ReadRow key={e.id} e={e} />
            ))}
          </Rows>
        )}
      </Sec>
    </div>
  );
}

/** Taking a view back: a short dialog that says copies may remain. */
function TakeBack() {
  const p = useProto();
  const h = p.held.find((x) => x.app.id === p.confirm) ?? p.main;
  if (!p.confirm || !h) return null;
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && proto.confirm(null)}
      title={`Take back your view from ${h.app.name}?`}
      closeLabel="Close"
    >
      <DialogBody className="pg-confirm">
        <p>It stops reading the workspace as you now.</p>
        <p>
          Copies of what it already read may remain where the app kept them, and its other users may still see them.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => proto.confirm(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => proto.take(h.app.id)}>
          Take back
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** What an app holds, in one quiet line. */
const said = (h: Held) => {
  const out: string[] = [];
  if (h.view)
    out.push(h.view.level === "away" ? "Reads as you, also when you're away" : "Reads as you while you use it");
  else if (h.ended) out.push(h.ended.how === "taken" ? `View taken back ${h.ended.when}` : `Ended ${h.ended.when}`);
  for (const a of h.accounts) out.push(a.name);
  if (h.browser) out.push("Opens a browser on your computer");
  if (h.muted) out.push("Muted");
  if (h.lastRead && h.view) out.push(`Read ${h.lastRead}`);
  return out.join(" · ") || "Holds nothing of yours";
};

const Chips = ({ h }: { h: Held }) => (
  <>
    {h.state === "paused" && <Chip icon="pause">Paused</Chip>}
    {h.state === "left" && <Chip icon="eyeOff">No access</Chip>}
    {h.accounts.some((a) => a.state === "reconnect") && (
      <Chip tone="waiting" icon="alert">
        Needs reconnect
      </Chip>
    )}
    {h.accounts.some((a) => a.state === "newhost") && (
      <Chip tone="waiting" icon="alert">
        New address
      </Chip>
    )}
  </>
);

/** An app as a row of a list of apps. */
function HeldRow({ h, onOpen }: { h: Held; onOpen: () => void }) {
  return (
    <Row
      face={<AppMark color={h.app.color} name={h.app.name} size={24} />}
      head={
        <>
          <Button variant="link" wrap className="pg-row__name" onClick={onOpen}>
            {h.app.name}
          </Button>
          <Chips h={h} />
        </>
      }
      keep
      end={
        <MoreMenu label={`Actions for ${h.app.name}`}>
          <MenuItem icon="eye" onSelect={onOpen}>
            See what it holds
          </MenuItem>
          {h.view && (
            <MenuItem icon="undo" onSelect={() => proto.confirm(h.app.id)}>
              Take back the view
            </MenuItem>
          )}
          <MenuItem icon="bell" onSelect={() => proto.mute(h.app.id, !h.muted)}>
            {h.muted ? "Unmute" : "Mute"}
          </MenuItem>
        </MoreMenu>
      }
    >
      <span>{said(h)}</span>
    </Row>
  );
}

const matches = (h: Held, q: string) => h.app.name.toLowerCase().includes(q.trim().toLowerCase());

/** The request, as a row that waits at the top of a list of apps. */
function AskingRow() {
  const p = useProto();
  return (
    <Row
      face={<AppMark color={p.ask.app.color} name={p.ask.app.name} size={24} />}
      head={
        <>
          <span className="pg-row__name">{p.ask.app.name}</span>
          <Chip tone="waiting" icon="waiting">
            Waiting for you
          </Chip>
        </>
      }
      end={
        <Button size="sm" onClick={() => proto.screen("ask")}>
          Review
        </Button>
      }
    >
      <span>Asks for {things(p.pieces.length)} of yours</span>
    </Row>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// A: one place, by app. A tab of the person's own account in Settings.
// ---------------------------------------------------------------------------------------------------------------

const NAV: { label: string; icon: IconName; on?: boolean }[] = [
  { label: "Your account", icon: "person", on: true },
  { label: "Workspace", icon: "settings" },
  { label: "People", icon: "members" },
  { label: "Connectors", icon: "plug" },
  { label: "Devices", icon: "computer" },
  { label: "AI and usage", icon: "chart" },
];
const ACCOUNT_TABS = [
  { value: "profile", label: "Profile" },
  { value: "notifications", label: "Notifications" },
  { value: "download", label: "agentes.chat apps" },
  { value: "approvals", label: "Approvals" },
  { value: "ai", label: "AI apps" },
  { value: "you", label: "Apps and you" },
];

function SettingsFrame({ entry = 0, tabs, children }: { entry?: number; tabs?: boolean; children: ReactNode }) {
  const p = useProto();
  const waiting = p.held.reduce((n, h) => n + waitsOn(h), 0);
  return (
    <section className="pg-page" aria-label="Settings">
      <div className="settings page-split">
        <nav className="settings__nav" aria-label="Settings sections">
          <PageHeader className="settings__head" title="Settings" meta={<span className="settings__org">Acme</span>} />
          <div className="settings__groups">
            <div className="settings__group">
              <ul>
                {NAV.map((n, i) => (
                  <li key={n.label}>
                    <button type="button" className="settings__link" aria-current={i === entry ? "page" : undefined}>
                      <Icon name={n.icon} size={18} />
                      {n.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </nav>
        <div className="settings__body pg-settings">
          <PageHeader
            level={2}
            title={NAV[entry]?.label}
            meta={tabs ? undefined : "The computers and phones connected to this workspace."}
          />
          {tabs ? (
            <Tabs
              label="Your account"
              value="you"
              onValueChange={() => undefined}
              items={ACCOUNT_TABS.map((t) => ({ ...t, count: t.value === "you" && waiting > 0 ? waiting : undefined }))}
            >
              <TabPanel value="you">{children}</TabPanel>
            </Tabs>
          ) : (
            children
          )}
        </div>
      </div>
    </section>
  );
}

type Show = "all" | "lent" | "muted";

function HomeA() {
  const p = useProto();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const shown = p.held
    .filter((h) => matches(h, q))
    .filter((h) => show === "all" || (show === "lent" ? holds(h) : h.muted));
  const asks = p.person === "asked" && p.data !== "none";
  const lent = shown.filter(holds);
  // The app that asks waits in its own section: it is not also listed as holding nothing.
  const rest = shown.filter((h) => !holds(h) && !(asks && h.app.id === p.ask.app.id));
  return (
    <SettingsFrame tabs>
      <div className="pg-stack">
        <p className="pg-lead">What the apps of this workspace hold of yours, and where you take it back.</p>
        {p.held.length === 0 ? (
          <EmptyState size="panel" icon="eye" title="No app holds anything of yours">
            When you lend an app your view of the workspace or one of your accounts, it shows here.
          </EmptyState>
        ) : (
          <>
            <Toolbar
              label="Filters"
              search={
                <SearchField
                  placeholder="Find an app"
                  aria-label="Find an app"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onClear={() => setQ("")}
                  clearLabel="Clear"
                />
              }
            >
              <Segmented
                size="sm"
                label="Show"
                value={show}
                onValueChange={setShow}
                options={[
                  { value: "all", label: "All", hint: p.held.length },
                  { value: "lent", label: "Hold something", hint: p.held.filter(holds).length },
                  { value: "muted", label: "Muted", hint: p.held.filter((h) => h.muted).length },
                ]}
              />
            </Toolbar>
            <div className="pg-secs">
              {asks && (
                <Sec title="Waiting for you" n={1}>
                  <Rows label="Waiting for you">
                    <AskingRow />
                  </Rows>
                </Sec>
              )}
              {lent.length > 0 && (
                <Sec title="Hold something of yours" n={lent.length}>
                  <Rows label="Hold something of yours">
                    {lent.map((h) => (
                      <HeldRow key={h.app.id} h={h} onOpen={() => proto.screen("app")} />
                    ))}
                  </Rows>
                </Sec>
              )}
              {rest.length > 0 && (
                <Sec title="Hold nothing of yours" n={rest.length}>
                  <Rows label="Hold nothing of yours">
                    {rest.map((h) => (
                      <HeldRow key={h.app.id} h={h} onOpen={() => proto.screen("app")} />
                    ))}
                  </Rows>
                </Sec>
              )}
              {shown.length === 0 && <p className="pg-none">No app matches.</p>}
            </div>
          </>
        )}
      </div>
    </SettingsFrame>
  );
}

const ownerFacts = (h: Held) => [
  { key: "owner", icon: "person" as const, text: `Owner ${h.owner}` },
  { key: "by", icon: "agent" as const, text: "Built by Ada" },
];

function AppA() {
  const p = useProto();
  const h = p.main;
  return (
    <SettingsFrame tabs>
      <div className="pg-stack">
        <div className="pg-apphead">
          <Button variant="ghost" size="sm" icon="chevronLeft" onClick={() => proto.screen("home")}>
            Every app
          </Button>
          <div className="pg-apphead__line ac-actline">
            <span className="pg-apphead__name">
              <AppMark color={h.app.color} name={h.app.name} size={28} />
              <b>{h.app.name}</b>
              <Chips h={h} />
            </span>
            {h.state !== "left" && (
              <Button size="sm" icon="external">
                Open the app
              </Button>
            )}
          </div>
          <FactLine facts={ownerFacts(h)} />
        </div>
        <Detail h={h} />
      </div>
    </SettingsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// B: on the app itself. A "You" button on its page opens a panel beside it, a plain list holds every app.
// ---------------------------------------------------------------------------------------------------------------

function AppB() {
  const p = useProto();
  const h = p.main;
  return (
    <section className="pg-page pg-split" aria-label={h.app.name}>
      <OwnPage
        app={h.app}
        you
        onYou={() => proto.screen("ask")}
        channels={h.view ? "shown" : "missing"}
        day={h.accounts.length ? "shown" : "missing"}
      />
      <aside className="pg-panel" aria-label={`You and ${h.app.name}`}>
        <header className="pg-panel__head">
          <div className="pg-panel__title">
            <b>You and this app</b>
          </div>
          <CloseButton label="Close" onClick={() => proto.screen("ask")} />
        </header>
        <div className="pg-panel__scroll">
          <p className="pg-lead">What {h.app.name} holds of yours. Only you see this.</p>
          <div className="pg-panel__chips">
            <Chips h={h} />
          </div>
          <Detail h={h} flat />
          <p className="pg-panel__foot">
            <Button variant="link" onClick={() => proto.screen("home")}>
              What you lent to every app
            </Button>
          </p>
        </div>
      </aside>
    </section>
  );
}

function HomeB() {
  const p = useProto();
  const [q, setQ] = useState("");
  const shown = p.held.filter((h) => matches(h, q));
  return (
    <section className="pg-page pg-scroll" aria-label="Apps and you">
      <div className="page page--mid">
        <PageHeader
          title="Apps and you"
          meta="Every app of this workspace. Open one and press You to see what it holds of yours."
        />
        {p.held.length > 8 && (
          <Toolbar
            label="Filters"
            search={
              <SearchField
                placeholder="Find an app"
                aria-label="Find an app"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onClear={() => setQ("")}
                clearLabel="Clear"
              />
            }
          />
        )}
        {p.held.length === 0 ? (
          <EmptyState size="panel" icon="eye" title="No app holds anything of yours">
            When you lend an app your view of the workspace or one of your accounts, it shows here.
          </EmptyState>
        ) : (
          <Rows label="Apps">
            {p.person === "asked" && <AskingRow />}
            {shown.map((h) => (
              <HeldRow key={h.app.id} h={h} onOpen={() => proto.screen("app")} />
            ))}
          </Rows>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// C: by what was lent. One page: views, accounts, computers, notifications, and one timeline across apps.
// ---------------------------------------------------------------------------------------------------------------

const IN_SIGHT = 5;

/** A section's rows, the first few in sight and the rest behind one button. */
function Some<T>({ items, label, row }: { items: T[]; label: string; row: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, IN_SIGHT);
  return (
    <>
      <Rows label={label}>{shown.map(row)}</Rows>
      {items.length > shown.length && (
        <span className="pg-more">
          <Button variant="link" onClick={() => setAll(true)}>
            Show {items.length - shown.length} more
          </Button>
        </span>
      )}
    </>
  );
}

function HomeC({ one }: { one?: boolean }) {
  const p = useProto();
  const picked = p.filter || (one ? (p.main?.app.id ?? "") : "");
  const held = picked ? p.held.filter((h) => h.app.id === picked) : p.held;
  const views = held.filter((h) => h.view || h.ended);
  const accounts = held.flatMap((h) => h.accounts.map((a) => ({ h, a })));
  const onComputer = held.filter((h) => h.browser);
  const muted = held.filter((h) => h.muted).length;
  const [kind, setKind] = useState<ReadKind | "all">("all");
  const [more, setMore] = useState(1);
  const timeline = timelineOf(held, p.data === "worst").filter((e) => kind === "all" || e.kind === kind);
  const total = held.reduce((n, h) => n + h.reads, 0);
  const PAGE = 40;
  const mark = (h: Held) => <AppMark color={h.app.color} name={h.app.name} size={24} />;
  return (
    <section className="pg-page pg-scroll" aria-label="What you lent">
      <div className="page page--mid">
        <PageHeader
          title="What you lent"
          meta="Everything the apps of this workspace hold of yours, by kind. Take any of it back here."
        />
        {p.held.length === 0 ? (
          <EmptyState size="panel" icon="eye" title="You lent nothing to any app">
            When you lend an app your view of the workspace or one of your accounts, it shows here.
          </EmptyState>
        ) : (
          <>
            <Toolbar label="Filters">
              <Select
                size="sm"
                aria-label="App"
                value={picked || "all"}
                onValueChange={(v) => proto.filter(v === "all" ? "" : v)}
                options={[
                  { value: "all", label: "Every app" },
                  ...p.held.map((h) => ({ value: h.app.id, label: h.app.name })),
                ]}
              />
            </Toolbar>
            <div className="pg-secs">
              {p.person === "asked" && !picked && (
                <Sec title="Waiting for you" n={1}>
                  <Rows label="Waiting for you">
                    <AskingRow />
                  </Rows>
                </Sec>
              )}
              <Sec title="Views" n={views.filter((h) => h.view).length}>
                {views.length === 0 ? (
                  <p className="pg-none">No app reads the workspace as you.</p>
                ) : (
                  <Some
                    items={views}
                    label="Views"
                    row={(h) => (
                      <ViewRow
                        key={h.app.id}
                        h={h}
                        lead={mark(h)}
                        name={<span className="pg-row__name">{h.app.name}</span>}
                      />
                    )}
                  />
                )}
              </Sec>
              <Sec title="Accounts" n={accounts.length}>
                {accounts.length === 0 ? (
                  <p className="pg-none">No app uses an account of yours.</p>
                ) : (
                  <Some
                    items={accounts}
                    label="Accounts"
                    row={({ h, a }) => <AccountRow key={accountKey(h, a)} h={h} a={a} by />}
                  />
                )}
              </Sec>
              <Sec title="Computers" n={onComputer.length ? 1 : 0}>
                <Rows label="Computers">
                  <Row
                    face={<Icon name="computer" size={16} tone="muted" />}
                    head={
                      <>
                        <span>Ana's MacBook Air</span>
                        <Chip icon={onComputer.length ? "check" : "dash"}>
                          {onComputer.length ? "Apps on" : "Apps off"}
                        </Chip>
                      </>
                    }
                    end={
                      <Button size="sm" onClick={() => proto.screen("computer")}>
                        Open its page
                      </Button>
                    }
                    off={onComputer.length === 0}
                  >
                    <span>
                      {onComputer.length === 0
                        ? "No app opens a browser on your computer."
                        : `${onComputer.length === 1 ? "One app opens" : `${onComputer.length} apps open`} a browser there, under your own user: ${onComputer
                            .slice(0, 3)
                            .map((h) => `${h.app.name} (${h.browser})`)
                            .join(", ")}${onComputer.length > 3 ? ` and ${onComputer.length - 3} more` : ""}`}
                    </span>
                  </Row>
                </Rows>
              </Sec>
              <Sec title="Notifications" n={held.length} aside={<span className="pg-said">{muted} muted</span>}>
                <Some
                  items={held}
                  label="Notifications"
                  row={(h) => <MuteRow key={h.app.id} h={h} lead={mark(h)} bare />}
                />
                <p className="pg-words">{MUTE_WORDS}</p>
              </Sec>
              <Sec
                title="What apps read as you"
                n={total}
                aside={
                  <Segmented
                    size="sm"
                    label="Kind"
                    value={kind}
                    onValueChange={setKind}
                    options={[
                      { value: "all", label: "All" },
                      ...(Object.keys(READ_KINDS) as ReadKind[]).map((k) => ({ value: k, label: READ_KINDS[k].many })),
                    ]}
                  />
                }
              >
                {timeline.length === 0 ? (
                  <p className="pg-none">Nothing read yet.</p>
                ) : (
                  <>
                    <ReadDays entries={timeline.slice(0, PAGE * more)} app />
                    {total > PAGE * more && (
                      <span className="pg-more">
                        <span className="pg-said">
                          Showing the newest {count(Math.min(PAGE * more, timeline.length))} of {count(total)}
                        </span>
                        <Button size="sm" onClick={() => setMore(more + 1)}>
                          Show {PAGE} more
                        </Button>
                      </span>
                    )}
                  </>
                )}
              </Sec>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: what an app read in the person's name, by place and time
// ---------------------------------------------------------------------------------------------------------------

function ReadScreen() {
  const p = useProto();
  const h = p.main;
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<ReadKind | "all">("all");
  const [more, setMore] = useState(1);
  const PAGE = 100;
  const all = h.reads > 0 ? mainReads(p, h) : [];
  const found = all.filter(
    (e) => (kind === "all" || e.kind === kind) && e.place.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const shown = found.slice(0, PAGE * more);
  const n = (k: ReadKind) => all.filter((e) => e.kind === k).length;
  return (
    <section className="pg-page pg-scroll" aria-label="What it read as you">
      <div className="page page--mid">
        <PageHeader
          lead={
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="chevronLeft"
              aria-label="Back"
              onClick={() => proto.screen("app")}
            />
          }
          title="What it read as you"
          meta={
            <span className="pg-readmeta">
              <AppMark color={h.app.color} name={h.app.name} size={20} />
              <span>
                {h.app.name} ·{" "}
                {h.reads === 0 ? "nothing yet" : `${count(h.reads)} reads${h.view ? ` since ${h.view.when}` : ""}`}
              </span>
            </span>
          }
        />
        {all.length === 0 ? (
          <EmptyState size="panel" icon="clock" title="It has read nothing as you">
            Each place {h.app.name} reads in your name shows here, with the time.
          </EmptyState>
        ) : (
          <>
            <Toolbar
              label="Filters"
              search={
                <SearchField
                  placeholder="Find a place"
                  aria-label="Find a place"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onClear={() => setQ("")}
                  clearLabel="Clear"
                />
              }
            >
              <Segmented
                size="sm"
                label="Kind"
                value={kind}
                onValueChange={setKind}
                options={[
                  { value: "all", label: "All", hint: count(all.length) },
                  ...(Object.keys(READ_KINDS) as ReadKind[]).map((k) => ({
                    value: k,
                    label: READ_KINDS[k].many,
                    hint: count(n(k)),
                  })),
                ]}
              />
            </Toolbar>
            {found.length === 0 ? <p className="pg-none">No place matches.</p> : <ReadDays entries={shown} />}
            {found.length > shown.length && (
              <span className="pg-more">
                <span className="pg-said">
                  Showing the newest {count(shown.length)} of {count(found.length)}
                </span>
                <Button size="sm" onClick={() => setMore(more + 1)}>
                  Show {PAGE} more
                </Button>
              </span>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: a file's access dialog with an app among the subjects
// ---------------------------------------------------------------------------------------------------------------

type FileLevel = "view" | "edit";
const FILE_LEVELS: { value: FileLevel; label: string }[] = [
  { value: "view", label: "Can view" },
  { value: "edit", label: "Can edit" },
];

function FileScreen() {
  const p = useProto();
  const name = p.data === "worst" ? FILE.worst : FILE.name;
  const apps = (p.held.length ? p.held : [whatsappOf("lent")]).slice(0, p.data === "worst" ? 8 : 4);
  const subjects: AccessSubject[] = [
    {
      id: "rafael",
      name: "Rafael Lima",
      detail: "rafael@example.com",
      lead: <Avatar name="Rafael Lima" size="sm" />,
      group: "People",
    },
    {
      id: "tiago",
      name: "Tiago Nunes",
      detail: "tiago@example.com",
      lead: <Avatar name="Tiago Nunes" size="sm" />,
      group: "People",
    },
    {
      id: "ada",
      name: "Ada",
      detail: "Agent · Front desk",
      lead: <Avatar kind="agent" name="Ada" size="sm" appearance={{ color: "violet", eyes: "happy" }} />,
      group: "Agents",
    },
    ...apps.map((h) => ({
      id: `app-${h.app.id}`,
      name: h.app.name,
      detail: `App · owner ${h.owner}`,
      lead: <AppMark color={h.app.color} name={h.app.name} size={24} />,
      group: "Apps",
    })),
  ];
  const first = apps[0]?.app.id ?? "whatsapp";
  const [levels, setLevels] = useState<Record<string, FileLevel | undefined>>({
    rafael: "edit",
    ada: "view",
    [`app-${first}`]: "view",
  });
  const [everyone, setEveryone] = useState<FileLevel>("view");
  const [open, setOpen] = useState(true);
  // The list of who can be added, opened for the picture.
  useEffect(() => {
    if (!p.add || !open) return;
    const t = window.setTimeout(
      () =>
        document.querySelector<HTMLElement>(".ac-access [role=combobox], .ac-access button[aria-haspopup]")?.click(),
      300,
    );
    return () => window.clearTimeout(t);
  }, [p.add, open]);
  return (
    <section className="pg-page" aria-label={name}>
      <header className="pg-own__head">
        <Icon name="spreadsheet" size={20} />
        <b>{name}</b>
        <span className="pg-own__acts ac-acts">
          <Button size="sm" icon="audiencePeople" onClick={() => setOpen(true)}>
            Share
          </Button>
        </span>
      </header>
      <div className="pg-own__page" aria-hidden="true">
        <span className="pg-own__name">The file</span>
        <i />
        <i />
        <i />
      </div>
      {open && (
        <AccessDialog<FileLevel>
          title={`Who has access to ${name}`}
          base={[
            {
              id: "everyone",
              name: "Everyone in Acme",
              detail: "12 people",
              lead: <Icon name="audienceEveryone" size={20} />,
              level: everyone,
              levels: FILE_LEVELS,
              onChange: setEveryone,
            },
          ]}
          subjects={subjects}
          levelOf={(s) => levels[s.id]}
          levelsFor={() => FILE_LEVELS}
          onLevelChange={(s, level) => setLevels({ ...levels, [s.id]: level ?? undefined })}
          labels={{
            add: "Add a person, an agent or an app",
            addList: "Who can be added",
            addSearch: "Find by name",
            noResults: "Nobody by that name",
            removeOf: (n) => `Remove ${n}`,
            levelOf: (n) => `What ${n} can do`,
            close: "Close",
            cancel: "Cancel",
            save: "Save",
          }}
          onSave={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: a channel's details, with the apps that read or post in it
// ---------------------------------------------------------------------------------------------------------------

const MEMBERS = [ANA.name, "Marina Costa", "Rafael Lima", "Tiago Nunes", "Beatriz Souza", "Li"];

function ChannelScreen() {
  const p = useProto();
  const apps = channelApps(p.data, p.state);
  const poster = apps[0]?.app ?? WHATSAPP;
  return (
    <section className="pg-page pg-chan" aria-label="front-desk">
      <div className="pg-chan__main">
        <header className="pg-own__head">
          <Icon name="channel" size={20} />
          <b>front-desk</b>
          <span className="pg-own__acts ac-acts">
            <Button size="sm" icon="members" aria-pressed>
              Details
            </Button>
          </span>
        </header>
        <div className="pg-chan__scroll">
          <div className="pg-chan__col">
            <DayDivider>Today</DayDivider>
            <Message avatar={<Avatar name="Tiago Nunes" />} author="Tiago Nunes" time="9:02 AM">
              <MessageText>Mrs. Okafor called about her invoice again. Who has it?</MessageText>
            </Message>
            <Message
              avatar={<AppMark color={poster.color} name={poster.name} size={36} />}
              author={poster.name}
              time="9:05 AM"
            >
              <MessageText>
                New WhatsApp conversation from a patient: "Can I move my appointment to Friday?"
              </MessageText>
            </Message>
            <Message own avatar={<Avatar name={ANA.name} />} author={ANA.name} time="9:08 AM">
              <MessageText>I have the invoice. Calling her back now.</MessageText>
            </Message>
          </div>
        </div>
        <div className="pg-chan__foot">
          <div className="pg-chan__field">Message #front-desk</div>
        </div>
      </div>
      <aside className="pg-side" aria-label="Details of front-desk">
        <header className="pg-own__head">
          <b>Details</b>
          <CloseButton label="Close" />
        </header>
        <div className="pg-side__scroll">
          <section className="pg-side__sec" aria-label="Apps here">
            <h3 className="pg-side__head ac-hintline">
              <span>
                Apps here <span className="pg-side__n">{apps.length}</span>
              </span>
              <InfoHint name="About apps here">
                The apps that read or post in this channel. An app that reads as a person only while they use it is not
                listed: it reads nothing here without them.
              </InfoHint>
            </h3>
            {apps.length === 0 ? (
              <p className="pg-side__none">No app reads or posts here.</p>
            ) : (
              <ul className="pg-side__list">
                {apps.map((a) => (
                  <li key={a.app.id} className="pg-side__row">
                    <AppMark color={a.app.color} name={a.app.name} size={24} />
                    <span className="pg-side__text">
                      <span className="pg-side__name">{a.app.name}</span>
                      {a.lines.map((l) => (
                        <span key={l} className="pg-side__line">
                          {l}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="pg-side__sec" aria-label="Members">
            <h3 className="pg-side__head">
              <span>
                Members <span className="pg-side__n">{MEMBERS.length}</span>
              </span>
            </h3>
            <ul className="pg-side__list">
              {MEMBERS.map((m) => (
                <li key={m} className="pg-side__row" data-one="">
                  <Avatar name={m} size="sm" />
                  <span className="pg-side__text">
                    <span className="pg-side__name">{m}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </aside>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: the computer's page, with the "Apps" switch beside its real ones
// ---------------------------------------------------------------------------------------------------------------

const TOOLS: { id: string; name: string; about: string; icon: IconName; on: boolean; warn?: string }[] = [
  {
    id: "commands",
    name: "Commands",
    about: "Runs Terminal commands, like tests and builds.",
    icon: "code",
    on: true,
    warn: "Commands can reach other parts of the computer, not only the allowed folders.",
  },
  {
    id: "browser",
    name: "Browser",
    about: "Agents open pages in a browser of their own on this computer.",
    icon: "globe",
    on: true,
  },
  {
    id: "desktop",
    name: "Desktop",
    about: "Each agent gets a screen of its own on this computer.",
    icon: "pointer",
    on: false,
  },
  {
    id: "terminal",
    name: "Terminal",
    about: "A person in control opens a terminal as the agent.",
    icon: "keyboard",
    on: false,
  },
];

function ComputerScreen() {
  const p = useProto();
  const apps = computerApps(p.data);
  const on = p.apps;
  return (
    <SettingsFrame entry={4}>
      <div className="pg-stack">
        <span>
          <Button size="sm" variant="ghost" icon="chevronLeft" className="machine-page__back">
            Devices
          </Button>
        </span>
        <Card aria-labelledby="pg-machine">
          <div className="row machine-page__head">
            <ComputerPortrait className="machine-page__icon" kind="mac" state="online" size={96} />
            <span className="list-col machine-page__title">
              <h2 id="pg-machine" className="ac-card__title">
                Ana's MacBook Air
              </h2>
              <span>
                <Chip icon="check" tone="done">
                  Online
                </Chip>
              </span>
            </span>
          </div>
          <div className="machine-page__facts">
            <span className="small muted">macOS · arm64 · connected by you on 12 November</span>
          </div>
        </Card>
        <Card aria-labelledby="pg-machine-tools">
          <CardHeader id="pg-machine-tools" icon="cog" title="Tools" />
          <List className="machine-list" aria-label="Tools">
            {TOOLS.map((t) => (
              <div key={t.id} className="ac-list__row machine-tool ac-mediarow ac-mediarow--row">
                <span className="ac-mediarow__face">
                  <span className="newag__ib">
                    <Icon name={t.icon} size={16} />
                  </span>
                </span>
                <span className="ac-mediarow__head">
                  <span className="ac-hintline">
                    <span className="machine-folder__name">{t.name}</span>
                    <InfoHint name={`About ${t.name}`}>{t.about}</InfoHint>
                  </span>
                </span>
                {t.warn && t.on && <span className="ac-mediarow__body small muted">{t.warn}</span>}
                <span className="machine-tool__tail ac-mediarow__end ac-mediarow__end--wrap">
                  <Chip icon={t.on ? "check" : "dash"}>{t.on ? "On" : "Off"}</Chip>
                  <Button size="sm">{t.on ? "Turn off" : "Turn on"}</Button>
                </span>
              </div>
            ))}
            {/* The new one: the person's consent for apps, off until they turn it on. */}
            <div className="ac-list__row machine-tool ac-mediarow ac-mediarow--row pg-appsrow" data-new="">
              <span className="ac-mediarow__face">
                <span className="newag__ib">
                  <Icon name="grid" size={16} />
                </span>
              </span>
              <span className="ac-mediarow__head">
                <span className="ac-hintline">
                  <span className="machine-folder__name">Apps</span>
                  <InfoHint name="About Apps">
                    Lets the workspace's apps open a browser on this computer. It counts for every app an administrator
                    approves to use this computer, now and later. Only you can turn it on, here.
                  </InfoHint>
                </span>
              </span>
              <span className="ac-mediarow__body small muted pg-row__body">
                {on ? (
                  <>
                    <span>Apps the workspace approves for this computer open a browser here.</span>
                    <span>
                      Their browser profiles live under your own user (<code className="ac-inlinecode">{ANA.user}</code>
                      ) on this Mac. A certificate is never installed here.
                    </span>
                  </>
                ) : (
                  <span>
                    No app opens a browser on this computer. Turn it on to let the apps the workspace approves for it do
                    so.
                  </span>
                )}
              </span>
              <span className="machine-tool__tail ac-mediarow__end ac-mediarow__end--wrap">
                <Chip icon={on ? "check" : "dash"}>{on ? "On" : "Off"}</Chip>
                <Button size="sm" onClick={() => proto.apps(!on)}>
                  {on ? "Turn off" : "Turn on"}
                </Button>
              </span>
            </div>
          </List>
        </Card>
        {on && (
          <Card aria-labelledby="pg-machine-apps">
            <CardHeader
              id="pg-machine-apps"
              icon="grid"
              title="Apps that use this computer"
              hint={{
                name: "About apps that use this computer",
                text: "The apps an administrator approved to open a browser here, with the last time each did.",
              }}
            />
            {apps.length === 0 ? (
              <p className="small muted pg-flatnote">No app is approved to use this computer yet.</p>
            ) : (
              <List className="machine-list" aria-label="Apps that use this computer">
                {apps.map((a) => (
                  <Row
                    key={a.app.id}
                    face={<AppMark color={a.app.color} name={a.app.name} size={24} />}
                    head={<span className="machine-folder__name">{a.app.name}</span>}
                    keep
                    end={<span className="pg-time">{a.last}</span>}
                  >
                    <span>Last opened a browser here</span>
                  </Row>
                ))}
              </List>
            )}
          </Card>
        )}
      </div>
    </SettingsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: a new version adds an address to the person's account, and they agree again
// ---------------------------------------------------------------------------------------------------------------

function AgainScreen() {
  const p = useProto();
  const h = whatsappOf("newhost", p.ask.app);
  const a = {
    ...(h.accounts[0] as Account),
    ...(p.data === "worst" ? { adds: [p.main?.accounts[1]?.adds?.[0] ?? "people.googleapis.com"], addedBy: 1284 } : {}),
  };
  const adds = a.adds ?? [];
  const mark = <AppMark color={h.app.color} name={h.app.name} size={20} />;
  const again = (
    <MoreMenu label={`Actions for ${h.app.name}`}>
      <MenuItem icon="replay" onSelect={() => proto.again(null)}>
        Show the request again
      </MenuItem>
    </MoreMenu>
  );
  return (
    <section className="pg-page" aria-label={h.app.name}>
      <AppHead app={h.app} />
      <div className="pg-gate">
        <div className="pg-gate__col">
          {p.again === "agreed" ? (
            <ApprovalCard
              compact
              status="approved"
              avatar={mark}
              who={
                <>
                  <b>{h.app.name}</b> can now send your {a.name} to one more address
                </>
              }
              statusLabel="Agreed by you · now"
              actions={again}
            />
          ) : p.again === "later" ? (
            <ApprovalCard
              compact
              status="refused"
              avatar={mark}
              who={
                <>
                  <b>{h.app.name}</b> keeps using your {a.name} only at the {a.hosts.length} addresses you agreed to
                </>
              }
              statusLabel="Not now · now"
              actions={again}
            />
          ) : (
            <ApprovalCard
              className="pg-req"
              wide
              status="waiting"
              avatar={mark}
              who={
                <>
                  Version {count(a.addedBy ?? 9)} by <b>Ada</b> · owner {h.owner}
                </>
              }
              statusLabel="Waiting for you"
              title={`${h.app.name} wants to send your ${a.name} to one more address`}
              action={
                <div className="pg-req__body">
                  <ul className="pg-pieces">
                    <li className="pg-piece">
                      <span className="pg-piece__box">
                        <Icon name="plus" size={16} tone="muted" />
                      </span>
                      <div className="pg-piece__text">
                        <span className="pg-piece__title">
                          <span>New</span>
                        </span>
                        <p className="pg-words">
                          <Hosts hosts={adds} fresh />
                        </p>
                        <p className="pg-words">
                          Your sign-in would also go to this address, {LEVEL_SAID[a.level].toLowerCase()}.
                        </p>
                      </div>
                    </li>
                    <li className="pg-piece">
                      <span className="pg-piece__box">
                        <Icon name="check" size={16} tone="muted" />
                      </span>
                      <div className="pg-piece__text">
                        <span className="pg-piece__title">
                          <Brand mark={a.mark} name={a.name} small />
                          <span>Stays the same</span>
                        </span>
                        <p className="pg-words">
                          It still goes to <Hosts hosts={a.hosts} />
                        </p>
                        <p className="pg-words">
                          {a.address} · {LEVEL_SAID[a.level]} · the app never sees the sign-in
                        </p>
                      </div>
                    </li>
                  </ul>
                  <p className="pg-warn ac-iconline">
                    <Icon name="info" size={14} tone="warn" />
                    <span>
                      Until you agree, your account works only for the {a.hosts.length} addresses you agreed to. What
                      version {count(a.addedBy ?? 9)} does with the new one waits.
                    </span>
                  </p>
                </div>
              }
              actions={
                <>
                  <Button size="sm" variant="primary" onClick={() => proto.again("agreed")}>
                    Agree
                  </Button>
                  <Button size="sm" onClick={() => proto.again("later")}>
                    Not now
                  </Button>
                </>
              }
            />
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The app's entry in the real sidebar: one row under "Apps", with the red count while an ask waits in the inbox (C)
// ---------------------------------------------------------------------------------------------------------------

function SidebarEntry() {
  const p = useProto();
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const after = document.querySelector('.sidebar__block[data-section="tools"]');
    if (!after?.parentElement) return;
    const el = document.createElement("div");
    el.className = "sidebar__block";
    el.dataset.section = "proto-apps";
    after.insertAdjacentElement("afterend", el);
    setHost(el);
    return () => el.remove();
  }, []);
  if (!host) return null;
  const onPage =
    p.screen === "again" ||
    (p.screen === "app" && p.variant === "B") ||
    (p.screen === "ask" && !(p.variant === "C" && p.step !== "page"));
  const red = p.variant === "C" && p.screen === "ask" && (p.step === "start" || p.step === "page");
  return createPortal(
    <div className="sidebar__group sidebar__section" data-open="true">
      <div className="sidebar__section-head">
        <button type="button" className="sidebar__section-toggle" aria-expanded="true">
          <Icon name="chevronDown" size={14} className="sidebar__section-chevron" />
          <span className="sidebar__label">Apps</span>
        </button>
      </div>
      <div className="sidebar__section-body">
        <div className="sidebar__row" data-unread={red}>
          <button
            type="button"
            className="sidebar__item pg-entry"
            data-status={onPage ? "active" : undefined}
            data-unread={red}
            onClick={() => proto.screen("ask")}
          >
            <AppMark color={p.ask.app.color} name={p.ask.app.name} size={20} />
            <span className="sidebar__item-label">{p.ask.app.name}</span>
            {red && (
              <CountBadge className="sidebar__unread" aria-label="1 waiting on you">
                1
              </CountBadge>
            )}
          </button>
        </div>
        <div className="sidebar__row">
          <button type="button" className="sidebar__item pg-entry">
            <AppMark color="teal" name="Stock count" size={20} />
            <span className="sidebar__item-label">Stock count</span>
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: the phone, drawn by hand. These are not the phone app's own parts, only how each thing would sit at 390.
// ---------------------------------------------------------------------------------------------------------------

function Phone({
  title,
  note,
  bar,
  back,
  foot,
  children,
}: {
  title: string;
  note: string;
  bar: string;
  back?: boolean;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure className="pg-phone">
      <figcaption>
        <b>{title}</b>
        <small>{note}</small>
      </figcaption>
      <div className="pg-phone__screen">
        <div className="pg-phone__bar">
          {back ? <Icon name="chevronLeft" /> : <span className="pg-phone__sp" />}
          <b>{bar}</b>
          <Icon name="more" />
        </div>
        <div className="pg-phone__body">{children}</div>
        {foot && <div className="pg-phone__foot">{foot}</div>}
      </div>
    </figure>
  );
}

const Fake = ({ primary, danger, children }: { primary?: boolean; danger?: boolean; children: ReactNode }) => (
  <span className="pg-phone__btn" data-primary={primary || undefined} data-danger={danger || undefined}>
    {children}
  </span>
);
const FakeSeg = ({ options, on = 0 }: { options: string[]; on?: number }) => (
  <div className="pg-phone__seg">
    {options.map((o, i) => (
      <span key={o} data-on={i === on ? "" : undefined}>
        {o}
      </span>
    ))}
  </div>
);
const FakeSwitch = ({ on }: { on?: boolean }) => <i className="pg-phone__switch" data-on={on || undefined} />;

/** The request as a phone would show it: the same card, its choices under each row's words. */
function PhoneCard() {
  const p = useProto();
  const shown = p.pieces.slice(0, 2);
  return (
    <div className="pg-phone__card">
      <b>{titleOf(p.ask.app.name, p.pieces.length)}</b>
      {shown.map((x) => (
        <div key={x.id} className="pg-phone__tick">
          <i data-on="" />
          <span>
            {x.title}
            <FakeSeg options={LEVELS.map((l) => l.label)} />
            {x.kind === "view" && <FakeSeg options={SINCES.map((s) => s.label)} />}
            {x.kind === "view" && <em>{COPIES}</em>}
          </span>
        </div>
      ))}
      {p.pieces.length > shown.length && <small>{p.pieces.length - shown.length} more below</small>}
      <Fake primary>{p.pieces.length === 1 ? "Allow" : `Allow ${p.ticked.length}`}</Fake>
      <Fake>Not now</Fake>
    </div>
  );
}

const PhoneItem = ({
  lead,
  title,
  lines,
  end,
}: {
  lead?: ReactNode;
  title: ReactNode;
  lines?: ReactNode[];
  end?: ReactNode;
}) => (
  <div className="pg-phone__item">
    {lead}
    <span className="pg-phone__words">
      <b>{title}</b>
      {lines?.map((l, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of lines
        <small key={i}>{l}</small>
      ))}
    </span>
    {end}
  </div>
);

function Phones() {
  const p = useProto();
  const app = p.ask.app;
  const first = p.pieces[0];
  const held = heldForPhone(p);
  const h = held[0] ?? whatsappOf("lent", app);
  const apps = channelApps(p.data === "none" ? "few" : p.data, "away").slice(0, 4);
  const mark = (a: AppFace, size = 28) => <AppMark color={a.color} name={a.name} size={size} />;
  return (
    <div className="pg-phones">
      <p>
        The phone, drawn by hand at 390 wide. These are not the phone app's own parts, only how each thing would sit.
        The first two frames follow the variant and the data on the bar below.
      </p>
      <div className="pg-phones__row">
        {p.variant === "A" && (
          <Phone
            title="1. Being asked"
            note="The card fills the screen where the app's page would be. Each choice goes under its row's words."
            bar={app.name}
            back
          >
            <PhoneCard />
          </Phone>
        )}
        {p.variant === "B" && first && (
          <Phone
            title="1. Being asked"
            note="The page is open. A sheet from the foot asks for the one thing the page needs now."
            bar={app.name}
            back
            foot={
              <div className="pg-phone__sheet">
                <small>
                  {app.name} asks · 1 of {p.pieces.length}
                </small>
                <b>{first.need}</b>
                <FakeSeg options={LEVELS.map((l) => l.label)} />
                <FakeSeg options={SINCES.map((s) => s.label)} />
                <span>{READS}</span>
                <span>{KEEPS}</span>
                <span>{COPIES}</span>
                <div className="pg-phone__pair">
                  <Fake>Not now</Fake>
                  <Fake primary>Allow</Fake>
                </div>
              </div>
            }
          >
            <div className="pg-phone__web">{app.name}'s own page</div>
          </Phone>
        )}
        {p.variant === "C" && (
          <Phone
            title="1. Being asked"
            note="An item in the Activity tab, with the card inside. The app's row in the list carries a red 1."
            bar="Inbox"
            back
          >
            <small className="pg-phone__lead">An app in this workspace · 9:12 AM</small>
            <b className="pg-phone__h">{app.name} asks for something of your own</b>
            <PhoneCard />
          </Phone>
        )}

        {p.variant === "A" && (
          <Phone
            title="2. What you lent"
            note="You › Apps and you: one row an app. A row pushes that app's screen."
            bar="Apps and you"
            back
          >
            <div className="pg-phone__field">Find an app</div>
            {held.slice(0, 6).map((x) => (
              <PhoneItem
                key={x.app.id}
                lead={mark(x.app)}
                title={x.app.name}
                lines={[said(x)]}
                end={<Icon name="chevronRight" size={16} />}
              />
            ))}
          </Phone>
        )}
        {p.variant === "B" && (
          <Phone
            title="2. What you lent"
            note="The app's header has a You button. It opens a sheet with what this app holds."
            bar={app.name}
            back
            foot={
              <div className="pg-phone__sheet">
                <b>You and this app</b>
                <PhoneItem
                  title="Reads the workspace as you"
                  lines={[h.view ? `${LEVEL_SAID[h.view.level]} · ${SINCE_SAID[h.view.since]}` : "Not lent"]}
                  end={<em>Take back</em>}
                />
                <PhoneItem
                  title={h.accounts[0]?.name ?? "No account"}
                  lines={[h.accounts[0] ? `${h.accounts[0].address}` : "It uses no account of yours"]}
                  end={<em>Disconnect</em>}
                />
                <PhoneItem title={`Mute ${app.name}`} end={<FakeSwitch on={h.muted} />} />
                <PhoneItem
                  title="What it read as you"
                  lines={[`${count(h.reads)} reads`]}
                  end={<Icon name="chevronRight" size={16} />}
                />
                <small>What you lent to every app</small>
              </div>
            }
          >
            <div className="pg-phone__web">{app.name}'s own page</div>
          </Phone>
        )}
        {p.variant === "C" && (
          <Phone
            title="2. What you lent"
            note="You › What you lent: the same four sections, each a short list. The timeline is a row that pushes its own screen."
            bar="What you lent"
            back
          >
            <small className="pg-phone__lead">Views</small>
            {held
              .filter((x) => x.view)
              .slice(0, 2)
              .map((x) => (
                <PhoneItem
                  key={x.app.id}
                  lead={mark(x.app)}
                  title={x.app.name}
                  lines={[x.view ? `${LEVEL_SAID[x.view.level]} · ${SINCE_SAID[x.view.since]}` : ""]}
                  end={<em>Take back</em>}
                />
              ))}
            <small className="pg-phone__lead">Accounts</small>
            {held
              .flatMap((x) => x.accounts.map((a) => ({ x, a })))
              .slice(0, 2)
              .map(({ x, a }) => (
                <PhoneItem
                  key={`${x.app.id}${a.id}`}
                  title={a.name}
                  lines={[`Used by ${x.app.name}`]}
                  end={<em>Disconnect</em>}
                />
              ))}
            <small className="pg-phone__lead">Computers</small>
            <PhoneItem title="Ana's MacBook Air" lines={["Apps on · changed on the computer's page on the web"]} />
            <small className="pg-phone__lead">Notifications</small>
            {held.slice(0, 2).map((x) => (
              <PhoneItem key={x.app.id} lead={mark(x.app)} title={x.app.name} end={<FakeSwitch on={x.muted} />} />
            ))}
            <PhoneItem title="What apps read as you" end={<Icon name="chevronRight" size={16} />} />
          </Phone>
        )}

        <Phone
          title="3. Taking a view back"
          note="A sheet from the foot in every variant: what stops, what may remain, and the one button."
          bar={app.name}
          back
          foot={
            <div className="pg-phone__sheet">
              <b>Take back your view from {app.name}?</b>
              <span>It stops reading the workspace as you now.</span>
              <span>
                Copies of what it already read may remain where the app kept them, and its other users may still see
                them.
              </span>
              <Fake danger>Take back</Fake>
              <Fake>Cancel</Fake>
            </div>
          }
        >
          <PhoneItem
            title="Reads the workspace as you"
            lines={["While you use it · From now on · since 2 December"]}
            end={<em>Take back</em>}
          />
          <PhoneItem title="Google Calendar" lines={[ANA.email]} end={<em>Disconnect</em>} />
        </Phone>

        <Phone
          title="4. A channel's apps"
          note="The channel's details screen: Apps here over the members, each app with what it does there."
          bar="#front-desk"
          back
        >
          <small className="pg-phone__lead">Apps here · {apps.length}</small>
          {apps.map((a) => (
            <PhoneItem key={a.app.id} lead={mark(a.app)} title={a.app.name} lines={a.lines} />
          ))}
          <small className="pg-phone__lead">Members · {MEMBERS.length}</small>
          {MEMBERS.slice(0, 3).map((m) => (
            <PhoneItem key={m} lead={<Avatar name={m} size="sm" />} title={m} />
          ))}
        </Phone>

        <Phone
          title="5. Muting an app"
          note="A switch where what the app holds is listed, and the same Mute on a long press of the app's row."
          bar={app.name}
          back
        >
          <PhoneItem title={`Mute ${app.name}`} lines={[MUTE_WORDS]} end={<FakeSwitch on />} />
          <small className="pg-phone__lead">In the list of apps, on a long press</small>
          <div className="pg-phone__menu">
            <span>Open</span>
            <span data-on="">Unmute</span>
            <span>What it holds of yours</span>
          </div>
        </Phone>
      </div>
    </div>
  );
}

/** The phone shows something lent even when the bar says "being asked". */
const heldForPhone = (p: ReturnType<typeof useProto>): Held[] =>
  p.held.length
    ? p.held[0]?.view || p.held[0]?.accounts.length
      ? p.held
      : [whatsappOf("lent", p.ask.app), ...p.held.slice(1)]
    : [];

// ---------------------------------------------------------------------------------------------------------------
// The switcher and the root
// ---------------------------------------------------------------------------------------------------------------

/** The bar that flips between the variants. Fixed at the bottom, plainly not part of what is being judged. */
function Switcher() {
  const p = useProto();
  const v = VARIANTS.find((x) => x.key === p.variant) ?? VARIANTS[0];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el?.closest(
          "input, textarea, select, [contenteditable], [role=tablist], [role=menu], [role=toolbar], [role=radiogroup], [role=dialog], [role=listbox]",
        )
      )
        return;
      if (e.key === "ArrowLeft") proto.move(-1);
      if (e.key === "ArrowRight") proto.move(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const once =
    p.screen === "file" ||
    p.screen === "channel" ||
    p.screen === "computer" ||
    p.screen === "again" ||
    p.screen === "read";
  const steps = STEPS.filter((s) =>
    s.value === "second" ? p.variant === "B" : s.value === "page" ? p.variant === "C" : true,
  );
  const states = p.screen === "home" || p.screen === "app" || p.screen === "read" || p.screen === "channel";
  // A dialog on a phone is a sheet at the foot, where this bar sits: the bar steps aside while one is open.
  const under = Boolean(p.confirm) || p.screen === "file" || (p.screen === "ask" && p.variant === "B");
  // A picture without the bar: `bar=0` in the address. The arrow keys still flip the variant.
  if (!p.bar) return null;
  return (
    <>
      <div className="pg-gist">{once ? "Drawn once: the same in the three variants." : v?.gist}</div>
      <div className="pg-switch" data-under={under ? "" : undefined}>
        <span className="pg-switch__tag">PROTOTYPE</span>
        <button type="button" aria-label="Previous variant" onClick={() => proto.move(-1)}>
          ←
        </button>
        <span className="pg-switch__label">
          {v?.key} ({v?.name})
        </span>
        <button type="button" aria-label="Next variant" onClick={() => proto.move(1)}>
          →
        </button>
        <select aria-label="Screen" value={p.screen} onChange={(e) => proto.screen(e.target.value as Screen)}>
          {SCREENS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select aria-label="Data" value={p.data} onChange={(e) => proto.data(e.target.value as DataSet)}>
          {DATA_SETS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
        {p.screen === "ask" && (
          <select
            aria-label="Step"
            value={steps.some((s) => s.value === p.step) ? p.step : "start"}
            onChange={(e) => proto.step(e.target.value as Step)}
          >
            {steps.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        {states && (
          <select aria-label="State" value={p.person} onChange={(e) => proto.state(e.target.value as PersonState)}>
            {PERSON_STATES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        {(p.screen === "app" || (p.screen === "home" && p.variant !== "B")) && (
          <button
            type="button"
            aria-pressed={Boolean(p.confirm)}
            onClick={() => proto.confirm(p.confirm ? null : (p.main?.app.id ?? "whatsapp"))}
          >
            Taking back
          </button>
        )}
        {(p.screen === "ask" || p.screen === "app" || p.screen === "again") && (
          <button type="button" aria-pressed={p.manager} onClick={() => proto.as(p.manager ? "member" : "manager")}>
            Manages apps
          </button>
        )}
        {p.screen === "computer" && (
          <button type="button" aria-pressed={p.apps} onClick={() => proto.apps(!p.apps)}>
            Apps on
          </button>
        )}
        {p.screen === "file" && (
          <button type="button" aria-pressed={p.add} onClick={() => proto.add(!p.add)}>
            Adding
          </button>
        )}
      </div>
    </>
  );
}

function ScreenOf() {
  const p = useProto();
  if (p.screen === "ask") return p.variant === "A" ? <AskA /> : p.variant === "B" ? <AskB /> : <AskC />;
  if (p.screen === "home") return p.variant === "A" ? <HomeA /> : p.variant === "B" ? <HomeB /> : <HomeC />;
  if (p.screen === "app") return p.variant === "A" ? <AppA /> : p.variant === "B" ? <AppB /> : <HomeC one />;
  if (p.screen === "read") return <ReadScreen />;
  if (p.screen === "file") return <FileScreen />;
  if (p.screen === "channel") return <ChannelScreen />;
  if (p.screen === "computer") return <ComputerScreen />;
  if (p.screen === "again") return <AgainScreen />;
  return null;
}

/** Mounted once by the sidebar: everything the prototype draws, over the product's own page. */
export function ProtoGrantsRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (p.on) setPages(document.querySelector(".shell__pages"));
  }, [p.on]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(<ScreenOf />, pages)}
      <SidebarEntry />
      <TakeBack />
      {createPortal(
        <>
          {p.screen === "phone" && <Phones />}
          <Switcher />
        </>,
        document.body,
      )}
    </>
  );
}
