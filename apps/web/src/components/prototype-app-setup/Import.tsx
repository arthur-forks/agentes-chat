// PROTOTYPE, throwaway: never merged. Importing a Package, three ways:
//   A  A dialog with steps    the file, the build, what it declares, where it goes
//   B  Straight to a Draft    one small dialog, then the Draft itself is where it is read
//   C  A page of its own      the file and the build on the left, everything it declares on the right
import { AppMark, Button, Chip, Dialog, DialogBody, DialogFooter, FormStack, GroupHeading, Icon, Notice, PageHeader, Radio, RadioGroup } from "@agenteschat/ui";
import { useState } from "react";
import { BUILD, DECLARED, PACKAGES } from "./data";
import { AppPage, Back, Sec } from "./parts";
import { type ImportStep, proto, useProto } from "./store";

const FILE = "clinic-inbox-v7.zip";
const go = (imp: ImportStep) => proto.set({ imp });

const Loud = () => <Chip tone="waiting">Look at this one</Chip>;

/** What the built Version declares, grouped by kind. Read only: nothing is approved on import. */
export function Declared({ flat }: { flat?: boolean }) {
  const groups = [...new Set(DECLARED.map((d) => d.group))];
  return (
    <div className="pm-stack">
      {groups.map((g) => {
        const rows = DECLARED.filter((d) => d.group === g);
        return (
          <div key={g} className="ps-decl">
            {!flat && <GroupHeading level={3} title={g} count={rows.length} />}
            <ul>
              {rows.map((d) => (
                <li key={d.title}>
                  <Icon name={d.icon} size={16} tone="muted" />
                  <span>
                    <b>
                      {d.title} {d.loud && <Loud />}
                    </b>
                    {d.words && <small>{d.words}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function Drop({ onPick }: { onPick: () => void }) {
  return (
    <div className="ps-drop">
      <Icon name="archive" size={20} tone="muted" />
      <b>Drop a Package here</b>
      <span className="small muted">A .zip file that agentes.chat exported, from this server or another.</span>
      <Button icon="upload" onClick={onPick}>
        Choose a file
      </Button>
    </div>
  );
}

const Picked = () => (
  <p className="ps-where">
    <Icon name="archive" size={16} tone="muted" />
    <span>
      <b>{FILE}</b> · 212 kB · says it is Clinic inbox, version 7
    </span>
  </p>
);

function Built() {
  return (
    <ul className="ps-build">
      {BUILD.map((b) => (
        <li key={b.what}>
          <Icon name="check" size={16} tone="ok" />
          <span>
            <b>{b.what}</b>
            {b.note && <small>{b.note}</small>}
          </span>
          <span className="small muted">{b.took}</span>
        </li>
      ))}
    </ul>
  );
}

function Where({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = useProto();
  if (p.origin === "none")
    return (
      <p className="ps-where">
        <Icon name="plus" size={16} tone="muted" />
        <span>It becomes a new app. No app of yours here came from the same one.</span>
      </p>
    );
  return (
    <RadioGroup value={value} onValueChange={onChange} aria-label="Where it goes" className="ps-choices">
      <label className="ps-choice">
        <Radio value="version" />
        <span>
          <b>A new version of Clinic inbox</b>
          <small>You own an app here that came from the same one. It becomes its version 9, keeps the app's data, and goes live the way any version does.</small>
        </span>
      </label>
      <label className="ps-choice">
        <Radio value="copy" />
        <span>
          <b>A separate copy</b>
          <small>A new app beside it, with no data.</small>
        </span>
      </label>
    </RadioGroup>
  );
}

const Arrives = ({ where }: { where: string }) => (
  <p className="pa-quiet">
    {where === "version" ? "Version 9 arrives ready and not live. What it asks beyond what Clinic inbox already has waits for someone who manages apps." : "It arrives as a Draft that only you use. Nothing is approved, nothing is bound to a channel, an agent or an account, and it runs nothing until then."}
  </p>
);

const Refused = () => (
  <Notice tone="danger" icon="alert" title="This server cannot build it.">
    The Package needs {PACKAGES.length} packages from npm and this server has packages switched off. Nothing was built and nothing was kept.
  </Notice>
);

const Summary = () => (
  <p className="pa-quiet">
    It declares {DECLARED.length} things and brings {PACKAGES.length} packages from npm. This is what the build found in its source. The list inside the Package is not the one shown.
  </p>
);

// ---------------------------------------------------------------------------------------------------------------
// A: a dialog with steps
// ---------------------------------------------------------------------------------------------------------------
const STEPS_A: ImportStep[] = ["file", "built", "where"];
const NAMES_A = { file: "The file", built: "What it declares", where: "Where it goes" } as const;

function ImportA() {
  const p = useProto();
  const [where, setWhere] = useState("version");
  const imp = p.imp;
  const at = STEPS_A.indexOf(imp);
  const done = imp === "done";
  return (
    <>
      <Backdrop />
      <Dialog open onOpenChange={() => {}} title="Import a Package" size="lg">
        <DialogBody>
          {done ? (
            <div className="ps-done">
              <Icon name="check" size={20} tone="ok" />
              <b>{where === "version" ? "Version 9 of Clinic inbox is ready" : "Clinic inbox (imported) arrived as a Draft"}</b>
              <span className="small muted">Nothing new is approved yet.</span>
            </div>
          ) : imp === "refused" ? (
            <FormStack>
              <Picked />
              <Refused />
            </FormStack>
          ) : (
            <FormStack>
              <p className="ps-steps" aria-live="polite">
                <b>
                  Step {at + 1} of {STEPS_A.length}
                </b>
                <span>{NAMES_A[imp as "file"]}</span>
                <span className="ps-steps__bar" aria-hidden="true">
                  {STEPS_A.map((s, i) => (
                    <i key={s} data-on={i <= at ? "" : undefined} />
                  ))}
                </span>
              </p>
              {imp === "file" && <Drop onPick={() => go("built")} />}
              {imp === "built" && (
                <>
                  <Picked />
                  <Built />
                  <Summary />
                  <Declared />
                </>
              )}
              {imp === "where" && (
                <>
                  <Picked />
                  <Where value={where} onChange={setWhere} />
                  <Arrives where={p.origin === "none" ? "copy" : where} />
                </>
              )}
            </FormStack>
          )}
        </DialogBody>
        <DialogFooter>
          {done ? (
            <Button variant="primary">Open it</Button>
          ) : imp === "refused" ? (
            <Button onClick={() => go("file")}>Choose another file</Button>
          ) : (
            <>
              {imp === "built" && (
                <Button variant="link" className="ps-foot">
                  Read its source
                </Button>
              )}
              {at > 0 ? <Button onClick={() => go(STEPS_A[at - 1] ?? "file")}>Back</Button> : <Button>Cancel</Button>}
              {imp !== "file" && (
                <Button variant="primary" onClick={() => go(imp === "built" ? "where" : "done")}>
                  {imp === "built" ? "Next" : "Import"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** What is behind an import dialog: the list of every app, drawn in outline only. */
function Backdrop() {
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader title="Apps" actions={<Button icon="upload">Import a Package</Button>} />
        <p className="pa-quiet">The list of every app, decided before this prototype. Importing starts from its head.</p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// B: straight to a Draft
// ---------------------------------------------------------------------------------------------------------------
function ImportB() {
  const p = useProto();
  const [where, setWhere] = useState("copy");
  if (p.imp === "built" || p.imp === "done")
    return (
      <AppPage tab="reach" draft>
        <div className="pm-secs">
          <Notice icon="archive" title={`Imported from ${FILE}.`} action={<Button size="sm">Read version 1</Button>}>
            Nothing is approved and nothing is bound, so it runs nothing yet. This is what its source declares, as the build found it.
          </Notice>
          <Sec title="It asks for" count={DECLARED.length} aside={<Button size="sm">Ask someone who manages apps</Button>}>
            <Declared />
          </Sec>
          <Sec title="It brings" count={PACKAGES.length}>
            <p className="pa-quiet">{PACKAGES.length} packages from npm. Each matched the hash in its lockfile and no install script ran. They are listed on version 1.</p>
          </Sec>
        </div>
      </AppPage>
    );
  return (
    <>
      <Backdrop />
      <Dialog open onOpenChange={() => {}} title="Import a Package">
        <DialogBody>
          <FormStack>
            {p.imp === "file" ? <Drop onPick={() => go("where")} /> : <Picked />}
            {p.imp === "refused" && <Refused />}
            {p.imp === "where" && (
              <>
                <Where value={where} onChange={setWhere} />
                <Arrives where={p.origin === "none" ? "copy" : where} />
                <p className="pa-quiet">It is built now and opens as soon as it is. What it declares, its packages and its source are read there, before anything is approved.</p>
              </>
            )}
          </FormStack>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          {p.imp === "where" && (
            <Button variant="primary" onClick={() => go("done")}>
              Import
            </Button>
          )}
        </DialogFooter>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// C: a page of its own
// ---------------------------------------------------------------------------------------------------------------
function ImportC() {
  const p = useProto();
  const [where, setWhere] = useState("version");
  const built = p.imp === "built" || p.imp === "where" || p.imp === "done";
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <div className="pa-own">
          <Back to="Apps" onClick={() => {}} />
          <PageHeader title="Import a Package" meta={<span className="small muted">It is built here like anything an agent writes, and you read what the build found before anything is approved.</span>} />
          <div className="ps-import">
            <div className="ps-import__side">
              {p.imp === "file" ? <Drop onPick={() => go("built")} /> : <Picked />}
              {p.imp === "refused" && <Refused />}
              {built && (
                <>
                  <Built />
                  {p.imp === "done" ? (
                    <Notice icon="check" title={where === "version" && p.origin === "match" ? "Version 9 of Clinic inbox is ready." : "It arrived as a Draft."} action={<Button size="sm">Open it</Button>} />
                  ) : (
                    <>
                      <b className="ps-group">Where it goes</b>
                      <Where value={where} onChange={setWhere} />
                      <Arrives where={p.origin === "none" ? "copy" : where} />
                      <span className="pa-acts">
                        <Button variant="primary" onClick={() => go("done")}>
                          Import
                        </Button>
                        <Button>Cancel</Button>
                      </span>
                    </>
                  )}
                </>
              )}
            </div>
            <div className="ps-import__main">
              {built ? (
                <>
                  <GroupHeading title="What it declares" count={DECLARED.length} aside={<Button size="sm">Read its source</Button>} />
                  <Summary />
                  <Declared />
                </>
              ) : (
                <p className="pm-none">What it declares shows here once it is built.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ImportScreen() {
  const p = useProto();
  return p.variant === "A" || p.variant === "D" ? <ImportA /> : p.variant === "B" ? <ImportB /> : <ImportC />;
}

export const ImportMark = () => <AppMark color="green" name="Clinic inbox" size={20} />;
