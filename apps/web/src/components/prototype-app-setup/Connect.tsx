// PROTOTYPE, throwaway: never merged. The one platform dialog that connects an App account, three ways:
//   A  One form           every field in sight, each typed or pointed at a Vault item
//   B  Steps              where the values come from, then a group of fields at a time, then the check
//   C  A row per field    a list of fields with their state, one open at a time
import { AppMark, Button, Chip, Dialog, DialogBody, DialogFooter, Field, FormStack, Icon, Input, Notice, Radio, RadioGroup, Select } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { ACCTS, type Acct, type AcctField, VAULT_ITEMS } from "./data";
import { proto, type Step, useProto } from "./store";

type Val = { mode: "empty" | "typed" | "vault" | "file"; text?: string; item?: string };
type Vals = Record<string, Val>;

const preset = (a: Acct, step: Step): Vals =>
  Object.fromEntries(
    a.fields.map((f): [string, Val] => {
      if (step === "start") return [f.key, { mode: "empty" }];
      const whole = step !== "mid";
      if (f.kind === "file") return [f.key, whole || a.key === "portal" ? { mode: "file", text: "clinica-vida-a1.pfx · 3.4 kB" } : { mode: "empty" }];
      if (f.vault) return [f.key, { mode: "vault", item: `${a.key === "portal" ? "Unimed Leste portal" : "Billing system, service login"} › ${f.vault}` }];
      if (f.typed) return [f.key, { mode: "typed", text: f.typed }];
      return [f.key, whole ? { mode: "typed", text: f.kind === "plain" ? "outpatient" : "••••••••••••" } : { mode: "empty" }];
    }),
  );
const isSet = (v?: Val) => !!v && v.mode !== "empty";
const hidden = (f: AcctField) => f.kind === "secret" || f.kind === "readable" || f.kind === "filepass";
const VAULT_OPTIONS = VAULT_ITEMS.flatMap((i) => i.fills.map((what) => ({ value: `${i.name} › ${what}`, label: what, group: `${i.name} (${i.whose})` })));

/** One field's control: typed, pointed at a Vault item, or a certificate file. */
function Control({ f, v, onChange }: { f: AcctField; v: Val; onChange: (v: Val) => void }) {
  if (f.kind === "file")
    return v.mode === "file" ? (
      <span className="ps-picked">
        <Icon name="file" size={16} tone="muted" />
        <span>{v.text}</span>
        <Button variant="link" onClick={() => onChange({ mode: "empty" })}>
          Remove
        </Button>
      </span>
    ) : (
      <span className="pa-acts">
        <Button icon="upload" onClick={() => onChange({ mode: "file", text: "clinica-vida-a1.pfx · 3.4 kB" })}>
          Choose a file
        </Button>
        <span className="small muted">A .pfx or .p12 file</span>
      </span>
    );
  if (v.mode === "vault")
    return (
      <span className="ps-picked">
        <Icon name="shield" size={16} tone="muted" />
        <span>{v.item}</span>
        <Button variant="link" onClick={() => onChange({ mode: "empty" })}>
          Type it instead
        </Button>
      </span>
    );
  return (
    <span className="ps-ctl">
      <Input type={hidden(f) ? "password" : "text"} value={v.text ?? ""} onChange={(e) => onChange(e.target.value ? { mode: "typed", text: e.target.value } : { mode: "empty" })} autoComplete="off" />
      {f.kind !== "filepass" && <Select size="sm" aria-label={`Point ${f.label} at a Vault item`} placeholder="From the Vault" value={undefined} onValueChange={(item) => onChange({ mode: "vault", item })} options={VAULT_OPTIONS} />}
    </span>
  );
}

const Readable = () => (
  <Chip tone="waiting" icon="eye">
    The app can read this value itself
  </Chip>
);
const labelOf = (f: AcctField) => (f.kind === "readable" ? <span className="pa-iconline">{f.label}</span> : f.label);

