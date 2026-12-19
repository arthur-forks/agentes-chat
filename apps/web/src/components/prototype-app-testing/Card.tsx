// PROTOTYPE, throwaway: never merged. The card an agent's reply carries after a build: the app, the Version built,
// where it stands, and the way into the app or its test. Also a build that failed, which makes no Version, and a test
// that waits on a person.
import { Button, Chip, cx, DayDivider, Disclosure, Icon, Message, MessageText } from "@agenteschat/ui";
import type { ReactNode } from "react";
import {
  ADMIN,
  Agent,
  appName,
  BUILDER,
  LIVE,
  Mark,
  may,
  OWNER,
  openScreen,
  Person,
  Plain,
  TEST,
  youAre,
} from "./parts";
import { type As, useProto, type Variant } from "./store";

export type CardState = "live" | "ready" | "approval" | "held" | "failed" | "waiting";
export const CARD_STATES: CardState[] = ["live", "ready", "approval", "held", "failed", "waiting"];

const ERRORS = [
  "src/tools/reminders.ts:41:18  Property 'sendAt' does not exist on type 'Reminder'.",
  "src/tools/reminders.ts:57:5  Argument of type 'string' is not assignable to parameter of type 'Date'.",
  "src/pages/inbox.tsx:112:9  Type 'string' is not assignable to type '\"open\" | \"closed\"'.",
  "src/pages/inbox.tsx:140:22  Cannot find name 'formatWhen'. Did you mean 'format'?",
  "src/app.ts:18:3  Object literal may only specify known properties, and 'remindAt' does not exist in type 'Schedule'.",
  "src/app.ts:33:11  Type '(ctx: Ctx) => void' is not assignable to type 'Handler'.",
];

type Told = { chip: ReactNode; words: ReactNode; facts?: string; main?: ReactNode; more?: ReactNode };

const openTest = () => openScreen("test", { state: "ok" });

/** What the card says in each state, to the person reading it. */
function told(state: CardState, as: As): Told {
  const can = may(as);
  const test = (primary: boolean) => (
    <Button size="sm" variant={primary ? "primary" : "default"} onClick={openTest}>
      Open as a test
    </Button>
  );
  if (state === "live")
    return {
      chip: (
        <Chip tone="done" icon="check">
          Live
        </Chip>
      ),
      words: `Version ${TEST} is live for everyone who uses the app. It asks for nothing new.`,
      facts: "3 tools, 1 schedule, 1 webhook",
      main: (
        <Button size="sm" variant="primary" onClick={() => openScreen("ask", { state: "closed" })}>
          Open the app
        </Button>
      ),
      more: <Button size="sm">What changed</Button>,
    };
  if (state === "ready")
    return {
      chip: <Chip tone="waiting">{can.owner ? "Ready for your click" : `Ready for ${OWNER}'s click`}</Chip>,
      words: `Version ${TEST} changes the shape of the app's data, which going back will not undo. ${can.goLive ? "It goes live when you say so." : `${OWNER}, its owner, makes it live.`} Version ${LIVE} stays live until then.`,
      facts: "3 tools, 1 schedule, 1 webhook",
      main: can.goLive ? (
        <Button size="sm" variant="primary">
          Review and make live
        </Button>
      ) : (
        test(true)
      ),
      more: can.goLive ? test(false) : undefined,
    };
  if (state === "approval")
    return {
      chip: <Chip tone="waiting">Waiting for approval</Chip>,
      words: (
        <>
          Version {TEST} asks for 2 new pieces of Reach: read <b>#support</b>, and call <b>api.billing.example.com</b>.{" "}
          {can.manage ? "You can approve them." : "Someone who manages apps approves them."} A test of it works only
          inside what is already approved.
        </>
      ),
      main: can.manage ? (
        <Button size="sm" variant="primary">
          Review the request
        </Button>
      ) : (
        test(true)
      ),
      more: can.manage ? test(false) : <Button size="sm">Ask {ADMIN}</Button>,
    };
  if (state === "held")
    return {
      chip: <Chip>Held back for testing</Chip>,
      words: `${BUILDER} built Version ${TEST} without making it live, to test it first. Version ${LIVE} stays live.`,
      facts: "3 tools, 1 schedule, 1 webhook",
      main: test(true),
      more: can.goLive ? <Button size="sm">Make it live</Button> : undefined,
    };
  if (state === "waiting")
    return {
      chip: <Chip tone="waiting">{can.manage ? "A test waits on you" : "A test waits on an admin"}</Chip>,
      words: (
        <>
          Version {TEST}'s test stopped at signing in to Google Calendar. This workspace has no Sign-in client for{" "}
          <b>accounts.google.com</b> yet.{" "}
          {can.manage ? "You can paste one." : "Only someone who manages apps can paste one."}
        </>
      ),
      main: can.manage ? (
        <Button size="sm" variant="primary">
          Paste the Sign-in client
        </Button>
      ) : (
        <Button size="sm" variant="primary">
          Ask {ADMIN}
        </Button>
      ),
      more: test(false),
    };
  return { chip: null, words: null };
}

