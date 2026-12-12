// PROTOTYPE, throwaway: never merged. How approving a workspace app's reach and managing apps look, in three variants,
// switchable with `?variant=A|B|C` on its own story (apps/web/stories/prototype/AppManage.stories.tsx).
//
//   A  A list to tick         one card lists every piece with a checkbox; an app is a page with tabs; go-live a dialog
//   B  One piece at a time    a short card, then a walk through each piece; an app is one long page; go-live a page
//   C  A card per piece       each piece its own card; an app is a panel beside its page; go-live a strip over the page
//
// Words are written here in English and nothing is saved: the question is how it reads, not how it is built.
import {
  AccessDialog,
  Alert,
  AppMark,
  ApprovalCard,
  Avatar,
  Button,
  Checkbox,
  Chip,
  CloseButton,
  CountChip,
  DayDivider,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  FactLine,
  FilterToggle,
  GroupHeading,
  Icon,
  type LineFact,
  List,
  ListRow,
  MenuItem,
  MenuSeparator,
  Message,
  MessageText,
  Meter,
  MoreMenu,
  Notice,
  PageHeader,
  SearchField,
  Segmented,
  Select,
  StepTrack,
  type StepTrackStep,
  Switch,
  TabPanel,
  Tabs,
  Toolbar,
} from "@agenteschat/ui";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
// The real inbox's own two columns (`.ib`): the request is drawn in them as an item would be.
import "../../pages/notifications.css";
import {
  APP_SETS,
  APP_TOOLS,
  type AppRow,
  type AppState,
  ASK_SETS,
  type Ask,
  type AskSet,
  appsOf,
  CLINIC,
  HALTED,
  HOOK,
  KINDS,
  type Kind,
  MANAGE_STATES,
  type ManageState,
  PEOPLE,
  type Piece,
  REACH,
  RUNS,
  SCHEDULES,
  summaryOf,
  TABLES,
  TOOL_WORDS,
  VERSIONS,
} from "./data";
import "./proto-manage.css";
import { choiceOf, proto, SCREENS, type Screen, type Tab, toolOf, useProto, VARIANTS } from "./store";

const ADA = <Avatar kind="agent" name="Ada" appearance={{ color: "violet", eyes: "happy" }} />;
const MARINA = <Avatar name="Marina Costa" />;
const things = (n: number) => (n === 1 ? "one thing" : `${n} things`);

