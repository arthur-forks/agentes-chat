// PROTOTYPE, throwaway: never merged. How a workspace app's activity looks up close, for the people who manage it, in
// three variants switchable with `?variant=A|B|C` on its own story (apps/web/stories/prototype/AppActivity.stories.tsx).
//
//   A  A panel beside the list    sections on the Activity tab; what you click opens in a panel, the list in sight
//   B  A page of its own          a list per kind; what you click becomes a page, steps on the left, one step on the right
//   C  One stream that unfolds    everything that happened in one list, newest first; a row unfolds where it is
//
// Words are written here in English and nothing is saved: the question is how it reads, not how it is built.
import {
  AppMark,
  Avatar,
  Button,
  Chip,
  type ChipTone,
  CloseButton,
  CountChip,
  DayDivider,
  Dialog,
  DialogBody,
  DialogFooter,
  FactLine,
  GroupHeading,
  Icon,
  type IconName,
  type IconProps,
  type LineFact,
  List,
  ListRow,
  Message,
  MessageText,
  Notice,
  PageHeader,
  SearchField,
  Segmented,
  Select,
  TabPanel,
  Tabs,
  Toolbar,
} from "@agenteschat/ui";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import "../prototype-app-manage/proto-manage.css";
import {
  ALL_ROWS,
  CLINIC_ROWS,
  COUNTS,
  EXECS,
  type Exec,
  type ExecRow,
  FIRINGS,
  HALT_GROUPS,
  HALT_GROUPS_THOUSAND,
  HISTORY,
  HOOK,
  HOOK_CALLS,
  KEY_ENDINGS,
  KEY_LOGS,
  KEY_SOCKETS,
  KEYS,
  LISTENER,
  MINE,
  type OpenKey,
  type RunState,
  SCHEDULES,
  STATE_WORD,
  STEP_WORD,
  TAX_COUNTS,
  TAX_ROWS,
  type Step,
  type StepState,
} from "./data";
import "./proto-activity.css";
import { APP_STATES, type AppState, OPENS, type Open, proto, SCREENS, type Screen, useProto, VARIANTS } from "./store";

const isExec = (o: Open): o is OpenKey => o in EXECS;
const dur = (ms: number) => (ms === 0 ? "" : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`);
const num = (n: number) => n.toLocaleString("en-US");

// ---------------------------------------------------------------------------------------------------------------
// Marks and chips: a state is an icon and a word, the same everywhere
// ---------------------------------------------------------------------------------------------------------------
type IconTone = NonNullable<IconProps["tone"]>;

const RUN: Record<RunState, { icon: IconName; tone: IconTone; chip: ChipTone }> = {
  running: { icon: "play", tone: "ink", chip: "info" },
  sleeping: { icon: "clock", tone: "muted", chip: "neutral" },
  waiting: { icon: "waiting", tone: "muted", chip: "neutral" },
  halted: { icon: "alert", tone: "danger", chip: "waiting" },
  done: { icon: "check", tone: "ok", chip: "done" },
  failed: { icon: "close", tone: "danger", chip: "neutral" },
  cancelled: { icon: "stop", tone: "muted", chip: "neutral" },
};
const STEP: Record<StepState, { icon: IconName; tone: IconTone }> = {
  done: { icon: "check", tone: "ok" },
  running: { icon: "play", tone: "ink" },
  failed: { icon: "alert", tone: "danger" },
  waiting: { icon: "waiting", tone: "muted" },
  sleeping: { icon: "clock", tone: "muted" },
  todo: { icon: "dash", tone: "faint" },
  notrun: { icon: "replay", tone: "warn" },
};
const RunChip = ({ state }: { state: RunState }) => (
  <Chip tone={RUN[state].chip} icon={RUN[state].icon}>
    {STATE_WORD[state]}
  </Chip>
);
const StepMark = ({ state }: { state: StepState }) => <Icon name={STEP[state].icon} tone={STEP[state].tone} size={16} aria-label={STEP_WORD[state]} />;

/** What the app's state does to a step that was running. */
const seen = (step: Step, app: AppState): Step => (app === "back" && step.state === "running" ? { ...step, state: "notrun" } : step);

// ---------------------------------------------------------------------------------------------------------------
// One step's content: the same in every variant
// ---------------------------------------------------------------------------------------------------------------
/** Long text is shown whole only when asked: a page-long error would push everything else away. */
function Pre({ text, lines = 6, label }: { text: string; lines?: number; label: string }) {
  const [all, setAll] = useState(false);
  const rows = text.split("\n");
  const cut = !all && rows.length > lines + 2;
  return (
    <div className="pa-pre">
      <pre aria-label={label}>{(cut ? rows.slice(0, lines) : rows).join("\n")}</pre>
      {rows.length > lines + 2 && (
        <Button variant="link" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all ${rows.length} lines`}
        </Button>
      )}
    </div>
  );
}

const Part = ({ title, count, children }: { title: string; count?: number; children: ReactNode }) => (
  <div className="pa-part">
    <span className="pa-part__h">
      {title}
      {count !== undefined && count > 1 && <CountChip size="sm">{count}</CountChip>}
    </span>
    {children}
  </div>
);

function VisitBlock({ step, facts, app }: { step: Step; facts: boolean; app: AppState }) {
  const v = step.visit;
  if (!v) return null;
  return (
    <Part title={`Visit to ${v.site}`} count={v.commands.length}>
      {app === "nobrowser" && (
        <Notice tone="warn" icon="computer" title="Waiting for its browser.">
          The computer Office server is offline. The step waits and does not count as failed.
        </Notice>
      )}
      {v.live && app !== "nobrowser" && (
        <div className="pa-live">
          <div className="pa-live__screen" role="img" aria-label="The portal's sign-in page, live">
            <span className="pa-live__bar">portal.example.gov/contribuinte/acesso</span>
            <span className="pa-live__page">
              <b>Código de verificação</b>
              <span>Enviamos um código para o telefone terminado em 42.</span>
              <span className="pa-live__field" />
            </span>
          </div>
          <div className="pa-live__foot">
            <Chip tone="info" icon="eye">
              Live, view only
            </Chip>
            <span className="small muted">Held for a person since 9:41. Rafael Lima was asked in #filings.</span>
          </div>
        </div>
      )}
      <ol className="pa-cmds">
        {v.commands.map((c, i) => (
          <li key={`${c.verb}${i}`} data-bad={c.bad ? "" : undefined}>
            <b>{c.verb}</b>
            {facts ? <span className="muted">Hidden</span> : <code>{c.target}</code>}
            <span>{c.bad ?? dur(c.ms)}</span>
          </li>
        ))}
      </ol>
      <span className="small muted">{facts ? "What each command aimed at is content, so it stays hidden." : "Typed values and what the pages showed are never kept."}</span>
    </Part>
  );
}