function OneField({ f, vals, set }: { f: AcctField; vals: Vals; set: (k: string, v: Val) => void }) {
  return (
    <Field label={labelOf(f)} labelAside={f.kind === "readable" ? <Readable /> : undefined} example={f.kind === "file" ? "Its key stays on the server. It is shown to these addresses and signs what the app asks it to sign." : f.example}>
      <Control f={f} v={vals[f.key] ?? { mode: "empty" }} onChange={(v) => set(f.key, v)} />
    </Field>
  );
}

/** What stands above the fields in every variant: whose it is, where it goes, and why it is asked again. */
function Lead({ a, reconnect }: { a: Acct; reconnect: boolean }) {
  return (
    <>
      {reconnect && (
        <Notice tone="warn" icon="alert" title="It stopped working on 12 Dec.">
          {a.key === "portal" ? "The certificate ran out. Everything else is kept: replace only what changed." : "The service refused the token. Everything else is kept: replace only what changed."}
        </Notice>
      )}
      <p className="ps-where">
        <Icon name="globe" size={16} tone="muted" />
        <span>
          Used only toward <b>{a.hosts.join(" and ")}</b>. No other address gets it.
        </span>
      </p>
    </>
  );
}

const KeyField = ({ a }: { a: Acct }) =>
  a.many ? (
    <Field label={a.many.word} example={`${a.many.example}. The app tells its accounts apart by this.`}>
      <Input defaultValue="unimed-leste" />
    </Field>
  ) : null;

/** The end of every variant: the check call running, what it answered, or how it failed. */
function Outcome({ a, step }: { a: Acct; step: Step }) {
  if (step === "checking")
    return (
      <Notice icon="refresh" title="Saved. Checking it now.">
        Calling {a.check}.
      </Notice>
    );
  if (step === "done")
    return (
      <div className="ps-done">
        <Icon name="check" size={20} tone="ok" />
        <b>Connected as {a.as}</b>
        <span className="small muted">That is what {a.hosts[0]} answered to the app's check. Whoever manages apps and you can replace or disconnect it on the app's Reach tab.</span>
      </div>
    );
  return (
    <Notice tone="danger" icon="alert" title="The check failed, so it is not connected." action={<Button size="sm">Connect without the check</Button>}>
      {a.hosts[0]} answered 401 to {a.check}. What you entered is still here.
    </Notice>
  );
}

const groupsOf = (a: Acct) => [...new Set(a.fields.map((f) => f.group))].map((g) => ({ name: g, fields: a.fields.filter((f) => f.group === g) }));