const groupsOf = (pieces: Piece[]) => {
  const out: { group: string; pieces: Piece[] }[] = [];
  for (const piece of pieces) {
    const group = KINDS[piece.kind].group;
    const held = out.find((o) => o.group === group);
    if (held) held.pieces.push(piece);
    else out.push({ group, pieces: [piece] });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------
// A piece of Reach: its words, its choice, its tools. The same in every variant.
// ---------------------------------------------------------------------------------------------------------------

function PieceChoice({ piece, locked }: { piece: Piece; locked?: boolean }) {
  const p = useProto();
  const c = piece.choice;
  if (!c) return null;
  const value = choiceOf(p, piece);
  if (locked) return <span className="pm-said">{c.options.find((o) => o.value === value)?.label}</span>;
  return c.as === "segmented" ? (
    <Segmented size="sm" label={c.label} value={value} onValueChange={(v) => proto.choose(piece.id, v)} options={c.options} />
  ) : (
    <Select size="sm" aria-label={c.label} value={value} onValueChange={(v) => proto.choose(piece.id, v)} options={c.options} />
  );
}

const ASKING = [
  { value: "ask" as const, label: "Ask every time" },
  { value: "never" as const, label: "Never ask" },
];

/** Each tool: what kind it is in words, offered or not, and whether it asks before it runs. */
function PieceTools({ piece, locked }: { piece: Piece; locked?: boolean }) {
  const p = useProto();
  if (!piece.tools) return null;
  return (
    <ul className="pm-tools">
      {piece.tools.map((t) => {
        const key = `${piece.id}:${t.name}`;
        const s = toolOf(p, piece, t.name);
        return (
          <li key={t.name} className="pm-tool ac-actline">
            <span className="pm-tool__name">
              {!locked && (
                <Checkbox
                  id={`pm-${key}`}
                  checked={s.offered}
                  onCheckedChange={(offered) => proto.tool(key, { offered })}
                  aria-label={`Offer ${t.name}`}
                />
              )}
              <label htmlFor={`pm-${key}`}>
                <code className="ac-inlinecode">{t.name}</code> <span className="pm-tool__kind">{TOOL_WORDS[t.kind]}</span>
              </label>
            </span>
            {locked ? (
              <span className="pm-said">{ASKING.find((a) => a.value === s.ask)?.label}</span>
            ) : (
              <Segmented
                size="sm"
                label={`When ${t.name} runs`}
                value={s.ask}
                disabled={!s.offered}
                onValueChange={(ask) => proto.tool(key, { ask })}
                options={ASKING}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PieceMore({ piece, locked }: { piece: Piece; locked?: boolean }) {
  return (
    <>
      {piece.words && <p className="pm-words">{piece.words}</p>}
      {piece.warn && (
        <p className="pm-warn ac-iconline">
          <Icon name="alert" size={14} tone="warn" />
          <span>{piece.warn}</span>
        </p>
      )}
      <PieceTools piece={piece} locked={locked} />
    </>
  );
}

const Loud = () => (
  <Chip tone="waiting" icon="alert">
    Reaches anywhere
  </Chip>
);

// ---------------------------------------------------------------------------------------------------------------
// What every variant shares around a request: who asks, and what it becomes once decided or out of date
// ---------------------------------------------------------------------------------------------------------------

const whoOf = (ask: Ask) => (
  <>
    Version {ask.version} by <b>Ada</b> for Marina Costa
  </>
);
const titleOf = (ask: Ask) => `${ask.app.name} asks for ${things(ask.pieces.length)}`;
const markOf = (ask: Ask) => <AppMark color={ask.app.color} name={ask.app.name} size={20} />;

function Stale({ ask }: { ask: Ask }) {
  return (
    <ApprovalCard
      status="refused"
      avatar={markOf(ask)}
      who={whoOf(ask)}
      statusLabel="Out of date"
      title={`This request was for version ${ask.version}. Version ${ask.version + 1} asks for something else.`}
      actions={
        <Button size="sm" onClick={() => proto.ask("few")}>
          See the new request
        </Button>
      }
    />
  );
}

/** Decided: one line, with a way to take it back. */
function Decided({ ask, how, n, when = "now" }: { ask: Ask; how: "approved" | "later" | "asked"; n: number; when?: string }) {
  const undo = (
    <MoreMenu label={`Actions for ${ask.app.name}`}>
      {how === "approved" && <MenuItem icon="undo">Take it back</MenuItem>}
      <MenuItem icon="eye">See what it asked</MenuItem>
      <MenuSeparator />
      <MenuItem icon="replay" onSelect={() => proto.undo(ask.id)}>
        Show the request again
      </MenuItem>
    </MoreMenu>
  );
  if (how === "asked")
    return (
      <ApprovalCard
        compact
        status="waiting"
        avatar={markOf(ask)}
        who={
          <>
            <b>{ask.app.name}</b> asks for {things(n)}
          </>
        }
        statusLabel="Sent to Rafael Lima"
        actions={undo}
      />
    );
  return (
    <ApprovalCard
      compact
      status={how === "approved" ? "approved" : "refused"}
      avatar={markOf(ask)}
      who={
        how === "approved" ? (
          <>
            <b>{ask.app.name}</b> can now reach {n === 1 ? "one more thing" : `${n} more things`}
          </>
        ) : (
          <>
            <b>{ask.app.name}</b> asked for {things(n)}
          </>
        )
      }
      statusLabel={how === "approved" ? `Approved by Marina · ${when}` : `Not now, by Marina · ${when}`}
      title={how === "approved" ? summaryOf(ask.pieces.filter((x) => !x.loud)).join(" · ") : undefined}
      actions={undo}
    />
  );
}

const AskAdmin = ({ ask }: { ask: Ask }) => (
  <Button size="sm" variant="primary" onClick={() => proto.decide(ask.id, "asked", ask.pieces.length)}>
    Ask an admin
  </Button>
);

// ---------------------------------------------------------------------------------------------------------------
// Variant A: a list to tick
// ---------------------------------------------------------------------------------------------------------------

function TickRow({ ask, piece }: { ask: Ask; piece: Piece }) {
  const p = useProto();
  const on = !p.off[piece.id];
  const lone = ask.pieces.length === 1;
  const id = `pm-tick-${ask.id}-${piece.id}`;
  return (
    <li className="pm-piece" data-off={!on || undefined} data-ctl={piece.choice ? "" : undefined}>
      <span className="pm-piece__box">
        {p.holder && !lone ? (
          <Checkbox id={id} checked={on} onCheckedChange={(v) => proto.tick(piece.id, v)} />
        ) : (
          <Icon name={KINDS[piece.kind].icon} size={16} tone="muted" />
        )}
      </span>
      <div className="pm-piece__text">
        <div className="pm-piece__line ac-actline">
          <label htmlFor={id} className="pm-piece__title">
            {piece.title} {piece.loud && <Loud />}
          </label>
          {piece.choice && <PieceChoice piece={piece} locked={!p.holder} />}
        </div>
        <PieceMore piece={piece} locked={!p.holder} />
      </div>
    </li>
  );
}

function RequestA({ ask, wide }: { ask: Ask; wide?: boolean }) {
  const p = useProto();
  const n = ask.pieces.length;
  const ticked = ask.pieces.filter((x) => !p.off[x.id]).length;
  const long = n > 6;
  const buttons = p.holder ? (
    <>
      <Button size="sm" variant="primary" disabled={ticked === 0} onClick={() => proto.decide(ask.id, "approved", ticked)}>
        {n === 1 ? "Approve" : `Approve ${ticked}`}
      </Button>
      <Button size="sm" onClick={() => proto.decide(ask.id, "later", n)}>
        Not now
      </Button>
    </>
  ) : (
    <AskAdmin ask={ask} />
  );
  const more = (
    <MoreMenu label={`More about ${ask.app.name}`}>
      <MenuItem icon="code">Read version {ask.version}'s source</MenuItem>
      <MenuItem icon="agent">Ask Ada why</MenuItem>
    </MoreMenu>
  );
  return (
    <ApprovalCard
      className="pm-req"
      wide={wide}
      status="waiting"
      avatar={markOf(ask)}
      who={whoOf(ask)}
      statusLabel={p.holder ? "Waiting for you" : "Waiting for an admin"}
      title={titleOf(ask)}
      action={
        <div className="pm-req__body">
          <p className="pm-why">{ask.why}</p>
          {long ? (
            groupsOf(ask.pieces).map((g) => {
              const all = g.pieces.every((x) => !p.off[x.id]);
              return (
                <div key={g.group} className="pm-group">
                  <GroupHeading
                    level={4}
                    title={g.group}
                    count={g.pieces.length}
                    aside={
                      p.holder &&
                      g.pieces.length > 1 && (
                        <Button variant="link" onClick={() => proto.tickMany(g.pieces, !all)}>
                          {all ? "Untick all" : "Tick all"}
                        </Button>
                      )
                    }
                  />
                  <ul className="pm-pieces">
                    {g.pieces.map((piece) => (
                      <TickRow key={piece.id} ask={ask} piece={piece} />
                    ))}
                  </ul>
                </div>
              );
            })
          ) : (
            <ul className="pm-pieces">
              {ask.pieces.map((piece) => (
                <TickRow key={piece.id} ask={ask} piece={piece} />
              ))}
            </ul>
          )}
          {/* A long list keeps its buttons in sight: they ride the foot of the card while it scrolls. */}
          {long && (
            <div className="pm-stick ac-acts">
              {buttons}
              {p.holder && (
                <span className="pm-stick__note">
                  {ticked} of {n} ticked
                </span>
              )}
            </div>
          )}
        </div>
      }
      actions={long ? undefined : buttons}
      more={long ? undefined : more}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Variant B: one piece at a time
// ---------------------------------------------------------------------------------------------------------------

function RequestB({ ask, wide }: { ask: Ask; wide?: boolean }) {
  const p = useProto();
  const n = ask.pieces.length;
  const facts: LineFact[] = (Object.keys(KINDS) as Kind[]).flatMap((kind) => {
    const of = ask.pieces.filter((x) => x.kind === kind);
    const count = kind === "tools" ? of.reduce((sum, x) => sum + (x.tools?.length ?? 0), 0) : of.length;
    return count ? [{ key: kind, icon: KINDS[kind].icon, text: `${count} ${count === 1 ? KINDS[kind].one : KINDS[kind].many}` }] : [];
  });
  if (ask.pieces.some((x) => x.loud)) facts.push({ key: "loud", icon: "alert", text: "One reaches any public site", tone: "warn" });
  return (
    <ApprovalCard
      className="pm-req"
      wide={wide}
      status="waiting"
      avatar={markOf(ask)}
      who={whoOf(ask)}
      statusLabel={p.holder ? "Waiting for you" : "Waiting for an admin"}
      title={titleOf(ask)}
      action={
        <div className="pm-req__body">
          <p className="pm-why">{ask.why}</p>
          <FactLine facts={facts} />
        </div>
      }
      actions={
        p.holder ? (
          <>
            <Button size="sm" variant="primary" onClick={() => proto.review({ ask: ask.id, step: 0 })}>
              Review
            </Button>
            <Button size="sm" onClick={() => proto.decide(ask.id, "later", n)}>
              Not now
            </Button>
          </>
        ) : (
          <>
            <AskAdmin ask={ask} />
            <Button size="sm" onClick={() => proto.review({ ask: ask.id, step: 0 })}>
              See what it asks
            </Button>
          </>
        )
      }
    />
  );
}

/** The walk: one piece a step, its full words and its choice, then a recap that approves what was allowed. */
function Review() {
  const p = useProto();
  const ask = p.asks.find((a) => a.id === p.review?.ask);
  if (!ask || !p.review) return null;
  const n = ask.pieces.length;
  const step = Math.min(p.review.step, n);
  const piece = ask.pieces[step];
  const allowed = ask.pieces.filter((x) => !p.off[x.id]);
  const go = (to: number) => proto.review({ ask: ask.id, step: Math.max(0, Math.min(n, to)) });
  // The kit's track folds its middle past eight nodes, which would hide the very step being read: past seven pieces
  // the track shows the six around the current one, and the line under it says "9 of 20".
  const SEEN = 6;
  const from = n > SEEN + 1 ? Math.max(0, Math.min(n - SEEN, step - 2)) : 0;
  const to = n > SEEN + 1 ? from + SEEN : n;
  const steps: StepTrackStep[] = [
    ...ask.pieces
      .map((x, i): StepTrackStep => ({
        key: x.id,
        icon: KINDS[x.kind].icon,
        label: `${i + 1} of ${n} · ${KINDS[x.kind].group}`,
        state: i === step ? "now" : i < step && !p.off[x.id] ? "done" : undefined,
      }))
      .slice(from, to),
    { key: "recap", icon: "checks", label: "Recap", state: step === n ? "now" : undefined },
  ];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && proto.review(null)}
      title={titleOf(ask)}
      leading={<AppMark color={ask.app.color} name={ask.app.name} size={28} />}
    >
      <DialogBody className="pm-review">
        <StepTrack steps={steps} max={8} more={(count) => `${count} more pieces`} />
        {piece ? (
          <div className="pm-step">
            <h3 className="pm-step__title">
              {piece.title} {piece.loud && <Loud />}
            </h3>
            {piece.words && <p className="pm-step__words">{piece.words}</p>}
            {piece.warn && (
              <Alert tone="neutral" icon="alert" iconTone="warn">
                {piece.warn}
              </Alert>
            )}
            {piece.choice && (
              <div className="pm-step__choice">
                <span className="pm-label">{piece.choice.label}</span>
                <PieceChoice piece={piece} locked={!p.holder} />
              </div>
            )}
            <PieceTools piece={piece} locked={!p.holder} />
          </div>
        ) : (
          <div className="pm-step">
            <h3 className="pm-step__title">
              {allowed.length === n ? `All ${n} allowed` : `${allowed.length} of ${n} allowed`}
            </h3>
            <ul className="pm-recap">
              {ask.pieces.map((x, i) => (
                <li key={x.id} className="pm-recap__row ac-actline" data-off={p.off[x.id] || undefined}>
                  <span className="pm-recap__what ac-iconline">
                    <Icon name={p.off[x.id] ? "dash" : "check"} size={16} tone={p.off[x.id] ? "muted" : "ok"} />
                    <span>
                      {x.title}
                      {x.choice && !p.off[x.id] && <span className="pm-said"> · {x.choice.options.find((o) => o.value === choiceOf(p, x))?.label}</span>}
                    </span>
                  </span>
                  <span className="pm-recap__end">
                    <span className="pm-said">{p.off[x.id] ? "Skipped" : "Allowed"}</span>
                    {p.holder && (
                      <Button variant="link" onClick={() => go(i)}>
                        Change
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogBody>
      <DialogFooter
        note={
          piece && n > 6 ? (
            <Button variant="link" onClick={() => go(n)}>
              Go to the recap
            </Button>
          ) : undefined
        }
      >
        {step > 0 && (
          <Button variant="ghost" onClick={() => go(step - 1)}>
            Back
          </Button>
        )}
        {!p.holder ? (
          <Button variant="primary" onClick={() => (piece ? go(step + 1) : proto.review(null))}>
            {piece ? "Next" : "Close"}
          </Button>
        ) : piece ? (
          <>
            <Button
              onClick={() => {
                proto.tick(piece.id, false);
                go(step + 1);
              }}
            >
              Skip
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                proto.tick(piece.id, true);
                go(step + 1);
              }}
            >
              Allow
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => proto.decide(ask.id, "later", n)}>Not now</Button>
            <Button variant="primary" disabled={allowed.length === 0} onClick={() => proto.decide(ask.id, "approved", allowed.length)}>
              {allowed.length === n ? `Approve all ${n}` : `Approve ${allowed.length} of ${n}`}
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Variant C: a card per piece
// ---------------------------------------------------------------------------------------------------------------

const IN_SIGHT = 3;

function RequestC({ ask }: { ask: Ask }) {
  const p = useProto();
  const n = ask.pieces.length;
  // What reaches anywhere leads, so it is never behind "17 more".
  const order = [...ask.pieces.filter((x) => x.loud), ...ask.pieces.filter((x) => !x.loud)];
  const waiting = order.filter((x) => !p.allowed[x.id] && !p.aside[x.id]);
  const shown = p.all[ask.id] ? order : order.slice(0, IN_SIGHT);
  const hidden = order.length - shown.length;
  const approveAll = () => {
    for (const x of waiting) if (!x.loud) proto.allow(x.id);
  };
  const loudWaits = waiting.some((x) => x.loud);
  return (
    <div className="pm-cards">
      <p className="pm-cards__head">
        {markOf(ask)}
        <span>
          <b>{ask.app.name}</b> asks for {things(n)}. {ask.why}
        </span>
      </p>
      {shown.map((piece) => {
        const kind = KINDS[piece.kind];
        if (p.allowed[piece.id] || p.aside[piece.id])
          return (
            <ApprovalCard
              key={piece.id}
              compact
              status={p.allowed[piece.id] ? "approved" : "refused"}
              who={piece.title}
              statusLabel={p.allowed[piece.id] ? "Allowed" : "Not now"}
            />
          );
        return (
          <ApprovalCard
            key={piece.id}
            status="waiting"
            who={
              <span className="ac-iconline">
                <Icon name={kind.icon} size={14} />
                <span>{kind.group}</span>
              </span>
            }
            statusLabel={piece.loud ? "Reaches anywhere" : undefined}
            title={piece.title}
            action={
              (piece.words || piece.warn || piece.choice || piece.tools) && (
                <div className="pm-req__body">
                  <PieceMore piece={piece} locked={!p.holder} />
                  {piece.choice && (
                    <div className="pm-step__choice">
                      <span className="pm-label">{piece.choice.label}</span>
                      <PieceChoice piece={piece} locked={!p.holder} />
                    </div>
                  )}
                </div>
              )
            }
            actions={
              p.holder && (
                <>
                  <Button size="sm" onClick={() => proto.allow(piece.id)}>
                    Approve
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => proto.setAside(piece.id)}>
                    Not now
                  </Button>
                </>
              )
            }
          />
        );
      })}
      {hidden > 0 && (
        <Button size="sm" variant="ghost" className="pm-cards__more" onClick={() => proto.showAll(ask.id)}>
          {hidden} more
          <Icon name="chevronDown" size={14} />
        </Button>
      )}
      {n > 1 && (
        <div className="pm-bulk ac-actline">
          <span className="pm-bulk__n">
            {waiting.length} waiting{loudWaits && waiting.length > 1 ? ". Approve all leaves out the one that reaches anywhere." : ""}
          </span>
          {p.holder ? (
            <span className="ac-acts">
              <Button size="sm" variant="primary" disabled={waiting.every((x) => x.loud)} onClick={approveAll}>
                Approve all
              </Button>
              <Button size="sm" onClick={() => proto.decide(ask.id, "later", n)}>
                Not now for all
              </Button>
            </span>
          ) : (
            <AskAdmin ask={ask} />
          )}
        </div>
      )}
      {n === 1 && !p.holder && (
        <div className="pm-bulk">
          <AskAdmin ask={ask} />
        </div>
      )}
    </div>
  );
}

/** A request in the current variant, or what it became. */
function Request({ ask, wide }: { ask: Ask; wide?: boolean }) {
  const p = useProto();
  const done = p.decided[ask.id];
  if (p.ask === "stale") return <Stale ask={ask} />;
  if (p.ask === "done") return <Decided ask={ask} how="approved" n={ask.pieces.length} when="2 min ago" />;
  if (done) return <Decided ask={ask} how={done.how} n={done.n} />;
  if (p.variant === "A") return <RequestA ask={ask} wide={wide} />;
  if (p.variant === "B") return <RequestB ask={ask} wide={wide} />;
  return <RequestC ask={ask} />;
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: the conversation where the app was built
// ---------------------------------------------------------------------------------------------------------------

function ChatScreen() {
  const p = useProto();
  return (
    <section className="pm-page pm-chat" aria-label="Conversation with Ada">
      <header className="pm-chat__head">
        {ADA}
        <b>Ada</b>
        <span className="muted small">Agent</span>
      </header>
      <div className="pm-chat__scroll">
        <div className="pm-chat__col">
          <DayDivider>Today</DayDivider>
          <Message own avatar={MARINA} author="Marina Costa" time="9:08 AM">
            <MessageText>Ada, can the clinic inbox answer patients on WhatsApp too? They keep writing to the front desk number.</MessageText>
          </Message>
          <Message agent avatar={ADA} author="Ada" time="9:12 AM">
            <MessageText>
              Yes. I built version {p.asks[0]?.version ?? 8} with a WhatsApp inbox. Before it goes live the app needs to reach a few things it
              could not reach before.
            </MessageText>
          </Message>
          <Message agent grouped stacked author="Ada" time="9:12 AM" gutterTime="9:12">
            {p.asks.map((ask) => (
              <Request key={ask.id} ask={ask} />
            ))}
          </Message>
        </div>
      </div>
      <div className="pm-chat__foot">
        <div className="pm-chat__field">Message Ada</div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: the inbox of a holder who was asked
// ---------------------------------------------------------------------------------------------------------------

const INBOX_ROWS = [
  { id: "r2", who: "Atlas", what: "finished Monthly report", sub: "The file is in Drive", when: "8:40 AM", agent: true },
  { id: "r3", who: "Tiago Nunes", what: "mentioned you in #front-desk", sub: "Can you check the printer order?", when: "Yesterday", agent: false },
  { id: "r4", who: "Ada", what: "asks before sending an email", sub: "To supplier@example.com", when: "Yesterday", agent: true },
];

function InboxScreen() {
  const p = useProto();
  const ask = p.asks[0];
  if (!ask) return null;
  return (
    <section className="pm-page" aria-label="Inbox">
      <div className="nt ib ib--open">
        <aside className="ib-list" aria-label="Inbox">
          <PageHeader className="ib-head" title="Inbox" count="2 unread" />
          <div className="ib-group">
            <GroupHeading title="Today" level={3} />
            <button type="button" className="ib-row is-on is-unread">
              <span className="ib-row__face">
                <Avatar kind="agent" name="Ada" size="sm" appearance={{ color: "violet", eyes: "happy" }} state="waiting" />
              </span>
              <span className="ib-row__text">
                <span className="ib-row__line nt-what">
                  <b>Ada</b> asks for {ask.app.name}
                </span>
                <span className="ib-row__sub">To reach {things(ask.pieces.length)}</span>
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
        <section className="ib-read" aria-label={titleOf(ask)}>
          <div className="ib-read__in">
            <header className="ib-read__top">
              <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" className="ib-read__back" aria-label="Back" />
              <span className="ib-read__face">
                <Avatar kind="agent" name="Ada" size="lg" framed={false} appearance={{ color: "violet", eyes: "happy" }} state="waiting" />
              </span>
              <MoreMenu label="Actions for this item">
                <MenuItem icon="message">Open the conversation</MenuItem>
                <MenuItem icon="archive">Archive</MenuItem>
              </MoreMenu>
            </header>
            <div className="ib-item">
              <p className="ib-read__who">Ada · in a conversation with Marina Costa</p>
              <h2 className="ib-read__title">Ada asks you to approve what {ask.app.name} may reach</h2>
              <p className="ib-read__say">Marina Costa cannot approve this. You can, because you manage apps.</p>
              <div className="pm-inbox__req">
                <Request ask={ask} wide />
              </div>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: every app, for those who manage them
// ---------------------------------------------------------------------------------------------------------------

const STATE_CHIP: Record<AppState, ReactNode> = {
  live: (
    <Chip tone="done" icon="check">
      Live
    </Chip>
  ),
  draft: <Chip icon="eyeOff">Draft, owner only</Chip>,
  paused: (
    <Chip tone="waiting" icon="pause">
      Paused
    </Chip>
  ),
  archived: <Chip icon="archive">Archived</Chip>,
};

type Filter = "all" | "live" | "paused" | "draft";

function AppsScreen() {
  const p = useProto();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [archived, setArchived] = useState(false);
  const all = appsOf(p.apps);
  const open = all.filter((a) => a.state !== "archived");
  const shown = (archived ? all.filter((a) => a.state === "archived") : open)
    .filter((a) => archived || filter === "all" || a.state === filter)
    .filter((a) => `${a.name} ${a.owner}`.toLowerCase().includes(q.trim().toLowerCase()));
  const count = (s: AppState) => all.filter((a) => a.state === s).length;
  return (
    <section className="pm-page pm-scroll" aria-label="Apps">
      <div className="page page--mid">
        <PageHeader title="Apps" meta="What this workspace's agents built, and what each may reach." />
        <Toolbar
          label="Filters"
          search={<SearchField placeholder="Find an app or an owner" aria-label="Find an app or an owner" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} clearLabel="Clear" />}
        >
          <Segmented
            size="sm"
            label="State"
            value={filter}
            disabled={archived}
            onValueChange={setFilter}
            options={[
              { value: "all", label: "All", hint: open.length },
              { value: "live", label: "Live", hint: count("live") },
              { value: "paused", label: "Paused", hint: count("paused") },
              { value: "draft", label: "Draft", hint: count("draft") },
            ]}
          />
          <FilterToggle pressed={archived} onPressedChange={setArchived} icon="archive" count={count("archived")}>
            Archived
          </FilterToggle>
        </Toolbar>
        <div className="pm-ctr">
          {shown.length === 0 ? (
            <p className="pm-none">No app matches.</p>
          ) : (
            <List aria-label="Apps">
              {shown.map((a) => (
                <AppListRow key={a.id} app={a} />
              ))}
            </List>
          )}
        </div>
      </div>
    </section>
  );
}

function AppListRow({ app }: { app: AppRow }) {
  return (
    <div className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
      <span className="ac-mediarow__face">
        <AppMark color={app.color} name={app.name} size={24} />
      </span>
      <span className="ac-mediarow__head">
        <Button variant="link" wrap className="pm-row__name" onClick={() => proto.screen("app")}>
          {app.name}
        </Button>
        {STATE_CHIP[app.state]}
      </span>
      <span className="ac-mediarow__end">
        <MoreMenu label={`Actions for ${app.name}`}>
          <MenuItem icon="settings" onSelect={() => proto.screen("app")}>
            Manage
          </MenuItem>
          {app.state === "paused" ? <MenuItem icon="play">Resume</MenuItem> : <MenuItem icon="pause">Pause</MenuItem>}
          {app.state === "archived" ? <MenuItem icon="unarchive">Restore</MenuItem> : <MenuItem icon="archive">Archive</MenuItem>}
          <MenuItem icon="undo">Take reach back</MenuItem>
          <MenuItem icon="download">Export</MenuItem>
        </MoreMenu>
      </span>
      <span className="ac-mediarow__body small muted">
        <span>
          {app.owner} · Version {app.version} · {app.reach}
        </span>
        {app.why && (
          <span className="pm-flag ac-iconline">
            <Icon name="pause" size={14} tone="warn" />
            <span>{app.why}</span>
          </span>
        )}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: one app, managed. The sections are the same in every variant. What holds them differs.
// ---------------------------------------------------------------------------------------------------------------

/** A bordered list on a page, bare rows inside a fold. */
function Rows({ flat, label, children }: { flat?: boolean; label: string; children: ReactNode }) {
  return (
    <div className="pm-ctr">
      {flat ? (
        <div className="pm-flat">{children}</div>
      ) : (
        <List aria-label={label}>{children}</List>
      )}
    </div>
  );
}

function ReachRows({ flat }: { flat?: boolean }) {
  const [taken, setTaken] = useState<Record<string, boolean>>({});
  return (
    <Rows flat={flat} label="Reach">
      {REACH.map((r) => (
        <div key={r.id} className="ac-list__row ac-mediarow ac-mediarow--row pm-row" data-taken={taken[r.id] || undefined}>
          <span className="ac-mediarow__face">
            <Icon name={KINDS[r.kind].icon} size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">{r.title}</span>
          <span className="ac-mediarow__end ac-mediarow__end--wrap">
            {taken[r.id] ? (
              <>
                <span className="small muted">Taken back</span>
                <Button variant="link" onClick={() => setTaken({ ...taken, [r.id]: false })}>
                  Undo
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setTaken({ ...taken, [r.id]: true })}>
                Take back
              </Button>
            )}
          </span>
          <span className="ac-mediarow__body small muted">
            {r.words && <span>{r.words}</span>}
            {r.unused && (
              <span className="pm-flag ac-iconline">
                <Icon name="info" size={14} tone="warn" />
                <span>The live version no longer uses this</span>
              </span>
            )}
          </span>
        </div>
      ))}
    </Rows>
  );
}

function ToolRows({ flat }: { flat?: boolean }) {
  const [tools, setTools] = useState(APP_TOOLS);
  const change = (name: string, next: Partial<(typeof APP_TOOLS)[number]>) => setTools(tools.map((t) => (t.name === name ? { ...t, ...next } : t)));
  return (
    <Rows flat={flat} label="Tools for agents">
      {tools.map((t) => (
        <div key={t.name} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
          <span className="ac-mediarow__face">
            <Icon name="plug" size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">
            <code className="ac-inlinecode">{t.name}</code>
            <span className="ac-mediarow__meta">{TOOL_WORDS[t.kind]}</span>
          </span>
          <span className="ac-mediarow__end ac-mediarow__end--wrap">
            <Select
              size="sm"
              aria-label={`When ${t.name} runs`}
              value={t.ask}
              disabled={!t.offered}
              onValueChange={(ask) => change(t.name, { ask })}
              options={ASKING}
              align="end"
            />
            <label className="pm-offer">
              <span>Offered</span>
              <Switch checked={t.offered} onCheckedChange={(offered) => change(t.name, { offered })} />
            </label>
          </span>
        </div>
      ))}
    </Rows>
  );
}

type Level = "use" | "edit";
const LEVELS = [
  { value: "use" as const, label: "Use" },
  { value: "edit" as const, label: "Edit" },
];

function AccessRows({ flat }: { flat?: boolean }) {
  const [open, setOpen] = useState(false);
  const [levels, setLevels] = useState<Record<string, Level>>({ marina: "edit", front: "use" });
  const [everyone, setEveryone] = useState<"none" | Level>("none");
  return (
    <>
      <Rows flat={flat} label="Who can use it">
        <div className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
          <span className="ac-mediarow__face">
            <Icon name="audiencePeople" size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">Front desk can use it</span>
          <span className="ac-mediarow__end ac-mediarow__end--wrap">
            <Button size="sm" onClick={() => setOpen(true)}>
              Change
            </Button>
          </span>
          <span className="ac-mediarow__body small muted">Marina Costa can edit it. Nobody else sees it.</span>
        </div>
      </Rows>
      {open && (
        <AccessDialog<"none" | Level>
          title="Who can use Clinic inbox"
          description="Use opens its pages and lets a person's agents call its tools. Edit also changes it and makes versions live."
          base={[
            {
              id: "everyone",
              name: "Everyone in the workspace",
              detail: "18 people",
              lead: <Icon name="audienceEveryone" />,
              level: everyone,
              levels: [{ value: "none", label: "No access" }, ...LEVELS],
              onChange: setEveryone,
            },
          ]}
          subjects={PEOPLE.map((s) => ({ ...s, lead: s.group === "Roles" ? <Icon name="members" /> : <Avatar name={s.name} size="sm" /> }))}
          levelOf={(s) => levels[s.id]}
          levelsFor={() => LEVELS}
          onLevelChange={(s, level) => {
            const next = { ...levels };
            if (level === null || level === "none") delete next[s.id];
            else next[s.id] = level;
            setLevels(next);
          }}
          labels={{
            add: "Add a person or a role",
            addList: "People and roles",
            addSearch: "Find a person or a role",
            noResults: "Nobody with that name",
            removeOf: (name) => `Remove ${name}`,
            levelOf: (name) => `What ${name} can do`,
            close: "Close",
            cancel: "Cancel",
            save: "Save",
          }}
          onSave={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function VersionRows({ flat }: { flat?: boolean }) {
  return (
    <Rows flat={flat} label="Versions">
      {VERSIONS.map((v) => (
        <div key={v.n} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
          <span className="ac-mediarow__face">
            <Icon name="layers" size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">
            <b>Version {v.n}</b>
            {v.live ? (
              <Chip tone="done" icon="check">
                Live
              </Chip>
            ) : (
              v.n === 8 && <Chip>Built, not live</Chip>
            )}
          </span>
          <span className="ac-mediarow__end ac-mediarow__end--wrap ac-acts">
            <Button variant="link">Read source</Button>
            {!v.live && (
              <Button size="sm" onClick={() => proto.screen("golive")}>
                Make live
              </Button>
            )}
          </span>
          <span className="ac-mediarow__body small muted">
            <span>{v.note}</span>
            <span>
              {v.by} · {v.when}
            </span>
          </span>
        </div>
      ))}
    </Rows>
  );
}

/** Counts by state, never a list of every execution. The halted ones are the only ones that need a person. */
function ActivityRows({ flat }: { flat?: boolean }) {
  const [retried, setRetried] = useState<Record<string, boolean>>({});
  return (
    <div className="pm-stack">
      <dl className="pm-stats">
        {RUNS.map((r) => (
          <div key={r.key} className="pm-stat" data-state={r.key}>
            <dd>{r.n.toLocaleString("en-US")}</dd>
            <dt>{r.label}</dt>
          </div>
        ))}
      </dl>
      <Rows flat={flat} label="Halted executions">
        {HALTED.map((h) => (
          <div key={h.id} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
            <span className="ac-mediarow__face">
              <Icon name={retried[h.id] ? "refresh" : "alert"} size={16} tone={retried[h.id] ? "muted" : "danger"} />
            </span>
            <span className="ac-mediarow__head">{h.what}</span>
            <span className="ac-mediarow__end ac-mediarow__end--wrap">
              {retried[h.id] ? (
                <span className="small muted">Running again</span>
              ) : (
                <Button size="sm" onClick={() => setRetried({ ...retried, [h.id]: true })}>
                  Retry
                </Button>
              )}
            </span>
            <span className="ac-mediarow__body small muted">
              Halted {h.when.toLowerCase()}. {h.why}
            </span>
          </div>
        ))}
      </Rows>
    </div>
  );
}

function ScheduleRows({ flat }: { flat?: boolean }) {
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(SCHEDULES.map((s) => [s.id, s.on])));
  return (
    <Rows flat={flat} label="Schedules and webhooks">
      {SCHEDULES.map((s) => (
        <div key={s.id} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
          <span className="ac-mediarow__face">
            <Icon name="clock" size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">
            {s.what}
            <span className="ac-mediarow__meta">{s.when}</span>
          </span>
          <span className="ac-mediarow__end">
            <Switch checked={!!on[s.id]} onCheckedChange={(v) => setOn({ ...on, [s.id]: v })} aria-label={`${s.what}, on`} />
          </span>
          <span className="ac-mediarow__body small muted">
            {s.stopped && !on[s.id] ? (
              <span className="pm-flag ac-iconline">
                <Icon name="alert" size={14} tone="warn" />
                <span>{s.next}</span>
              </span>
            ) : (
              <span>{s.stopped ? "Next in 5 minutes" : on[s.id] ? s.next : "Off"}</span>
            )}
          </span>
        </div>
      ))}
      <div className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
        <span className="ac-mediarow__face">
          <Icon name="bolt" size={16} tone="muted" />
        </span>
        <span className="ac-mediarow__head">
          {HOOK.what}
          <Chip icon="shield">Signed</Chip>
        </span>
        <span className="ac-mediarow__end ac-mediarow__end--wrap">
          <Button size="sm">Show calls</Button>
        </span>
        <span className="ac-mediarow__body small muted">
          <code className="pm-address">{HOOK.address}</code>
        </span>
      </div>
    </Rows>
  );
}

function DataRows({ flat, full }: { flat?: boolean; full?: boolean }) {
  return (
    <div className="pm-stack">
      <div className="pm-size">
        <Meter value={full ? 104 : 45} max={100} label="Size" />
        <span className="small muted">{full ? "104 MB of 100 MB. New writes are refused." : "45 MB of 100 MB"}</span>
      </div>
      <Rows flat={flat} label="Tables">
        {TABLES.map((t) => (
          <div key={t.name} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
            <span className="ac-mediarow__face">
              <Icon name="table" size={16} tone="muted" />
            </span>
            <span className="ac-mediarow__head">
              <code className="ac-inlinecode">{t.name}</code>
            </span>
            <span className="ac-mediarow__end pm-figure">
              {t.rows} rows · {t.size}
            </span>
          </div>
        ))}
      </Rows>
      <p className="page__note">Only names and sizes show here, never the rows.</p>
    </div>
  );
}

const DownloadAll = () => (
  <Button size="sm" icon="download">
    Download all tables
  </Button>
);

/** The app's state, said once over everything else, with its way out. */
function StateBanner({ state }: { state: ManageState }) {
  if (state === "paused")
    return (
      <Notice tone="warn" icon="pause" title="Paused by Rafael Lima." action={<Button size="sm">Resume</Button>}>
        Its browser kept failing on the portal. Its pages, tools and schedules are stopped.
      </Notice>
    );
  if (state === "archived")
    return (
      <Notice icon="archive" title="Archived by Marina Costa on 2 December." action={<Button size="sm">Restore</Button>}>
        Nothing runs and nobody sees it. Its data is kept.
      </Notice>
    );
  if (state === "nobrowser")
    return (
      <Notice tone="warn" icon="computer" title="Waiting for its browser." action={<Button size="sm">Choose another computer</Button>}>
        The computer Office server is offline.
      </Notice>
    );
  if (state === "full")
    return (
      <Notice tone="danger" icon="database" title="Over its size limit." action={<DownloadAll />}>
        New writes are refused.
      </Notice>
    );
  return null;
}

const chipOf = (state: ManageState) =>
  state === "paused" ? STATE_CHIP.paused : state === "archived" ? STATE_CHIP.archived : STATE_CHIP.live;

function AppActions({ state, small }: { state: ManageState; small?: boolean }) {
  return (
    <>
      {state !== "archived" && <Button size={small ? "sm" : undefined}>{state === "paused" ? "Resume" : "Pause"}</Button>}
      <MoreMenu label="Actions for Clinic inbox" plain={!small}>
        <MenuItem icon="archive">{state === "archived" ? "Restore" : "Archive"}</MenuItem>
        <MenuItem icon="download">Export</MenuItem>
        <MenuSeparator />
        <MenuItem icon="trash" danger>
          Delete
        </MenuItem>
      </MoreMenu>
    </>
  );
}

const APP_FACTS: LineFact[] = [
  { key: "owner", icon: "person", text: "Owner Marina Costa" },
  { key: "version", icon: "layers", text: "Version 7 is live" },
  { key: "by", icon: "agent", text: "Built by Ada" },
];

function AppHeader({ state, back }: { state: ManageState; back?: boolean }) {
  return (
    <PageHeader
      className="pm-apphead"
      lead={
        <span className="pm-apphead__lead">
          {back && <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Every app" onClick={() => proto.screen("apps")} />}
          <AppMark color={CLINIC.color} name={CLINIC.name} size={28} />
        </span>
      }
      title={CLINIC.name}
      count={chipOf(state)}
      meta={<FactLine facts={APP_FACTS} />}
      actions={<AppActions state={state} />}
    />
  );
}

const TABS: { value: Tab; label: string; count?: number }[] = [
  { value: "reach", label: "Reach", count: REACH.length },
  { value: "tools", label: "Tools", count: APP_TOOLS.length },
  { value: "versions", label: "Versions", count: VERSIONS.length },
  { value: "activity", label: "Activity" },
  { value: "data", label: "Data" },
];

/** A: a page with tabs. One thing in sight at a time. */
function AppA() {
  const p = useProto();
  const full = p.state === "full";
  return (
    <section className="pm-page pm-scroll" aria-label="Clinic inbox">
      <div className="page page--mid">
        <AppHeader state={p.state} back />
        <StateBanner state={p.state} />
        <Tabs label="Manage Clinic inbox" value={p.tab} onValueChange={proto.tab} items={TABS}>
          <TabPanel value="reach">
            <div className="pm-secs">
              <Sec title="What it may reach" count={REACH.length}>
                <ReachRows />
              </Sec>
              <Sec title="Who can use it">
                <AccessRows />
              </Sec>
            </div>
          </TabPanel>
          <TabPanel value="tools">
            <div className="pm-secs">
              <Sec title="Tools for agents" count={APP_TOOLS.length}>
                <ToolRows />
              </Sec>
            </div>
          </TabPanel>
          <TabPanel value="versions">
            <div className="pm-secs">
              <Sec title="Versions" count={VERSIONS.length}>
                <VersionRows />
              </Sec>
            </div>
          </TabPanel>
          <TabPanel value="activity">
            <div className="pm-secs">
              <Sec title="Activity">
                <ActivityRows />
              </Sec>
              <Sec title="Schedules and webhooks">
                <ScheduleRows />
              </Sec>
            </div>
          </TabPanel>
          <TabPanel value="data">
            <div className="pm-secs">
              <Sec title="Data" aside={<DownloadAll />}>
                <DataRows full={full} />
              </Sec>
            </div>
          </TabPanel>
        </Tabs>
      </div>
    </section>
  );
}

function Sec({ id, title, count, aside, children }: { id?: string; title: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="pm-sec" id={id} aria-label={title}>
      <GroupHeading title={title} count={count} aside={aside} />
      {children}
    </section>
  );
}

const ANCHORS = [
  { id: "pm-reach", label: "Reach", n: REACH.length },
  { id: "pm-tools", label: "Tools for agents", n: APP_TOOLS.length },
  { id: "pm-access", label: "Who can use it" },
  { id: "pm-versions", label: "Versions", n: VERSIONS.length },
  { id: "pm-activity", label: "Activity", n: 2, alert: true },
  { id: "pm-schedules", label: "Schedules and webhooks", n: 3 },
  { id: "pm-data", label: "Data" },
];

/** B: one long page, a rail of anchors on the left. Everything is there to scroll through. */
function AppB() {
  const p = useProto();
  return (
    <section className="pm-page pm-scroll" aria-label="Clinic inbox">
      <div className="page page--wide">
        <AppHeader state={p.state} back />
        <StateBanner state={p.state} />
        <div className="pm-long">
          <nav className="pm-rail" aria-label="Sections">
            {ANCHORS.map((a) => (
              <ListRow
                key={a.id}
                title={a.label}
                onClick={() => document.getElementById(a.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                trailing={a.n !== undefined && (a.alert ? <Chip tone="waiting">{a.n} halted</Chip> : <CountChip size="sm">{a.n}</CountChip>)}
              />
            ))}
          </nav>
          <div className="pm-secs">
            <Sec id="pm-reach" title="Reach" count={REACH.length}>
              <ReachRows />
            </Sec>
            <Sec id="pm-tools" title="Tools for agents" count={APP_TOOLS.length}>
              <ToolRows />
            </Sec>
            <Sec id="pm-access" title="Who can use it">
              <AccessRows />
            </Sec>
            <Sec id="pm-versions" title="Versions" count={VERSIONS.length}>
              <VersionRows />
            </Sec>
            <Sec id="pm-activity" title="Activity">
              <ActivityRows />
            </Sec>
            <Sec id="pm-schedules" title="Schedules and webhooks">
              <ScheduleRows />
            </Sec>
            <Sec id="pm-data" title="Data" aside={<DownloadAll />}>
              <DataRows full={p.state === "full"} />
            </Sec>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The app's own page: the app draws it, so here it is a grey stand-in with the app's name. */
function AppOwnPage({ children, managing }: { children?: ReactNode; managing?: boolean }) {
  return (
    <div className="pm-own">
      <header className="pm-own__head">
        <AppMark color={CLINIC.color} name={CLINIC.name} size={28} />
        <b>{CLINIC.name}</b>
        <span className="pm-own__gap" />
        <Button size="sm" variant={managing ? undefined : "ghost"} icon="settings" aria-pressed={managing}>
          Manage
        </Button>
      </header>
      {children}
      <div className="pm-own__page" aria-hidden="true">
        <span>{CLINIC.name}'s own page</span>
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}

/** C: a panel beside the app's own page, each section a fold. The app stays in sight while it is managed. */
function AppC() {
  const p = useProto();
  return (
    <section className="pm-page pm-split" aria-label="Clinic inbox">
      <AppOwnPage managing />
      <aside className="pm-panel" aria-label="Manage Clinic inbox">
        <header className="pm-panel__head">
          <div className="pm-panel__title">
            <b>Manage</b>
            {chipOf(p.state)}
          </div>
          <span className="ac-acts">
            <AppActions state={p.state} small />
            <CloseButton label="Close" onClick={() => proto.screen("apps")} />
          </span>
        </header>
        <div className="pm-panel__scroll">
          <FactLine facts={APP_FACTS} />
          <StateBanner state={p.state} />
          <div className="pm-ctr">
            <List aria-label="Sections">
              <Disclosure defaultOpen face={<Icon name="globe" size={16} />} summary="Reach" end={<span className="small muted">{REACH.length} pieces, 1 unused</span>}>
                <ReachRows flat />
              </Disclosure>
              <Disclosure face={<Icon name="plug" size={16} />} summary="Tools for agents" end={<span className="small muted">2 of 3 offered</span>}>
                <ToolRows flat />
              </Disclosure>
              <Disclosure face={<Icon name="audiencePeople" size={16} />} summary="Who can use it" end={<span className="small muted">Front desk</span>}>
                <AccessRows flat />
              </Disclosure>
              <Disclosure face={<Icon name="layers" size={16} />} summary="Versions" end={<Chip>Version 8 is ready</Chip>}>
                <VersionRows flat />
              </Disclosure>
              <Disclosure face={<Icon name="activity" size={16} />} summary="Activity" end={<Chip tone="waiting">2 halted</Chip>}>
                <ActivityRows flat />
              </Disclosure>
              <Disclosure face={<Icon name="clock" size={16} />} summary="Schedules and webhooks" end={<Chip tone="waiting">1 paused</Chip>}>
                <ScheduleRows flat />
              </Disclosure>
              <Disclosure
                face={<Icon name="database" size={16} />}
                summary="Data"
                end={<span className="small muted">{p.state === "full" ? "104 MB of 100 MB" : "45 MB of 100 MB"}</span>}
              >
                <DataRows flat full={p.state === "full"} />
                <span>
                  <DownloadAll />
                </span>
              </Disclosure>
            </List>
          </div>
        </div>
      </aside>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: go-live, the owner's one click for a new version
// ---------------------------------------------------------------------------------------------------------------

type InFlight = "leave" | "move";

/** What changes when version 8 goes live, in words. The same lines in every variant. */
function useGoLive() {
  const [flight, setFlight] = useState<InFlight>("leave");
  const lines = {
    reach: (
      <GoLine icon="check" tone="ok" title="It asks for nothing new">
        Version 8 reaches what version 7 already reaches, so nobody else has to approve.
      </GoLine>
    ),
    flight: (
      <GoLine
        icon="activity"
        title={flight === "leave" ? "3 executions in flight stay on version 7" : "3 executions in flight move to version 8"}
        end={
          <Segmented
            size="sm"
            label="Executions in flight"
            value={flight}
            onValueChange={setFlight}
            options={[
              { value: "leave", label: "Leave them" },
              { value: "move", label: "Move them" },
            ]}
          />
        }
      >
        {flight === "leave" ? "They finish as they started. New ones start on version 8." : "They go on from their next step with the new code."}
      </GoLine>
    ),
    data: (
      <GoLine icon="database" tone="warn" title="It changes the shape of the app's data">
        2 changes. Going back to version 7 will not undo them.
        <Disclosure summary="See the 2 changes">
          <ul className="pm-changes">
            <li>
              Adds a column <code className="ac-inlinecode">closing_note</code> to <code className="ac-inlinecode">conversations</code>
            </li>
            <li>
              Adds a table <code className="ac-inlinecode">quick_replies</code>
            </li>
          </ul>
        </Disclosure>
      </GoLine>
    ),
    schedule: (
      <GoLine icon="clock" title="1 schedule starts">
        Send closing notes, every day at 18:00.
      </GoLine>
    ),
    hook: (
      <GoLine icon="bolt" title="1 webhook address goes live">
        Delivery receipts from Meta. Signed, anything unsigned is refused.
      </GoLine>
    ),
  };
  return lines;
}

function GoLine({ icon, tone, title, end, children }: { icon: "check" | "activity" | "database" | "clock" | "bolt"; tone?: "ok" | "warn"; title: string; end?: ReactNode; children: ReactNode }) {
  return (
    <div className="pm-go__line">
      <span className="pm-go__icon">
        <Icon name={icon} size={16} tone={tone ?? "muted"} />
      </span>
      <div className="pm-go__text">
        <b>{title}</b>
        <div className="pm-go__more">{children}</div>
        {end && <div className="pm-go__end">{end}</div>}
      </div>
    </div>
  );
}

const Refused = () => (
  <Alert>
    Version 7 is no longer the live one. Look again.
  </Alert>
);
const SourceLink = () => <Button variant="link">Read what changed in the source</Button>;

function GoButtons({ small }: { small?: boolean }) {
  const p = useProto();
  const size = small ? "sm" : undefined;
  return p.refused ? (
    <>
      <Button size={size} onClick={() => proto.screen("app")}>
        Not now
      </Button>
      <Button size={size} variant="primary" icon="refresh" onClick={() => proto.refused(false)}>
        Look again
      </Button>
    </>
  ) : (
    <>
      <Button size={size} onClick={() => proto.screen("app")}>
        Not now
      </Button>
      <Button size={size} variant="primary" onClick={() => proto.refused(true)}>
        Make version 8 live
      </Button>
    </>
  );
}

/** A: a dialog over the app's page. */
function GoLiveA() {
  const p = useProto();
  const l = useGoLive();
  return (
    <>
      <AppA />
      <Dialog
        open
        onOpenChange={(o) => !o && proto.screen("app")}
        title="Make version 8 live"
        subtitle="Adds quick replies and a closing note."
        leading={<AppMark color={CLINIC.color} name={CLINIC.name} size={28} />}
      >
        <DialogBody className="pm-go">
          {p.refused && <Refused />}
          {l.reach}
          {l.flight}
          {l.data}
          {l.schedule}
          {l.hook}
        </DialogBody>
        <DialogFooter note={<SourceLink />}>
          <GoButtons />
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** B: a page of its own, a section for each thing that changes. */
function GoLiveB() {
  const p = useProto();
  const l = useGoLive();
  return (
    <section className="pm-page pm-scroll" aria-label="Make version 8 live">
      <div className="page page--narrow">
        <PageHeader
          lead={<Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Clinic inbox" onClick={() => proto.screen("app")} />}
          title="Make version 8 live"
          meta="Clinic inbox. Version 7 is live now. Adds quick replies and a closing note."
        />
        {p.refused && <Refused />}
        <div className="pm-secs">
          <Sec title="Reach">
            <div className="pm-go pm-go--card">{l.reach}</div>
          </Sec>
          <Sec title="Work in flight">
            <div className="pm-go pm-go--card">{l.flight}</div>
          </Sec>
          <Sec title="Data">
            <div className="pm-go pm-go--card">{l.data}</div>
          </Sec>
          <Sec title="Schedules and webhooks">
            <div className="pm-go pm-go--card">
              {l.schedule}
              {l.hook}
            </div>
          </Sec>
          <Sec title="Source">
            <div className="pm-go pm-go--card">
              <GoLine icon="check" title="14 files changed">
                <SourceLink />
              </GoLine>
            </div>
          </Sec>
        </div>
        <div className="pm-go__foot ac-acts">
          <GoButtons />
        </div>
      </div>
    </section>
  );
}

/** C: a strip over the app's own page, which unfolds where it is. */
function GoLiveC() {
  const p = useProto();
  const l = useGoLive();
  return (
    <section className="pm-page pm-split" aria-label="Clinic inbox">
      <AppOwnPage>
        <div className="pm-strip" data-open={!p.folded || undefined}>
          <div className="pm-strip__line ac-actline">
            <span className="ac-iconline">
              <Icon name="layers" size={16} />
              <span>
                <b>Version 8 is ready.</b> It asks for nothing new.
              </span>
            </span>
            <span className="ac-acts">
              <Button size="sm" variant="ghost" onClick={() => proto.folded(!p.folded)}>
                {p.folded ? "What changes" : "Fold"}
                <Icon name={p.folded ? "chevronDown" : "chevronUp"} size={14} />
              </Button>
              {p.folded && (
                <Button size="sm" variant="primary" onClick={() => proto.folded(false)}>
                  Make live
                </Button>
              )}
            </span>
          </div>
          {!p.folded && (
            <div className="pm-strip__body">
              {p.refused && <Refused />}
              <div className="pm-go">
                {l.flight}
                {l.data}
                {l.schedule}
                {l.hook}
              </div>
              <div className="pm-strip__foot ac-actline">
                <span>
                  <SourceLink />
                </span>
                <span className="ac-acts">
                  <GoButtons small />
                </span>
              </div>
            </div>
          )}
        </div>
      </AppOwnPage>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Screen: the phone, drawn by hand. These are not the phone app's own parts, only how each thing would sit at 390.
// ---------------------------------------------------------------------------------------------------------------

function Phone({ title, note, bar, back, foot, children }: { title: string; note: string; bar: string; back?: boolean; foot?: ReactNode; children: ReactNode }) {
  return (
    <figure className="pm-phone">
      <figcaption>
        <b>{title}</b>
        <small>{note}</small>
      </figcaption>
      <div className="pm-phone__screen">
        <div className="pm-phone__bar">
          {back ? <Icon name="chevronLeft" /> : <span className="pm-phone__sp" />}
          <b>{bar}</b>
          <Icon name="more" />
        </div>
        <div className="pm-phone__body">{children}</div>
        {foot && <div className="pm-phone__foot">{foot}</div>}
      </div>
    </figure>
  );
}

const Fake = ({ primary, children }: { primary?: boolean; children: ReactNode }) => (
  <span className="pm-phone__btn" data-primary={primary || undefined}>
    {children}
  </span>
);

/** The request as a phone would show it, in the current variant. */
function PhoneRequest({ ask }: { ask: Ask }) {
  const p = useProto();
  const n = ask.pieces.length;
  if (p.variant === "A")
    return (
      <div className="pm-phone__card">
        <b>{titleOf(ask)}</b>
        {ask.pieces.slice(0, 6).map((x) => (
          <div key={x.id} className="pm-phone__tick">
            <i data-on={!x.loud || undefined} />
            <span>
              {x.title}
              {x.choice && <em>{x.choice.options.find((o) => o.value === x.choice?.value)?.label}</em>}
            </span>
          </div>
        ))}
        {n > 6 && <small>{n - 6} more below</small>}
        <Fake primary>Approve {ask.pieces.filter((x) => !x.loud).length}</Fake>
        <Fake>Not now</Fake>
      </div>
    );
  if (p.variant === "B")
    return (
      <div className="pm-phone__card">
        <b>{titleOf(ask)}</b>
        <small>{summaryOf(ask.pieces).join(" · ")}</small>
        <Fake primary>Review</Fake>
        <Fake>Not now</Fake>
      </div>
    );
  return (
    <>
      <small className="pm-phone__lead">{titleOf(ask)}</small>
      {ask.pieces.slice(0, 2).map((x) => (
        <div key={x.id} className="pm-phone__card">
          <small>{KINDS[x.kind].group}</small>
          <b>{x.title}</b>
          <div className="pm-phone__pair">
            <Fake>Approve</Fake>
            <Fake>Not now</Fake>
          </div>
        </div>
      ))}
      <small className="pm-phone__lead">{n - 2} more</small>
      <div className="pm-phone__pair">
        <Fake primary>Approve all</Fake>
        <Fake>Not now for all</Fake>
      </div>
    </>
  );
}

function Phones() {
  const p = useProto();
  const ask = p.asks[0];
  if (!ask) return null;
  const second = ask.pieces[1] ?? ask.pieces[0];
  const apps = appsOf(p.apps).filter((a) => a.state !== "archived");
  return (
    <div className="pm-phones">
      <p>
        The phone, drawn by hand at 390 wide. These are not the phone app's own parts, only how each thing would sit. The request follows the
        variant and the data on the bar below.
      </p>
      <div className="pm-phones__row">
        <Phone title="1. In a conversation" note="The request under Ada's message. A lone main button is as wide as the card." bar="Ada" back>
          <div className="pm-phone__bubble" data-own="">
            Ada, can the clinic inbox answer patients on WhatsApp too?
          </div>
          <div className="pm-phone__bubble">Yes. Before version 8 goes live the app needs to reach a few more things.</div>
          <PhoneRequest ask={ask} />
        </Phone>
        <Phone
          title="2. In the inbox"
          note={p.variant === "B" ? "Review opens a sheet with one piece a step. Allow and Skip stay under the thumb." : "The open item is the same request, with its buttons at the foot."}
          bar="Inbox"
          back
          foot={
            p.variant === "B" && second ? (
              <div className="pm-phone__sheet">
                <small>
                  2 of {ask.pieces.length} · {KINDS[second.kind].group}
                </small>
                <b>{second.title}</b>
                {second.words && <span>{second.words}</span>}
                <div className="pm-phone__pair">
                  <Fake>Skip</Fake>
                  <Fake primary>Allow</Fake>
                </div>
              </div>
            ) : undefined
          }
        >
          <small className="pm-phone__lead">Ada · in a conversation with Marina Costa</small>
          <b className="pm-phone__h">Ada asks you to approve what {ask.app.name} may reach</b>
          <PhoneRequest ask={ask} />
        </Phone>
        <Phone title="3. Every app" note="One row an app: its mark, its name, its state, then its owner and reach in quiet words." bar="Apps" back>
          <div className="pm-phone__field">Find an app or an owner</div>
          {apps.slice(0, 6).map((a) => (
            <div key={a.id} className="pm-phone__item">
              <AppMark color={a.color} name={a.name} size={28} />
              <span>
                <b>{a.name}</b>
                <small>
                  {a.state === "paused" ? "Paused" : a.state === "draft" ? "Draft, owner only" : "Live"} · {a.owner}
                </small>
                <small>{a.reach}</small>
              </span>
            </div>
          ))}
        </Phone>
        <Phone
          title="4. One app"
          note={
            p.variant === "A"
              ? "The tabs slide sideways. One of them shows at a time."
              : p.variant === "B"
                ? "Each section is a row that pushes its own screen."
                : "Each section folds open where it is."
          }
          bar={CLINIC.name}
          back
        >
          <small className="pm-phone__lead">Live · Version 7 · Owner Marina Costa</small>
          {p.variant === "A" && (
            <div className="pm-phone__seg">
              {TABS.map((t, i) => (
                <span key={t.value} data-on={i === 0 ? "" : undefined}>
                  {t.label}
                </span>
              ))}
            </div>
          )}
          {p.variant === "B" ? (
            ANCHORS.map((a) => (
              <div key={a.id} className="pm-phone__item">
                <span>
                  <b>{a.label}</b>
                </span>
                <small>{a.alert ? "2 halted" : (a.n ?? "")}</small>
                <Icon name="chevronRight" size={16} />
              </div>
            ))
          ) : (
            <>
              {p.variant === "C" && (
                <div className="pm-phone__item">
                  <span>
                    <b>Reach</b>
                  </span>
                  <small>{REACH.length} pieces, 1 unused</small>
                  <Icon name="chevronDown" size={16} />
                </div>
              )}
              {REACH.slice(0, p.variant === "C" ? 3 : 5).map((r) => (
                <div key={r.id} className="pm-phone__item" data-sub={p.variant === "C" ? "" : undefined}>
                  <span>
                    <b>{r.title}</b>
                    {r.unused && <small>The live version no longer uses this</small>}
                    <em>Take back</em>
                  </span>
                </div>
              ))}
              {p.variant === "C" &&
                ANCHORS.slice(1, 5).map((a) => (
                  <div key={a.id} className="pm-phone__item">
                    <span>
                      <b>{a.label}</b>
                    </span>
                    <small>{a.alert ? "2 halted" : (a.n ?? "")}</small>
                    <Icon name="chevronRight" size={16} />
                  </div>
                ))}
            </>
          )}
        </Phone>
        <Phone
          title="5. Go-live"
          note="A sheet from the foot in every variant: what changes, one line each, and the one button."
          bar={CLINIC.name}
          back
          foot={
            <div className="pm-phone__sheet">
              <b>Make version 8 live</b>
              <span>It asks for nothing new.</span>
              <span>3 executions in flight stay on version 7.</span>
              <span>It changes the shape of the app's data. 2 changes, not undone by going back.</span>
              <span>1 schedule starts. 1 webhook address goes live.</span>
              <Fake primary>Make version 8 live</Fake>
              <Fake>Not now</Fake>
            </div>
          }
        >
          <div className="pm-phone__web">{CLINIC.name}'s own page</div>
        </Phone>
      </div>
    </div>
  );
}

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
      if (el?.closest("input, textarea, select, [contenteditable], [role=tablist], [role=menu], [role=toolbar], [role=radiogroup], [role=dialog], [role=listbox]")) return;
      if (e.key === "ArrowLeft") proto.step(-1);
      if (e.key === "ArrowRight") proto.step(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const asks = p.screen === "chat" || p.screen === "inbox" || p.screen === "phone";
  return (
    <>
      <div className="pm-gist">{v?.gist}</div>
      {/* On a phone a dialog is a sheet at the foot, where this bar sits: the bar steps aside while one is open. */}
      <div className="pm-switch" data-under={p.review || (p.screen === "golive" && p.variant === "A") ? "" : undefined}>
        <span className="pm-switch__tag">PROTOTYPE</span>
        <button type="button" aria-label="Previous variant" onClick={() => proto.step(-1)}>
          ←
        </button>
        <span className="pm-switch__label">
          {v?.key} ({v?.name})
        </span>
        <button type="button" aria-label="Next variant" onClick={() => proto.step(1)}>
          →
        </button>
        <select aria-label="Screen" value={p.screen} onChange={(e) => proto.screen(e.target.value as Screen)}>
          {SCREENS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {asks && (
          <select aria-label="Request" value={p.ask} onChange={(e) => proto.ask(e.target.value as AskSet)}>
            {ASK_SETS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        {p.screen === "apps" && (
          <select aria-label="Apps" value={p.apps} onChange={(e) => proto.apps(e.target.value as typeof p.apps)}>
            {APP_SETS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        {p.screen === "app" && (
          <select aria-label="State" value={p.state} onChange={(e) => proto.state(e.target.value as ManageState)}>
            {MANAGE_STATES.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        )}
        {p.screen === "chat" && (
          <button type="button" aria-pressed={!p.holder} onClick={() => proto.as(p.holder ? "member" : "holder")}>
            As a member
          </button>
        )}
        {p.screen === "golive" && (
          <button type="button" aria-pressed={p.refused} onClick={() => proto.refused(!p.refused)}>
            Refused
          </button>
        )}
      </div>
    </>
  );
}

function ScreenOf() {
  const p = useProto();
  if (p.screen === "chat") return <ChatScreen />;
  if (p.screen === "inbox") return <InboxScreen />;
  if (p.screen === "apps") return <AppsScreen />;
  if (p.screen === "app") return p.variant === "A" ? <AppA /> : p.variant === "B" ? <AppB /> : <AppC />;
  if (p.screen === "golive") return p.variant === "A" ? <GoLiveA /> : p.variant === "B" ? <GoLiveB /> : <GoLiveC />;
  return null;
}

/** Mounted once by the sidebar: everything the prototype draws, over the product's own page. */
export function ProtoManageRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (p.on) setPages(document.querySelector(".shell__pages"));
  }, [p.on]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(<ScreenOf />, pages)}
      <Review />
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