function StepBody({ step, facts, app }: { step: Step; facts: boolean; app: AppState }) {
  const empty = !step.attempts.length && !step.note;
  if (empty) return <p className="pa-quiet">{STEP_WORD[step.state]}.</p>;
  return (
    <div className="pa-body">
      {step.state === "notrun" && (
        <Notice tone="warn" icon="replay" title="Stopped midway by the suspension.">
          It counts as not run and starts again from its beginning.
        </Notice>
      )}
      {step.note && <p className="pa-quiet">{step.note}</p>}
      {step.attempts.length > 1 && (
        <Part title="Attempts" count={step.attempts.length}>
          <ol className="pa-lines">
            {step.attempts.map((a, i) => (
              <li key={`${a.at}${i}`}>
                <span>{i + 1}</span>
                <span>{a.at}</span>
                <span>{dur(a.ms)}</span>
                <span data-bad={a.error ? "" : undefined}>{a.error ? (facts ? "Failed" : a.error) : "Done"}</span>
              </li>
            ))}
          </ol>
        </Part>
      )}
      {(step.error || step.errorClass) && (
        <Part title="Error">
          <Chip tone="waiting" icon="alert">
            {step.errorClass}
          </Chip>
          {!facts && step.error && <Pre text={step.error} label="The error" />}
        </Part>
      )}
      <VisitBlock step={step} facts={facts} app={app} />
      {step.calls.length > 0 && (
        <Part title="Outside calls" count={step.calls.length}>
          <ol className="pa-lines pa-lines--calls">
            {step.calls.map((c, i) => (
              <li key={`${c.host}${i}`}>
                <span>{c.method}</span>
                <span>{c.host}</span>
                <span data-bad={c.status >= 400 ? "" : undefined}>{c.status}</span>
                <span>{dur(c.ms)}</span>
              </li>
            ))}
          </ol>
        </Part>
      )}
      {step.changes.length > 0 && (
        <Part title="Changes to its data">
          <span className="pa-changes">
            {step.changes.map((c) => (
              <Chip key={c.table} icon="database">
                {num(c.rows)} {c.rows === 1 ? "row" : "rows"} {c.verb} in {c.table}
              </Chip>
            ))}
          </span>
        </Part>
      )}
      {!facts && step.logs.length > 0 && (
        <Part title="What the code logged" count={step.logs.length}>
          <Pre text={step.logs.join("\n")} lines={12} label="Log lines" />
        </Part>
      )}
      {!facts && step.result && (
        <Part title="Result">
          <Pre text={step.result} label="The step's result" />
        </Part>
      )}
    </div>
  );
}

/** A long run of plain done steps is one line until someone asks. */
type Fold = Step | { fold: Step[] };
const plain = (s: Step) => s.state === "done" && s.attempts.length < 2;
function foldSteps(steps: Step[]): Fold[] {
  const out: Fold[] = [];
  let run: Step[] = [];
  const flush = () => {
    if (run.length >= 6) out.push({ fold: run });
    else out.push(...run);
    run = [];
  };
  for (const s of steps) {
    if (plain(s)) run.push(s);
    else {
      flush();
      out.push(s);
    }
  }
  flush();
  // The steps not reached are one line too.
  const tail: Step[] = [];
  while (out.length && !("fold" in (out.at(-1) as Fold)) && (out.at(-1) as Step).state === "todo") tail.unshift(out.pop() as Step);
  if (tail.length >= 6) out.push({ fold: tail });
  else out.push(...tail);
  return out;
}

const stepMeta = (s: Step) => [s.at, dur(s.ms), s.attempts.length > 1 ? `${s.attempts.length} attempts` : ""].filter(Boolean).join(" · ");
const firstOpen = (e: Exec) => e.steps.find((s) => s.state !== "done" && s.state !== "todo")?.id ?? null;

function FoldRow({ steps, onOpen, log }: { steps: Step[]; onOpen: () => void; log?: boolean }) {
  const first = steps[0];
  const last = steps.at(-1);
  const todo = first?.state === "todo";
  return (
    <li className={log ? "pa-log__fold" : "pa-tl__fold"}>
      <Button variant="link" onClick={onOpen}>
        {todo ? `${num(steps.length)} steps not reached` : `${num(steps.length)} steps done, ${first?.at} to ${last?.at}`}
      </Button>
    </li>
  );
}

/** A: a timeline, a step unfolding in place. */
function StepsTimeline({ exec, facts, app }: { exec: Exec; facts: boolean; app: AppState }) {
  const p = useProto();
  const open = p.step ?? firstOpen(exec);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const one = (raw: Step) => {
    const s = seen(raw, app);
    const on = open === s.id;
    return (
      <li key={s.id} className="pa-tl__step" data-state={s.state} data-on={on ? "" : undefined}>
        <span className="pa-tl__mark">
          <StepMark state={s.state} />
        </span>
        <ListRow className="pa-tl__row" title={s.name} meta={stepMeta(s) || STEP_WORD[s.state]} aria-expanded={on} onClick={() => proto.pick(on ? "" : s.id)} trailing={<Icon name={on ? "chevronUp" : "chevronDown"} size={16} tone="muted" />} />
        {on && <StepBody step={s} facts={facts} app={app} />}
      </li>
    );
  };
  return (
    <ol className="pa-tl" aria-label="Steps">
      {foldSteps(exec.steps).map((f, i) => ("fold" in f ? shown[i] ? f.fold.map(one) : <FoldRow key={`f${i}`} steps={f.fold} onOpen={() => setShown({ ...shown, [i]: true })} /> : one(f)))}
    </ol>
  );
}

/** B: every step on the left, one step on the right. */
function StepsSplit({ exec, facts, app }: { exec: Exec; facts: boolean; app: AppState }) {
  const p = useProto();
  const [only, setOnly] = useState<"all" | "open">("all");
  const picked = p.step || firstOpen(exec) || exec.steps[0]?.id;
  const step = exec.steps.map((s) => seen(s, app)).find((s) => s.id === picked);
  const list = exec.steps.map((s) => seen(s, app)).filter((s) => only === "all" || !plain(s));
  return (
    <div className="pa-split" data-picked={p.step ? "" : undefined}>
      <div className="pa-split__list">
        {exec.steps.length > 20 && (
          <Segmented
            size="sm"
            label="Which steps"
            value={only}
            onValueChange={setOnly}
            options={[
              { value: "all" as const, label: `All ${num(exec.steps.length)}` },
              { value: "open" as const, label: "Not plainly done" },
            ]}
          />
        )}
        <List aria-label="Steps" className="pa-split__steps">
          {list.map((s) => (
            <ListRow key={s.id} lead={<StepMark state={s.state} />} title={s.name} meta={stepMeta(s) || STEP_WORD[s.state]} aria-current={s.id === picked ? "true" : undefined} onClick={() => proto.pick(s.id)} />
          ))}
        </List>
      </div>
      <div className="pa-split__one">
        {step && (
          <>
            <div className="pa-split__head">
              <Button className="pa-split__back" variant="ghost" size="sm" icon="chevronLeft" onClick={() => proto.pick(null)}>
                Steps
              </Button>
              <span className="pa-iconline">
                <StepMark state={step.state} />
                <b>{step.name}</b>
              </span>
              <span className="small muted">{[STEP_WORD[step.state], stepMeta(step)].filter(Boolean).join(" · ")}</span>
            </div>
            <StepBody step={step} facts={facts} app={app} />
          </>
        )}
      </div>
    </div>
  );
}