// ---------------------------------------------------------------------------------------------------------------
// A: one form
// ---------------------------------------------------------------------------------------------------------------
function FormBody({ a, vals, set, fill }: { a: Acct; vals: Vals; set: (k: string, v: Val) => void; fill?: boolean }) {
  const groups = groupsOf(a);
  const can = a.fields.filter((f) => f.vault);
  return (
    <FormStack>
      {fill && can.length > 1 && (
        <Field label="Fill from a Vault item" example="It fills what it can and you type the rest. The account keeps a pointer to the item, never a copy.">
          <Select
            placeholder="Choose an item"
            value={undefined}
            onValueChange={(id) => {
              const item = VAULT_ITEMS.find((i) => i.id === id);
              for (const f of can) if (item && f.vault && item.fills.includes(f.vault)) set(f.key, { mode: "vault", item: `${item.name} › ${f.vault}` });
            }}
            options={VAULT_ITEMS.map((i) => ({ value: i.id, label: i.name, description: `${i.whose}. Fills ${i.fills.join(", ")}: ${can.filter((f) => f.vault && i.fills.includes(f.vault)).length} of ${a.fields.length} fields` }))}
          />
        </Field>
      )}
      <KeyField a={a} />
      {groups.map((g) => (
        <FormStack key={g.name}>
          {groups.length > 2 && <b className="ps-group">{g.name}</b>}
          {g.fields.map((f) => (
            <OneField key={f.key} f={f} vals={vals} set={set} />
          ))}
        </FormStack>
      ))}
    </FormStack>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// B: steps
// ---------------------------------------------------------------------------------------------------------------
function StepsBody({ a, vals, set, at, source, setSource }: { a: Acct; vals: Vals; set: (k: string, v: Val) => void; at: number; source: string; setSource: (s: string) => void }) {
  const groups = groupsOf(a);
  const total = groups.length + 1;
  const head = (
    <p className="ps-steps" aria-live="polite">
      <b>
        Step {at + 1} of {total}
      </b>
      <span>{at === 0 ? "Where the values come from" : groups[at - 1]?.name}</span>
      <span className="ps-steps__bar" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of marks
          <i key={i} data-on={i <= at ? "" : undefined} />
        ))}
      </span>
    </p>
  );
  if (at === 0)
    return (
      <FormStack>
        {head}
        <KeyField a={a} />
        <RadioGroup value={source} onValueChange={setSource} aria-label="Where the values come from" className="ps-choices">
          <label className="ps-choice">
            <Radio value="type" />
            <span>
              <b>Type them</b>
              <small>{a.fields.length} fields, kept by agentes.chat for this account alone.</small>
            </span>
          </label>
          {VAULT_ITEMS.map((i) => (
            <label key={i.id} className="ps-choice">
              <Radio value={i.id} />
              <span>
                <b>{i.name}</b>
                <small>
                  A Vault item, {i.whose.toLowerCase()}. Fills {i.fills.join(", ")}: {Math.min(i.fills.length, a.fields.length)} of {a.fields.length} fields. The account keeps a pointer to it, never a copy.
                </small>
              </span>
            </label>
          ))}
        </RadioGroup>
      </FormStack>
    );
  const g = groups[at - 1];
  return (
    <FormStack>
      {head}
      {g?.fields.map((f) => (
        <OneField key={f.key} f={f} vals={vals} set={set} />
      ))}
    </FormStack>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// C: a row per field
// ---------------------------------------------------------------------------------------------------------------
function RowsBody({ a, vals, set, open, setOpen }: { a: Acct; vals: Vals; set: (k: string, v: Val) => void; open: string | null; setOpen: (k: string | null) => void }) {
  const said = (f: AcctField, v?: Val): ReactNode => {
    if (!isSet(v)) return <span className="ps-unset">Not set</span>;
    if (v?.mode === "vault") return `From the Vault: ${v.item}`;
    if (v?.mode === "file") return v.text;
    return hidden(f) ? "Typed, hidden" : v?.text;
  };
  return (
    <FormStack>
      <KeyField a={a} />
      <ul className="ps-rows">
        {a.fields.map((f) => {
          const v = vals[f.key];
          const on = open === f.key;
          return (
            <li key={f.key} data-on={on ? "" : undefined}>
              <span className="ps-rows__line">
                <Icon name={isSet(v) ? "check" : "dash"} size={16} tone={isSet(v) ? "ok" : "faint"} />
                <span className="ps-rows__name">
                  <b>{f.label}</b>
                  <small>{said(f, v)}</small>
                </span>
                {f.kind === "readable" && <Readable />}
                {!on && (
                  <Button size="sm" onClick={() => setOpen(f.key)}>
                    {isSet(v) ? "Change" : "Set"}
                  </Button>
                )}
              </span>
              {on && (
                <div className="ps-rows__edit">
                  <Control f={f} v={v ?? { mode: "empty" }} onChange={(nv) => set(f.key, nv)} />
                  {f.kind === "file" && <span className="small muted">Its key stays on the server.</span>}
                  <span className="pa-acts">
                    <Button size="sm" variant="primary" onClick={() => setOpen(null)}>
                      Done
                    </Button>
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </FormStack>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------------------------------------------
export function ConnectDialog() {
  const p = useProto();
  const a = ACCTS[p.acct];
  const reconnect = p.why === "reconnect";
  const start = reconnect && p.step === "start" ? "mid" : p.step;
  const [vals, setVals] = useState<Vals>(() => preset(a, reconnect ? "done" : start));
  const set = (k: string, v: Val) => setVals((x) => ({ ...x, [k]: v }));
  const groups = groupsOf(a);
  const [at, setAt] = useState(start === "start" ? 0 : start === "mid" ? Math.min(3, groups.length) : groups.length);
  const [source, setSource] = useState(start === "start" ? "type" : "v1");
  const [open, setOpen] = useState<string | null>(start === "mid" ? (a.fields.find((f) => !isSet(preset(a, "mid")[f.key]))?.key ?? null) : null);
  const [step, setStep] = useState<Step>(start);
  const filled = a.fields.filter((f) => isSet(vals[f.key])).length;
  const over = step === "done";
  const last = p.variant !== "B" || at === groups.length;
  const go = () => setStep("done");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && proto.close()}
      title={`${reconnect ? "Reconnect" : "Connect"} ${a.name}`}
      leading={<AppMark color="green" name="Clinic inbox" size={28} />}
      description={over ? undefined : `For Clinic inbox. ${a.whose}. agentes.chat keeps what you enter, and the app's code never sees it unless a field says so.`}
    >
      <DialogBody>
        {over ? (
          <Outcome a={a} step="done" />
        ) : (
          <FormStack>
            <Lead a={a} reconnect={reconnect} />
            {(step === "checking" || step === "failed") && <Outcome a={a} step={step} />}
            {p.variant === "A" && <FormBody a={a} vals={vals} set={set} />}
            {p.variant === "B" && <StepsBody a={a} vals={vals} set={set} at={at} source={source} setSource={setSource} />}
            {(p.variant === "C" || (p.variant === "D" && reconnect)) && <RowsBody a={a} vals={vals} set={set} open={open} setOpen={setOpen} />}
            {p.variant === "D" && !reconnect && <FormBody a={a} vals={vals} set={set} fill />}
          </FormStack>
        )}
      </DialogBody>
      <DialogFooter>
        {over ? (
          <Button variant="primary" onClick={proto.close}>
            Done
          </Button>
        ) : (
          <>
            <span className="ps-foot small muted">
              {filled} of {a.fields.length} set
            </span>
            {p.variant === "B" && at > 0 ? <Button onClick={() => setAt(at - 1)}>Back</Button> : <Button onClick={proto.close}>Cancel</Button>}
            {last ? (
              <Button variant="primary" loading={step === "checking"} disabled={filled < a.fields.length} onClick={go}>
                {step === "failed" ? "Try again" : reconnect ? "Reconnect" : "Connect"}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setAt(at + 1)}>
                Next
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/** An account connected by signing in at the service: the same in every variant. */
export function OAuthDialog() {
  const p = useProto();
  const a = ACCTS.google;
  const own = p.as === "manager";
  if (p.step === "done")
    return (
      <Dialog open onOpenChange={(o) => !o && proto.close()} title={`Connect ${a.name}`} leading={<AppMark color="green" name="Clinic inbox" size={28} />}>
        <DialogBody>
          <Outcome a={a} step="done" />
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={proto.close}>
            Done
          </Button>
        </DialogFooter>
      </Dialog>
    );
  return (
    <Dialog open onOpenChange={(o) => !o && proto.close()} title={`Connect your ${a.name}`} leading={<AppMark color="green" name="Clinic inbox" size={28} />} description="For Clinic inbox. It is your own account: the app acts with it only when you are the one using it.">
      <DialogBody>
        <FormStack>
          <p className="ps-where">
            <Icon name="globe" size={16} tone="muted" />
            <span>
              Used only toward <b>{a.hosts.join(" and ")}</b>. The app never sees the sign-in.
            </span>
          </p>
          <div className="ps-asks">
            <b>{a.oauth?.service} will ask you to let it</b>
            <ul>
              {a.oauth?.scopes.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          {p.step === "mid" && own && (
            <>
              <Notice icon="info" title={`This server has no ${a.oauth?.service} client yet.`}>
                Paste one once, and everyone who connects theirs afterwards skips this.
              </Notice>
              {a.fields.map((f) => (
                <Field key={f.key} label={f.label}>
                  <Input type={f.kind === "secret" ? "password" : "text"} autoComplete="off" />
                </Field>
              ))}
            </>
          )}
          {p.step === "mid" && !own && (
            <Notice icon="info" title={`This server has no ${a.oauth?.service} client yet.`}>
              Someone who manages apps adds one. Ask Rafael Lima or Bia Nunes.
            </Notice>
          )}
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button onClick={proto.close}>Not now</Button>
        <Button variant="primary" icon="external" disabled={p.step === "mid" && !own} onClick={() => proto.set({ step: "done" })}>
          Continue at {a.oauth?.service}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