/** A build that made a Version. */
export function BuildCard({
  state,
  as,
  variant = "A",
}: {
  state: Exclude<CardState, "failed">;
  as: As;
  variant?: Variant;
}) {
  const t = told(state, as);
  if (variant === "B")
    return (
      <div className="pt-card pt-card--slim ac-actline">
        <span className="pt-card__head">
          <Mark size={20} />
          <span>
            <b>{appName()}</b> <span className="pt-card__v">Version {TEST}</span> {t.chip}
          </span>
        </span>
        <span className="ac-acts">{t.main}</span>
      </div>
    );
  return (
    <div className="pt-card">
      <span className="pt-card__head">
        <Mark size={20} />
        <span>
          <b>{appName()}</b> <span className="pt-card__v">Version {TEST}</span>
        </span>
      </span>
      <span>{t.chip}</span>
      <span className="pt-card__words">{t.words}</span>
      {t.facts && <span className="small muted">Declares {t.facts}.</span>}
      <span className="ac-acts pt-card__acts">
        {t.main}
        {t.more}
      </span>
    </div>
  );
}

/** A build that failed: no Version, the compiler's own lines, and what is still live. */
export function FailedCard({
  variant = "A",
  kit,
}: {
  variant?: Variant /** The rebuild on a new App kit, not a change someone asked for. */;
  kit?: boolean;
}) {
  const lines = kit ? KIT_ERRORS : ERRORS;
  return (
    <div className={cx("pt-card pt-card--failed", variant === "B" && "pt-card--tight")}>
      <span className="pt-card__head">
        <Mark size={20} />
        <span>
          <b>{appName()}</b>
        </span>
      </span>
      <span className="pt-card__bad ac-iconline">
        <Icon name="alert" size={16} />
        <b>{kit ? "The rebuild on App kit 2 failed" : "The build failed"}</b>
      </span>
      <span className="pt-card__words">
        No Version was made. Version {LIVE} stays live{kit ? " on App kit 1" : ""}.
      </span>
      {variant === "A" && (
        <ol className="pt-errs">
          {lines.slice(0, 2).map((l) => (
            <li key={l}>
              <code>{l}</code>
            </li>
          ))}
        </ol>
      )}
      <Disclosure summary={variant === "A" ? `All ${lines.length} errors` : `${lines.length} errors`}>
        <ol className="pt-errs">
          {lines.map((l) => (
            <li key={l}>
              <code>{l}</code>
            </li>
          ))}
        </ol>
      </Disclosure>
    </div>
  );
}

export const KIT_ERRORS = [
  "src/pages/inbox.tsx:31:14  Property 'kind' does not exist on type 'ButtonProps'. Did you mean 'variant'?",
  "src/pages/inbox.tsx:58:11  Module '\"@agenteschat/app-kit\"' has no exported member 'Watch'. Did you mean 'WatchView'?",
  "src/pages/inbox.tsx:74:20  Property 'busy' does not exist on type 'ButtonProps'. Did you mean 'loading'?",
  "src/pages/number.tsx:22:9  Property 'small' does not exist on type 'ButtonProps'. Did you mean 'size'?",
  "src/pages/orders.tsx:40:7  Property 'step' does not exist on type 'TableProps'.",
];

const SAID: Record<CardState, string> = {
  live: "Done. The inbox now reminds a customer the day before their appointment. Nothing new was needed, so it is live already.",
  ready:
    "Built. The reminders need a new column on the appointments table, so this one waits for your say before it goes live.",
  approval: "Built, and it needs two things nobody approved yet. I can't test the invoice step until they are.",
  held: "Built, and I kept it back: I want to run the reminders against test data before anyone sees them. You can look too.",
  failed: "That change did not build. I'm reading the errors and will send a fix.",
  waiting: "I tested everything up to the calendar. The sign-in needs something only an admin can add.",
};

export function CardScreen() {
  const p = useProto();
  const states = p.state === "all" ? CARD_STATES : [p.state as CardState];
  const me = youAre(p.as);
  return (
    <Plain>
      <div className="pt-chat">
        <header className="pt-chat__head">
          <Agent name={BUILDER} size="sm" />
          <b>{BUILDER}</b>
        </header>
        <div className="pt-chat__col">
          <DayDivider>Today</DayDivider>
          <Message avatar={<Person name={me} />} author={me} time="10:02 AM" own>
            <MessageText>Can the clinic inbox remind people the day before their appointment?</MessageText>
          </Message>
          {states.map((s, i) => (
            <Message key={s} avatar={<Agent name={BUILDER} />} author={BUILDER} time={`10:${14 + i * 3} AM`} agent>
              <MessageText>{SAID[s]}</MessageText>
              {s === "failed" ? (
                <FailedCard variant={p.variant} />
              ) : (
                <BuildCard state={s} as={p.as} variant={p.variant} />
              )}
            </Message>
          ))}
        </div>
        <div className="pt-chat__foot">
          <div className="pt-chat__field">Message {BUILDER}</div>
        </div>
      </div>
    </Plain>
  );
}