/** C: a log, a line a step. */
function StepsLog({ exec, facts, app }: { exec: Exec; facts: boolean; app: AppState }) {
  const p = useProto();
  const open = p.step ?? firstOpen(exec);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const one = (raw: Step) => {
    const s = seen(raw, app);
    const on = open === s.id;
    return (
      <li key={s.id} data-on={on ? "" : undefined}>
        <ListRow
          className="pa-log__row"
          lead={<StepMark state={s.state} />}
          title={s.name}
          aria-expanded={on}
          onClick={() => proto.pick(on ? "" : s.id)}
          trailing={<span className="pa-log__end">{[s.attempts.length > 1 ? `${s.attempts.length} attempts` : "", dur(s.ms), s.at].filter(Boolean).join(" · ")}</span>}
        />
        {on && <StepBody step={s} facts={facts} app={app} />}
      </li>
    );
  };
  return (
    <ol className="pa-log" aria-label="Steps">
      {foldSteps(exec.steps).map((f, i) => ("fold" in f ? shown[i] ? f.fold.map(one) : <FoldRow key={`f${i}`} log steps={f.fold} onOpen={() => setShown({ ...shown, [i]: true })} /> : one(f)))}
    </ol>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One execution: its facts, what a person may do, its steps in the variant's way
// ---------------------------------------------------------------------------------------------------------------
const HIDDEN = (
  <Notice icon="eyeOff" title="You see the facts, not the content." action={<Button size="sm">Add me to its audience</Button>}>
    You manage apps but this one is not shared with you. Inputs, results, log lines and error texts stay hidden. Adding yourself is written to the audit log.
  </Notice>
);

function ExecActions({ exec }: { exec: Exec }) {
  const [did, setDid] = useState("");
  if (did) return <span className="small muted">{did}</span>;
  if (exec.state === "halted")
    return (
      <>
        <Button size="sm" variant="primary" onClick={() => setDid("Running again from the failed step")}>
          Retry
        </Button>
        {exec.version < 8 && (
          <Button size="sm" onClick={() => setDid("Running again on version 8")}>
            Retry on version 8
          </Button>
        )}
        <Button size="sm" onClick={() => setDid("Cancelled")}>
          Cancel
        </Button>
      </>
    );
  if (exec.state === "running" || exec.state === "waiting" || exec.state === "sleeping")
    return (
      <Button size="sm" onClick={() => setDid("Cancelled")}>
        Cancel
      </Button>
    );
  return null;
}

function ExecFacts({ exec, facts }: { exec: Exec; facts: boolean }) {
  const line: LineFact[] = [
    { key: "by", icon: "bolt", text: `Started by ${exec.by}` },
    { key: "at", icon: "clock", text: exec.started },
    { key: "v", icon: "layers", text: `Version ${exec.version}` },
    { key: "fn", icon: "code", text: exec.fn },
  ];
  return (
    <div className="pa-facts">
      <FactLine facts={line} />
      {!facts && exec.input && (
        <Part title="Input">
          <Pre text={exec.input} label="The execution's input" />
        </Part>
      )}
    </div>
  );
}

function ExecNotices({ exec, facts, app }: { exec: Exec; facts: boolean; app: AppState }) {
  return (
    <>
      {facts && HIDDEN}
      {exec.state === "halted" && (
        <Notice tone="danger" icon="alert" title={exec.why ?? "Halted."}>
          It waits for a person and never goes on by itself. In 30 days it is cancelled.
        </Notice>
      )}
      {app === "paused" && exec.state !== "halted" && (
        <Notice tone="warn" icon="pause" title="Paused with the app.">
          The step that was running finishes. Nothing new starts until the app resumes.
        </Notice>
      )}
      {app === "back" && exec.state === "running" && (
        <Notice icon="replay" title="Back after the workspace was suspended.">
          Nothing was cancelled. It goes on from the step that was cut.
        </Notice>
      )}
    </>
  );
}

function ExecDetail({ exec, shape }: { exec: Exec; shape: "panel" | "page" | "inline" }) {
  const p = useProto();
  const facts = p.as === "holder";
  return (
    <div className="pa-detail">
      <ExecNotices exec={exec} facts={facts} app={p.state} />
      <ExecFacts exec={exec} facts={facts} />
      {shape !== "page" && (
        <div className="pa-acts">
          <ExecActions exec={exec} />
          <Button size="sm" variant="link" icon="external">
            Open in {exec.app}
          </Button>
        </div>
      )}
      {shape === "panel" ? <StepsTimeline exec={exec} facts={facts} app={p.state} /> : shape === "page" ? <StepsSplit exec={exec} facts={facts} app={p.state} /> : <StepsLog exec={exec} facts={facts} app={p.state} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The other things an app's activity holds: the same content in every variant
// ---------------------------------------------------------------------------------------------------------------
function HookDetail() {
  const p = useProto();
  const groups = p.thousand ? HALT_GROUPS_THOUSAND : HALT_GROUPS;
  const total = groups.reduce((n, g) => n + g.n, 0);
  const [gone, setGone] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <div className="pa-detail">
      <div className="pa-address">
        <code>{shown ? HOOK.address : HOOK.address.replace(/[0-9a-f]{12}$/, "••••••••••••")}</code>
        <span className="pa-acts">
          <Button size="sm" onClick={() => setShown(!shown)}>
            {shown ? "Hide" : "Show the address"}
          </Button>
          <Button size="sm" icon="copy">
            Copy
          </Button>
          <Button size="sm" onClick={() => setAsking(true)}>
            Make a new address
          </Button>
        </span>
        <FactLine
          facts={[
            { key: "m", icon: "bolt", text: HOOK.methods },
            { key: "s", icon: "shield", text: HOOK.signed },
          ]}
        />
      </div>
      <section className="pm-sec" aria-label="Halted calls">
        <GroupHeading
          title="Halted calls"
          count={total}
          aside={
            p.thousand ? (
              <span className="pa-acts">
                <Button size="sm">Retry all {num(total)}</Button>
                <Button size="sm">Discard all</Button>
              </span>
            ) : undefined
          }
        />
        <List aria-label="Halted calls, by what went wrong">
          {groups.map((g) => (
            <div key={g.id} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
              <span className="ac-mediarow__face">
                <Icon name={gone[g.id] ? "check" : "alert"} size={16} tone={gone[g.id] ? "muted" : "danger"} />
              </span>
              <span className="ac-mediarow__head">
                {num(g.n)} {g.n === 1 ? "call" : "calls"}
                <span className="ac-mediarow__meta">
                  since {g.since} · version {g.version}
                </span>
              </span>
              <span className="ac-mediarow__end ac-mediarow__end--wrap">
                {gone[g.id] ? (
                  <span className="small muted">{gone[g.id]}</span>
                ) : (
                  <>
                    <Button size="sm" onClick={() => setGone({ ...gone, [g.id]: `Handling ${num(g.n)} again` })}>
                      Retry {g.n > 1 ? num(g.n) : ""}
                    </Button>
                    <Button size="sm" onClick={() => setGone({ ...gone, [g.id]: "Discarded" })}>
                      Discard
                    </Button>
                  </>
                )}
              </span>
              <span className="ac-mediarow__body small muted">
                {g.why}. <code className="pa-code">{p.as === "holder" ? "" : g.line}</code>
              </span>
            </div>
          ))}
        </List>
        <span className="small muted">A retry handles them on the live version, oldest first. One nobody decides on is dropped after 30 days.</span>
      </section>
      <section className="pm-sec" aria-label="Calls">
        <GroupHeading title="Calls in the last 30 days" count={num(p.thousand ? 48211 : 3204)} />
        <div className="pa-table" role="table" aria-label="Calls">
          <div role="row" className="pa-table__h">
            <span role="columnheader">When</span>
            <span role="columnheader">Outcome</span>
            <span role="columnheader">Answer</span>
            <span role="columnheader">Size</span>
            <span role="columnheader">Took</span>
          </div>
          {HOOK_CALLS.map((c) => (
            <div role="row" key={c.id} data-bad={c.outcome === "Halted" || c.outcome === "Refused" ? "" : undefined}>
              <span role="cell">{c.at}</span>
              <span role="cell">
                <b>{c.outcome}</b>
                {c.why && <small>{c.why}</small>}
              </span>
              <span role="cell">{c.status}</span>
              <span role="cell">{c.bytes}</span>
              <span role="cell">{c.ms ? dur(c.ms) : ""}</span>
            </div>
          ))}
        </div>
        <span className="pa-acts">
          <Button size="sm">Show 50 more</Button>
          <span className="small muted">A call's body is never kept once it is handled or discarded.</span>
        </span>
      </section>
      <Dialog open={asking} onOpenChange={setAsking} title="Make a new address?">
        <DialogBody>
          <p className="pa-quiet">The address in use stops answering at once. Meta keeps calling it until someone gives Meta the new one.</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setAsking(false)}>Keep this one</Button>
          <Button variant="danger" onClick={() => setAsking(false)}>
            Make a new address
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function ScheduleDetail() {
  const s = SCHEDULES[1];
  const [on, setOn] = useState(false);
  return (
    <div className="pa-detail">
      {!on && (
        <Notice tone="warn" icon="pause" title="Paused by agentes.chat after 5 failed firings." action={<Button size="sm" onClick={() => setOn(true)}>Resume</Button>}>
          The slots missed meanwhile become one firing when it resumes.
        </Notice>
      )}
      <FactLine
        facts={[
          { key: "w", icon: "clock", text: s?.when ?? "" },
          { key: "n", icon: "calendar", text: on ? "Next in 5 minutes" : "No next firing" },
        ]}
      />
      <section className="pm-sec" aria-label="Firings">
        <GroupHeading title="Firings" count={num(4812)} />
        <div className="pa-table pa-table--4" role="table" aria-label="Firings">
          <div role="row" className="pa-table__h">
            <span role="columnheader">When</span>
            <span role="columnheader">Outcome</span>
            <span role="columnheader">Took</span>
            <span role="columnheader" />
          </div>
          {FIRINGS.map((f) => (
            <div role="row" key={f.id} data-bad={f.outcome === "Failed" ? "" : undefined}>
              <span role="cell">{f.at}</span>
              <span role="cell">
                <b>{f.outcome}</b>
                {f.note && <small>{f.note}</small>}
              </span>
              <span role="cell">{f.ms ? dur(f.ms) : ""}</span>
              <span role="cell">{f.id === "f5" && <Button variant="link" onClick={() => proto.open("halted")}>Its execution</Button>}</span>
            </div>
          ))}
        </div>
        <span className="pa-acts">
          <Button size="sm">Show 50 more</Button>
        </span>
      </section>
    </div>
  );
}

const KEY_TONE = (state: string): { icon: IconName; tone: IconTone } =>
  state === "Running" ? { icon: "check", tone: "ok" } : state === "Halted" ? { icon: "alert", tone: "danger" } : state === "Stopped" ? { icon: "stop", tone: "muted" } : { icon: "refresh", tone: "warn" };

function ListenerDetail() {
  const p = useProto();
  const k = KEYS[1];
  const [did, setDid] = useState("");
  if (!k) return null;
  return (
    <div className="pa-detail">
      <Notice tone="danger" icon="alert" title="Halted: it ended by itself 5 times in a row.">
        It starts again when a person starts it, or when a new version goes live.
      </Notice>
      <FactLine
        facts={[
          { key: "l", icon: "plug", text: LISTENER },
          { key: "s", icon: "clock", text: `Halted since ${k.since}` },
          { key: "r", icon: "refresh", text: `${k.restarts} restarts in 24 hours` },
        ]}
      />
      {p.as !== "holder" && k.line && <p className="pa-quiet">It said: {k.line}</p>}
      <div className="pa-acts">
        {did ? (
          <span className="small muted">{did}</span>
        ) : (
          <>
            <Button size="sm" variant="primary" onClick={() => setDid("Starting")}>
              Start
            </Button>
            <Button size="sm" onClick={() => setDid("Stopped by you. It stays stopped until a person starts it.")}>
              Stop
            </Button>
          </>
        )}
      </div>
      <Part title="Endings" count={KEY_ENDINGS.length}>
        <ol className="pa-lines pa-lines--3">
          {KEY_ENDINGS.map((e) => (
            <li key={e.at}>
              <span>{e.at}</span>
              <span>{e.why}</span>
              <span>ran {e.ran}</span>
            </li>
          ))}
        </ol>
      </Part>
      <Part title="Open connections">
        <p className="pa-quiet">None: it is not running. While it ran:</p>
        <ol className="pa-lines pa-lines--3">
          {KEY_SOCKETS.map((s) => (
            <li key={s.host}>
              <span>{s.host}</span>
              <span>since {s.since}</span>
              <span>{s.bytes}</span>
            </li>
          ))}
        </ol>
      </Part>
      {p.as !== "holder" && (
        <Part title="What the code logged" count={KEY_LOGS.length}>
          <Pre text={KEY_LOGS.join("\n")} lines={12} label="Log lines" />
        </Part>
      )}
    </div>
  );
}

function HistoryDetail() {
  return (
    <div className="pa-detail">
      <p className="pa-quiet">What people and agentes.chat did to this app. Its owner and whoever manages apps read it here. What each person lent it is not listed.</p>
      <List aria-label="History">
        {HISTORY.map((h) => (
          <div key={h.at} className="ac-list__row ac-mediarow ac-mediarow--row pm-row">
            <span className="ac-mediarow__head pa-plain">{h.what}</span>
            <span className="ac-mediarow__end small muted">{h.at}</span>
            <span className="ac-mediarow__body small muted">{h.who}</span>
          </div>
        ))}
      </List>
    </div>
  );
}

const titleOf = (o: Open): { title: string; chip?: ReactNode; sub?: string } => {
  if (isExec(o)) return { title: EXECS[o].title, chip: <RunChip state={EXECS[o].state} />, sub: `Execution of ${EXECS[o].app}` };
  if (o === "hook") return { title: HOOK.name, chip: <Chip icon="shield">Signed</Chip>, sub: "Webhook" };
  if (o === "schedule") return { title: "Copy new conversations", chip: <Chip tone="waiting" icon="pause">Paused</Chip>, sub: "Schedule" };
  if (o === "listener") return { title: KEYS[1]?.key ?? "", chip: <Chip tone="waiting" icon="alert">Halted</Chip>, sub: `A key of ${LISTENER}` };
  return { title: "History", sub: "Clinic inbox" };
};

function Detail({ open, shape }: { open: Open; shape: "panel" | "page" | "inline" }) {
  if (isExec(open)) return <ExecDetail exec={EXECS[open]} shape={shape} />;
  if (open === "hook") return <HookDetail />;
  if (open === "schedule") return <ScheduleDetail />;
  if (open === "listener") return <ListenerDetail />;
  if (open === "history") return <HistoryDetail />;
  return null;
}

/** A: the panel beside the page. */
function Side({ open }: { open: Open }) {
  const t = titleOf(open);
  return (
    <aside className="pa-side" aria-label={t.title}>
      <header className="pa-side__head">
        <span className="pa-side__title">
          <small>{t.sub}</small>
          <b>{t.title}</b>
          {t.chip}
        </span>
        <CloseButton label="Close" onClick={() => proto.open("none")} />
      </header>
      <div className="pa-side__scroll">
        <Detail open={open} shape="panel" />
      </div>
    </aside>
  );
}

/** B: the page an opened thing becomes. */
function OwnPage({ open, back }: { open: Open; back: string }) {
  const t = titleOf(open);
  return (
    <div className="pa-own">
      <Button className="pa-own__back" variant="ghost" size="sm" icon="chevronLeft" onClick={() => proto.open("none")}>
        {back}
      </Button>
      <PageHeader title={t.title} count={t.chip} meta={<span className="small muted">{t.sub}</span>} actions={isExec(open) ? <ExecActions exec={EXECS[open]} /> : undefined} />
      <Detail open={open} shape="page" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Rows the lists are made of
// ---------------------------------------------------------------------------------------------------------------
function Line({ icon, tone, title, meta, chip, end, body, open, mark }: { icon?: IconName; tone?: IconTone; title: string; meta?: string; chip?: ReactNode; end?: ReactNode; body?: ReactNode; open?: Open; mark?: ReactNode }) {
  const p = useProto();
  const on = open !== undefined && p.open === open;
  const inline = p.variant === "C" && on;
  return (
    <>
      <div className="ac-list__row ac-mediarow ac-mediarow--row pm-row pa-line" data-on={on ? "" : undefined}>
        <span className="ac-mediarow__face">{mark ?? (icon && <Icon name={icon} size={16} tone={tone ?? "muted"} />)}</span>
        <span className="ac-mediarow__head">
          {open ? (
            <Button variant="link" className="pa-line__open" aria-expanded={p.variant === "C" ? on : undefined} onClick={() => proto.open(on ? "none" : open)}>
              {title}
            </Button>
          ) : (
            title
          )}
          {chip}
          {meta && <span className="ac-mediarow__meta">{meta}</span>}
        </span>
        {end && <span className="ac-mediarow__end ac-mediarow__end--wrap">{end}</span>}
        {body && <span className="ac-mediarow__body small muted">{body}</span>}
      </div>
      {inline && open && (
        <div className="pa-unfold">
          <Detail open={open} shape="inline" />
        </div>
      )}
    </>
  );
}

const ExecLine = ({ r, app }: { r: ExecRow; app?: boolean }) => (
  <Line
    mark={app ? <AppMark color={r.color as "green"} name={r.app} size={20} /> : <Icon name={RUN[r.state].icon} size={16} tone={RUN[r.state].tone} />}
    title={r.title}
    open={r.key}
    chip={<RunChip state={r.state} />}
    end={<span className="small muted">{r.started}</span>}
    body={[app ? r.app : "", r.fn, r.steps, `version ${r.version}`].filter(Boolean).join(" · ")}
  />
);

const KeyLine = ({ k, i }: { k: (typeof KEYS)[number]; i: number }) => (
  <Line icon={KEY_TONE(k.state).icon} tone={KEY_TONE(k.state).tone} title={k.key} open={i === 1 ? "listener" : undefined} chip={k.state === "Halted" ? <Chip tone="waiting">Halted</Chip> : undefined} end={<span className="small muted">since {k.since}</span>} body={[k.state, `${k.restarts} restarts in 24 hours`, k.last, k.line].filter(Boolean).join(" · ")} />
);

const HookLine = ({ thousand }: { thousand: boolean }) => (
  <Line icon="bolt" title={HOOK.name} open="hook" chip={<Chip tone="waiting">{thousand ? "1,000 halted calls" : "2 halted calls"}</Chip>} end={<span className="small muted">last call 9:41</span>} body={`Webhook · ${HOOK.signed} · ${thousand ? "48,211" : "3,204"} calls in 30 days`} />
);
const ScheduleLines = () => (
  <>
    <Line icon="clock" title="Send appointment reminders" end={<span className="small muted">Next tomorrow 8:00</span>} body="Schedule · Every day at 8:00" />
    <Line icon="pause" tone="warn" title="Copy new conversations" open="schedule" chip={<Chip tone="waiting">Paused</Chip>} end={<span className="small muted">last fired yesterday 16:25</span>} body="Schedule · Every 5 minutes · Paused by agentes.chat after 5 failed firings" />
  </>
);

function Banner({ state }: { state: AppState }) {
  if (state === "paused")
    return (
      <Notice tone="warn" icon="pause" title="Paused by Rafael Lima." action={<Button size="sm">Resume</Button>}>
        People can still read on its pages. Nothing else runs: steps that were running finish, and nothing new starts.
      </Notice>
    );
  if (state === "back")
    return (
      <Notice icon="replay" title="Running again since the suspension was lifted, today 9:30.">
        Nothing was cancelled. 3 executions go on from the step that was cut.
      </Notice>
    );
  if (state === "nobrowser")
    return (
      <Notice tone="warn" icon="computer" title="Waiting for its browser." action={<Button size="sm">Choose another computer</Button>}>
        The computer Office server is offline. 2 executions wait at a Visit.
      </Notice>
    );
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The Activity tab, three ways
// ---------------------------------------------------------------------------------------------------------------
const Stats = ({ counts = COUNTS }: { counts?: typeof COUNTS }) => (
  <dl className="pm-stats">
    {counts.map((r) => (
      <div key={r.key} className="pm-stat" data-state={r.key}>
        <dd>{num(r.n)}</dd>
        <dt>{STATE_WORD[r.key]}</dt>
      </div>
    ))}
  </dl>
);
const Sec = ({ title, count, aside, children }: { title: string; count?: ReactNode; aside?: ReactNode; children: ReactNode }) => (
  <section className="pm-sec" aria-label={title}>
    <GroupHeading title={title} count={count} aside={aside} />
    {children}
  </section>
);
const attention = (r: ExecRow) => r.state === "halted";

/** A: sections, and the panel. */
function ActivityA() {
  const p = useProto();
  return (
    <div className="pm-secs">
      <Stats />
      <Sec title="Needs a person" count={num(p.thousand ? 1004 : 6)}>
        <List aria-label="Needs a person">
          {CLINIC_ROWS.filter(attention).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
          <HookLine thousand={p.thousand} />
          {KEYS[1] && <KeyLine k={KEYS[1]} i={1} />}
          <Line icon="pause" tone="warn" title="Copy new conversations" open="schedule" chip={<Chip tone="waiting">Paused</Chip>} body="Schedule · Paused by agentes.chat after 5 failed firings" />
        </List>
      </Sec>
      <Sec title="Executions" count={num(1303)} aside={<Button size="sm">All executions</Button>}>
        <List aria-label="Executions">
          {CLINIC_ROWS.filter((r) => !attention(r)).slice(0, 5).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
        </List>
      </Sec>
      <Sec title="Listeners" count={KEYS.length}>
        <List aria-label="Listeners">
          {KEYS.map((k, i) => (
            <KeyLine key={k.key} k={k} i={i} />
          ))}
        </List>
      </Sec>
      <Sec title="Schedules and webhooks" count={3}>
        <List aria-label="Schedules and webhooks">
          <ScheduleLines />
          <HookLine thousand={p.thousand} />
        </List>
      </Sec>
      <Sec title="History" aside={<Button size="sm" onClick={() => proto.open("history")}>All history</Button>}>
        <List aria-label="History">
          {HISTORY.slice(0, 3).map((h) => (
            <Line key={h.at} title={h.what} end={<span className="small muted">{h.at}</span>} body={h.who} />
          ))}
        </List>
      </Sec>
    </div>
  );
}

/** The second app, shown when what is open is one of its executions: the same three ways, on a shorter list. */
function ActivityTax() {
  const p = useProto();
  if (p.variant === "B" || p.variant === "D") return <OwnPage open={p.open} back="Activity" />;
  const fired = <Line icon="clock" title="Nightly filings" end={<span className="small muted">Next today 22:00</span>} body="Schedule · Every day at 22:00 · started 38 executions yesterday" />;
  if (p.variant === "C")
    return (
      <div className="pm-stack">
        <Toolbar label="Filters" search={<SearchField placeholder="Find in the activity" aria-label="Find in the activity" defaultValue="" clearLabel="Clear" />}>
          <Segmented size="sm" label="Kind" value="all" onValueChange={() => {}} options={KINDS} />
        </Toolbar>
        <List aria-label="Activity, newest first">
          {TAX_ROWS.slice(0, 2).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
          {fired}
          {TAX_ROWS.slice(2).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
        </List>
      </div>
    );
  return (
    <div className="pm-secs">
      <Stats counts={TAX_COUNTS} />
      <Sec title="Needs a person" count={2}>
        <List aria-label="Needs a person">
          {TAX_ROWS.slice(0, 2).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
        </List>
      </Sec>
      <Sec title="Executions" count={num(420)} aside={<Button size="sm">All executions</Button>}>
        <List aria-label="Executions">
          {TAX_ROWS.slice(2).map((r) => (
            <ExecLine key={r.id} r={r} />
          ))}
        </List>
      </Sec>
      <Sec title="Schedules and webhooks" count={1}>
        <List aria-label="Schedules and webhooks">{fired}</List>
      </Sec>
    </div>
  );
}

const LISTS = [
  { value: "executions" as const, label: "Executions", n: 1303 },
  { value: "listeners" as const, label: "Listeners", n: 4, alert: 1 },
  { value: "hooks" as const, label: "Webhooks", n: 1, alert: 2 },
  { value: "schedules" as const, label: "Schedules", n: 2, alert: 1 },
  { value: "history" as const, label: "History" },
];
const STATES = [
  { value: "all", label: "All" },
  { value: "halted", label: "Halted" },
  { value: "running", label: "Running" },
  { value: "waiting", label: "Waiting" },
  { value: "done", label: "Done" },
];

function ExecList({ rows, app }: { rows: ExecRow[]; app?: boolean }) {
  const [q, setQ] = useState("");
  const [state, setState] = useState("all");
  const [which, setWhich] = useState("all");
  const shown = rows.filter((r) => (state === "all" || r.state === state || (state === "waiting" && r.state === "sleeping")) && (which === "all" || r.app === which) && r.title.toLowerCase().includes(q.toLowerCase()));
  const apps = [...new Set(rows.map((r) => r.app))];
  return (
    <div className="pm-stack">
      <Toolbar label="Filters" search={<SearchField placeholder="Find by title" aria-label="Find by title" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} clearLabel="Clear" />}>
        {app && <Select size="sm" aria-label="App" value={which} onValueChange={setWhich} options={[{ value: "all", label: "Every app" }, ...apps.map((a) => ({ value: a, label: a }))]} />}
        <Segmented size="sm" label="State" value={state} onValueChange={setState} options={STATES} />
      </Toolbar>
      {shown.length === 0 ? (
        <p className="pm-none">No execution matches.</p>
      ) : (
        <List aria-label="Executions">
          {shown.map((r) => (
            <ExecLine key={r.id} r={r} app={app} />
          ))}
        </List>
      )}
      <span className="pa-acts">
        <Button size="sm">Show 50 more</Button>
        <span className="small muted">Detail is kept 30 days after an execution ends, the bare row a year.</span>
      </span>
    </div>
  );
}

/** B: a list per kind, picked on the left. */
function ActivityB() {
  const p = useProto();
  if (p.open !== "none") return <OwnPage open={p.open} back="Activity" />;
  return (
    <div className="pa-rail">
      <nav className="pa-rail__nav" aria-label="Kinds of activity">
        {LISTS.map((l) => (
          <ListRow key={l.value} title={l.label} aria-current={p.list === l.value ? "true" : undefined} onClick={() => proto.list(l.value)} trailing={l.alert ? <Chip tone="waiting">{l.alert}</Chip> : l.n ? <CountChip size="sm">{num(l.n)}</CountChip> : undefined} />
        ))}
      </nav>
      <div className="pa-rail__main">
        {p.list === "executions" && (
          <>
            <Stats />
            <ExecList rows={CLINIC_ROWS} />
          </>
        )}
        {p.list === "listeners" && (
          <List aria-label="Listeners">
            {KEYS.map((k, i) => (
              <KeyLine key={k.key} k={k} i={i} />
            ))}
          </List>
        )}
        {p.list === "hooks" && (
          <List aria-label="Webhooks">
            <HookLine thousand={p.thousand} />
          </List>
        )}
        {p.list === "schedules" && (
          <List aria-label="Schedules">
            <ScheduleLines />
          </List>
        )}
        {p.list === "history" && <HistoryDetail />}
      </div>
    </div>
  );
}

const KINDS = [
  { value: "all", label: "Everything" },
  { value: "attention", label: "Needs a person" },
  { value: "exec", label: "Executions" },
  { value: "call", label: "Calls and firings" },
  { value: "listener", label: "Listeners" },
  { value: "change", label: "Changes" },
];

/** C: one stream, newest first. */
function ActivityC() {
  const p = useProto();
  const [kind, setKind] = useState("all");
  const show = (k: string, needs?: boolean) => kind === "all" || kind === k || (kind === "attention" && needs);
  const [h0, h1, h2] = HISTORY;
  return (
    <div className="pm-stack">
      <Toolbar label="Filters" search={<SearchField placeholder="Find in the activity" aria-label="Find in the activity" defaultValue="" clearLabel="Clear" />}>
        <Segmented size="sm" label="Kind" value={kind} onValueChange={setKind} options={KINDS} />
      </Toolbar>
      <List aria-label="Activity, newest first">
        {show("call", true) && <HookLine thousand={p.thousand} />}
        {show("exec") && CLINIC_ROWS[2] && <ExecLine r={CLINIC_ROWS[2]} />}
        {show("change") && h0 && <Line icon="person" title={h0.what} end={<span className="small muted">{h0.at}</span>} body={h0.who} />}
        {show("exec", true) && CLINIC_ROWS[0] && <ExecLine r={CLINIC_ROWS[0]} />}
        {show("exec") && CLINIC_ROWS.slice(3, 5).map((r) => <ExecLine key={r.id} r={r} />)}
        {show("call") && <Line icon="clock" title="Send appointment reminders fired" end={<span className="small muted">Today 8:00</span>} body="Schedule · Done in 0.8 s · started 14 executions" />}
        {show("listener", true) && KEYS[1] && <KeyLine k={KEYS[1]} i={1} />}
        {show("listener") && KEYS[2] && <KeyLine k={KEYS[2]} i={2} />}
        {show("call", true) && <Line icon="pause" tone="warn" title="Copy new conversations" open="schedule" chip={<Chip tone="waiting">Paused</Chip>} end={<span className="small muted">Yesterday 16:25</span>} body="Schedule · Paused by agentes.chat after 5 failed firings" />}
        {show("change") && h2 && <Line icon="person" title={h2.what} end={<span className="small muted">{h2.at}</span>} body={h2.who} />}
        {show("exec", true) && CLINIC_ROWS[1] && <ExecLine r={CLINIC_ROWS[1]} />}
        {show("exec") && CLINIC_ROWS.slice(5).map((r) => <ExecLine key={r.id} r={r} />)}
        {show("change") && h1 && HISTORY.slice(3).map((h) => <Line key={h.at} icon="person" title={h.what} end={<span className="small muted">{h.at}</span>} body={h.who} />)}
      </List>
      <span className="pa-acts">
        <Button size="sm">Show older</Button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The pages around it
// ---------------------------------------------------------------------------------------------------------------
const APP_FACTS: LineFact[] = [
  { key: "owner", icon: "person", text: "Owner Marina Costa" },
  { key: "version", icon: "layers", text: "Version 7 is live" },
  { key: "by", icon: "agent", text: "Built by Ada" },
];
const TABS = [
  { value: "reach", label: "Reach", count: 9 },
  { value: "tools", label: "Tools", count: 3 },
  { value: "versions", label: "Versions", count: 7 },
  { value: "activity", label: "Activity" },
  { value: "data", label: "Data" },
];

function Split({ children }: { children: ReactNode }) {
  const p = useProto();
  const side = p.variant === "A" && p.open !== "none";
  return (
    <section className="pm-page pa-frame" data-side={side ? "" : undefined} aria-label="Prototype">
      <div className="pa-frame__main pm-scroll">{children}</div>
      {side && <Side open={p.open} />}
    </section>
  );
}

const TAX_FACTS: LineFact[] = [
  { key: "owner", icon: "person", text: "Owner Rafael Lima" },
  { key: "version", icon: "layers", text: "Version 12 is live" },
  { key: "by", icon: "agent", text: "Built by Atlas" },
];
const TAX_TABS = [
  { value: "reach", label: "Reach", count: 4 },
  { value: "tools", label: "Tools", count: 6 },
  { value: "versions", label: "Versions", count: 12 },
  { value: "activity", label: "Activity" },
  { value: "data", label: "Data" },
];

function AppScreen() {
  const p = useProto();
  const tax = p.open === "long" || p.open === "live";
  const name = tax ? "Tax filings" : "Clinic inbox";
  const halted = tax ? "1 halted" : p.thousand ? "1,003 halted" : "5 halted";
  return (
    <Split>
      <div className="page page--mid">
        <PageHeader
          className="pm-apphead"
          lead={
            <span className="pm-apphead__lead">
              <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Every app" />
              <AppMark color={tax ? "blue" : "green"} name={name} size={28} />
            </span>
          }
          title={name}
          count={
            p.state === "paused" ? (
              <Chip tone="waiting" icon="pause">
                Paused
              </Chip>
            ) : (
              <Chip tone="done" icon="check">
                Live
              </Chip>
            )
          }
          meta={<FactLine facts={tax ? TAX_FACTS : APP_FACTS} />}
          actions={<Button>{p.state === "paused" ? "Resume" : "Pause"}</Button>}
        />
        <Banner state={p.state} />
        <Tabs label={`Manage ${name}`} value="activity" onValueChange={() => {}} items={(tax ? TAX_TABS : TABS).map((t) => (t.value === "activity" ? { ...t, label: `Activity · ${halted}` } : t))}>
          <TabPanel value="activity">{tax ? <ActivityTax /> : p.variant === "D" ? p.open !== "none" ? <OwnPage open={p.open} back="Activity" /> : <ActivityA /> : p.variant === "A" ? <ActivityA /> : p.variant === "B" ? <ActivityB /> : <ActivityC />}</TabPanel>
        </Tabs>
      </div>
    </Split>
  );
}

/** The one list across every app, for whoever manages apps. */
function AllScreen() {
  const p = useProto();
  return (
    <Split>
      <div className="page page--mid">
        {(p.variant === "B" || p.variant === "D") && p.open !== "none" ? (
          <OwnPage open={p.open} back="Executions" />
        ) : (
          <>
            <PageHeader title="Executions" meta={<span className="small muted">Of every app in the workspace, by the platform's own states. A title is whatever its app called it.</span>} />
            {p.as === "holder" && (
              <Notice icon="eyeOff" title="You see every app's executions as facts.">
                Content shows only for the apps shared with you.
              </Notice>
            )}
            <ExecList rows={ALL_ROWS} app />
          </>
        )}
      </div>
    </Split>
  );
}

/** A person who does not manage the app, on their own page of what it read in their name. */
function MineScreen() {
  const [open, setOpen] = useState(true);
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader
          lead={<AppMark color="green" name="Clinic inbox" size={28} />}
          title="Clinic inbox"
          meta={<span className="small muted">Settings, your account, Workspace apps</span>}
        />
        <Sec title="What it read in your name" count={3}>
          <List aria-label="What it read in your name">
            <Line icon="eye" title="#support, 14 messages" end={<span className="small muted">Today 8:00</span>} body={<Button variant="link" onClick={() => setOpen(true)}>While you were away, started by the schedule Morning digest</Button>} />
            <Line icon="eye" title="Drive › Clients, 2 files" end={<span className="small muted">Today 8:00</span>} body={<Button variant="link" onClick={() => setOpen(true)}>While you were away, started by the schedule Morning digest</Button>} />
            <Line icon="eye" title="#support, 3 messages" end={<span className="small muted">Yesterday 17:12</span>} body="While you used its page" />
          </List>
        </Sec>
      </div>
      <Dialog open={open} onOpenChange={setOpen} title="What started this read" leading={<AppMark color="green" name="Clinic inbox" size={28} />}>
        <DialogBody>
          <dl className="pa-dl">
            <dt>Started by</dt>
            <dd>{MINE.started}</dd>
            <dt>When</dt>
            <dd>{MINE.when}</dd>
            <dt>How it ended</dt>
            <dd>{MINE.ended}</dd>
            <dt>Read in your name</dt>
            <dd>
              {MINE.reads.map((r) => (
                <span key={r.place}>
                  {r.place}, {r.n}
                </span>
              ))}
            </dd>
          </dl>
          <p className="pa-quiet">Its steps and what it did with what it read are for the app's owner, Marina Costa.</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setOpen(false)}>Close</Button>
          <Button variant="danger">Take your view back</Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}

const RAFAEL = <Avatar name="Rafael Lima" />;
/** The hand-off of a Visit, posted in a channel as the app. */
function ChatScreen() {
  const [took, setTook] = useState(false);
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid pa-chat">
        <PageHeader title="# filings" />
        <DayDivider>Today</DayDivider>
        <Message avatar={<AppMark color="blue" name="Tax filings" size={32} />} author={<span className="pa-iconline">Tax filings <Chip>App</Chip></span>} time="9:41 AM">
          <MessageText>The portal asks for a code sent to a phone. I cannot go on with the November filing for Mercearia Dois Irmãos.</MessageText>
          <div className="pa-card">
            <span className="pa-card__h pa-iconline">
              <Icon name="computer" size={16} tone="muted" />
              <b>A browser waits for a person</b>
            </span>
            <span className="small muted">On Office server, at portal.example.gov. It is kept for 20 minutes.</span>
            {took ? (
              <span className="small muted">You are in control. Give it back when the page shows "Bem-vindo".</span>
            ) : (
              <span className="pa-acts">
                <Button size="sm" variant="primary" onClick={() => setTook(true)}>
                  Take control
                </Button>
                <Button size="sm">Watch</Button>
                <Button size="sm" variant="link" icon="external">
                  Its execution
                </Button>
              </span>
            )}
          </div>
        </Message>
        {took && (
          <Message own avatar={RAFAEL} author="Rafael Lima" time="9:44 AM">
            <MessageText>Typed the code, giving it back.</MessageText>
          </Message>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The phone, drawn by hand
// ---------------------------------------------------------------------------------------------------------------
function Phone({ title, note, bar, children }: { title: string; note: string; bar: string; children: ReactNode }) {
  return (
    <figure className="pm-phone">
      <figcaption>
        <b>{title}</b>
        <small>{note}</small>
      </figcaption>
      <div className="pm-phone__screen">
        <div className="pm-phone__bar">
          <Icon name="chevronLeft" />
          <b>{bar}</b>
          <Icon name="more" />
        </div>
        <div className="pm-phone__body">{children}</div>
      </div>
    </figure>
  );
}
const PItem = ({ icon, tone, title, lines }: { icon: IconName; tone?: IconTone; title: string; lines: string[] }) => (
  <div className="pm-phone__item">
    <Icon name={icon} tone={tone ?? "muted"} size={16} />
    <span>
      <b>{title}</b>
      {lines.map((l) => (
        <small key={l}>{l}</small>
      ))}
    </span>
  </div>
);
const Fake = ({ primary, children }: { primary?: boolean; children: ReactNode }) => (
  <span className="pm-phone__btn" data-primary={primary || undefined}>
    {children}
  </span>
);

function Phones() {
  const e = EXECS.halted;
  const s3 = e.steps[2];
  return (
    <div className="pm-phones">
      <p>
        The phone, drawn by hand at 390 wide. These are not the phone app's own parts, only how each thing would sit. A phone has no room for a panel or a second column, so every variant
        becomes the same thing there: a list, and a pushed screen for what you tap.
      </p>
      <div className="pm-phones__row">
        <Phone title="1. Activity" note="What needs a person first, then one row a kind that pushes its list." bar="Clinic inbox">
          <div className="pm-phone__seg">
            <span>Reach</span>
            <span>Tools</span>
            <span>Versions</span>
            <span data-on="">Activity · 5</span>
          </div>
          <b>Needs a person</b>
          <PItem icon="alert" tone="danger" title="Reminder for Ana Souza, tomorrow 9:00" lines={["Halted · today 8:00"]} />
          <PItem icon="bolt" title="Messages from Meta" lines={["2 halted calls"]} />
          <PItem icon="alert" tone="danger" title="+55 11 5550 0178" lines={["Listener · halted since 3:40"]} />
          <b>Everything</b>
          <PItem icon="play" title="Executions" lines={["3 running · 12 sleeping · 2 waiting"]} />
          <PItem icon="plug" title="Listeners" lines={["4 keys, 1 halted"]} />
          <PItem icon="clock" title="Schedules and webhooks" lines={["1 paused by agentes.chat"]} />
          <PItem icon="list" title="History" lines={["Retried 1 execution · today 9:02"]} />
        </Phone>
        <Phone title="2. One execution" note="Its facts, its buttons under the thumb, then a row a step. A long run of done steps is one row." bar="Execution">
          <b className="pm-phone__h">{e.title}</b>
          <small>Halted · started by a schedule · version 7</small>
          <div className="pm-phone__card">
            <b>{e.why}</b>
            <small>It waits for a person.</small>
            <div className="pm-phone__pair">
              <Fake>Cancel</Fake>
              <Fake primary>Retry</Fake>
            </div>
          </div>
          {e.steps.map((s) => (
            <PItem key={s.id} icon={STEP[s.state].icon} tone={STEP[s.state].tone} title={s.name} lines={[stepMeta(s) || STEP_WORD[s.state]]} />
          ))}
        </Phone>
        <Phone title="3. One step" note="A pushed screen. A long error shows its first lines and opens whole on a screen of its own." bar="Step 3 of 5">
          <b className="pm-phone__h">{s3?.name}</b>
          <small>Failed · 4 attempts · 8:00:01 to 8:10:31</small>
          <div className="pm-phone__card">
            <b>{s3?.errorClass}</b>
            <small className="pa-mono">{s3?.error?.split("\n").slice(0, 2).join(" ")}</small>
            <small>Show all 4 lines</small>
          </div>
          <b>Outside calls</b>
          <PItem icon="globe" title="POST graph.facebook.com" lines={["404 · 84 ms"]} />
          <b>Changes to its data</b>
          <PItem icon="database" title="1 row added in messages" lines={[]} />
          <b>What the code logged</b>
          <small className="pa-mono">{s3?.logs.join(" / ")}</small>
        </Phone>
        <Phone title="4. A webhook's calls" note="Halted calls grouped by what went wrong. The address can be copied, not made anew: that is done on the web." bar="Messages from Meta">
          <div className="pm-phone__card">
            <b>812 calls halted</b>
            <small>The app's code threw · since yesterday 23:02</small>
            <div className="pm-phone__pair">
              <Fake>Discard</Fake>
              <Fake primary>Retry 812</Fake>
            </div>
          </div>
          <b>Calls</b>
          {HOOK_CALLS.slice(0, 5).map((c) => (
            <PItem key={c.id} icon={c.outcome === "Handled" ? "check" : "alert"} tone={c.outcome === "Handled" ? "ok" : "danger"} title={`${c.outcome} · ${c.status}`} lines={[`${c.at} · ${c.bytes}`, c.why ?? ""].filter(Boolean)} />
          ))}
        </Phone>
        <Phone title="5. A Visit" note="The commands as on the web. Watch opens the full-screen viewer the phone already has for an agent's screen, view only." bar="Step 2 of 3">
          <b className="pm-phone__h">Read the entries on the portal</b>
          <small>Running · a browser waits for a person</small>
          <div className="pm-phone__card">
            <b>Live on portal.example.gov</b>
            <small>Held for a person since 9:41.</small>
            <div className="pm-phone__pair">
              <Fake primary>Watch</Fake>
            </div>
          </div>
          {EXECS.live.steps[1]?.visit?.commands.map((c) => (
            <PItem key={c.verb + c.target} icon={c.bad ? "alert" : "pointer"} tone={c.bad ? "danger" : "muted"} title={c.verb} lines={[c.target, c.bad ?? dur(c.ms)].filter(Boolean)} />
          ))}
        </Phone>
      </div>
      <p>
        Left out on the phone: making a new webhook address, the filters of the list across every app beyond its state, the two columns of an execution, and a Visit's live picture inside the
        page (it opens the viewer instead).
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The bar and the root
// ---------------------------------------------------------------------------------------------------------------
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
  const lists = p.screen === "activity" || p.screen === "all";
  return (
    <div className="pa-dock">
      <div className="pm-gist">{lists ? v?.gist : "This screen is the same in the three variants."}</div>
      {/* biome-ignore-start lint: the prototype's own bar, apart from the design it shows */}
      <div className="pm-switch">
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
        {lists && (
          <select aria-label="Open" value={p.open} onChange={(e) => proto.open(e.target.value as Open)}>
            {OPENS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {p.screen === "activity" && (
          <select aria-label="State" value={p.state} onChange={(e) => proto.state(e.target.value as AppState)}>
            {APP_STATES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {lists && (
          <>
            <button type="button" aria-pressed={p.as === "holder"} onClick={() => proto.as(p.as === "holder" ? "owner" : "holder")}>
              Outsider
            </button>
            <button type="button" aria-pressed={p.thousand} onClick={() => proto.thousand(!p.thousand)}>
              1,000 calls
            </button>
          </>
        )}
      </div>
      {/* biome-ignore-end lint: the prototype's own bar */}
    </div>
  );
}

function ScreenOf() {
  const p = useProto();
  if (p.screen === "activity") return <AppScreen />;
  if (p.screen === "all") return <AllScreen />;
  if (p.screen === "mine") return <MineScreen />;
  if (p.screen === "chat") return <ChatScreen />;
  return null;
}

/** Mounted once by the sidebar: everything the prototype draws, over the product's own page. */
export function ProtoActivityRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (p.on) setPages(document.querySelector(".shell__pages"));
  }, [p.on]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(<ScreenOf />, pages)}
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
