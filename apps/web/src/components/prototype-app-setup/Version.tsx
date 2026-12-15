// PROTOTYPE, throwaway: never merged. The Versions tab and reading one Version, three ways:
//   A  Down one page       what changed, what it needs, what agents are told, its packages, its files, top to bottom
//   B  Files on the left   its parts and its files on the left, the one picked on the right
//   C  Changes first       what differs from the live one, every changed file under the other; the rest a switch away
import { AppMark, Button, Chip, Dialog, DialogBody, DialogFooter, Diff, Disclosure, diffLines, FactLine, Field, FormStack, Icon, List, ListRow, Notice, PageHeader, Radio, RadioGroup, SearchField, Segmented, Select, Switch } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { AFTER, BEFORE, FILE_TOTAL, FILES, type FileRow, NEEDS, NEW_FILE, PACKAGES, TOLD, VERSIONS, WORDED } from "./data";
import { AppPage, Back, Code, num, Row, Sec } from "./parts";
import { type Part, proto, useProto } from "./store";

const CHANGED = FILES.filter((f) => f.change);
const WORD = { added: "Added", changed: "Changed", removed: "Removed" } as const;
const ChangeChip = ({ f }: { f: FileRow }) => (f.change ? <Chip tone={f.change === "removed" ? "waiting" : "info"}>{WORD[f.change]}</Chip> : null);
const delta = (f: FileRow) => (f.change ? `+${f.plus} −${f.minus}` : `${f.lines} lines`);

// ---------------------------------------------------------------------------------------------------------------
// The parts every variant shows
// ---------------------------------------------------------------------------------------------------------------
function Worded() {
  return (
    <div className="pm-stack">
      <Notice tone="warn" icon="shield" title="It asks for one new thing, so it waits for someone who manages apps.">
        Everything else in it is within what was approved.
      </Notice>
      <ul className="ps-worded">
        {WORDED.map((w) => (
          <li key={w.text}>
            <Icon name={w.icon} size={16} tone={w.loud ? "warn" : "muted"} />
            <span>{w.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChangedFiles({ max }: { max?: number }) {
  const [all, setAll] = useState(false);
  const shown = max && !all ? CHANGED.slice(0, max) : CHANGED;
  return (
    <div className="pm-stack">
      <List aria-label="Files that changed">
        {shown.map((f) => (
          <Row key={f.path} icon="file" title={<span className="pa-mono">{f.path}</span>} onOpen={() => proto.file(f.path)} chip={<ChangeChip f={f} />} end={<span className="small muted">{delta(f)}</span>} />
        ))}
      </List>
      {max && !all && CHANGED.length > max && (
        <span className="pa-acts">
          <Button size="sm" onClick={() => setAll(true)}>
            Show all {CHANGED.length}
          </Button>
          <span className="small muted">{FILE_TOTAL - CHANGED.length + 1} files are the same as in version 7.</span>
        </span>
      )}
    </div>
  );
}

function Needs() {
  return (
    <List aria-label="What it needs">
      {NEEDS.map((n) => (
        <Row
          key={n.name}
          icon={n.icon}
          title={<span className="pa-mono">{n.name}</span>}
          chip={n.bound ? undefined : <Chip tone="waiting">Not bound</Chip>}
          end={n.bound ? <span className="ps-bound">{n.bound}</span> : <Button size="sm">Choose</Button>}
          body={[n.kind, n.note].filter(Boolean).join(" · ")}
        />
      ))}
    </List>
  );
}

function Told() {
  return (
    <div className="pm-stack">
      <div className="ps-told">
        <b>Its line among the things an agent can do</b>
        <p>{TOLD.description}</p>
        <span className="small muted">{TOLD.description.length} of 300 characters</span>
      </div>
      <List aria-label="Tools">
        {TOLD.tools.map((t) => (
          <Row
            key={t.name}
            icon="code"
            title={<span className="pa-mono">{t.name}</span>}
            chip={
              <>
                <Chip>{t.kind}</Chip>
                {t.changed && <Chip tone="info">Changed</Chip>}
              </>
            }
            body={t.words}
          />
        ))}
      </List>
      <List aria-label="App skills">
        {TOLD.skills.map((s) => (
          <Row key={s.name} icon="book" title={`App skill ${s.name}`} onOpen={() => proto.file(`skills/${s.name}/SKILL.md`)} chip={s.changed ? <Chip tone="info">Changed</Chip> : undefined} end={<span className="small muted">{s.files === 1 ? "1 file" : `${s.files} files`}</span>} body={`${s.words} Loaded by an agent only when it asks for it.`} />
        ))}
      </List>
    </div>
  );
}

function Packages({ max }: { max?: number }) {
  const [all, setAll] = useState(false);
  const shown = max && !all ? PACKAGES.slice(0, max) : PACKAGES;
  return (
    <div className="pm-stack">
      <p className="pa-quiet">
        {PACKAGES.length} packages from npm, 6 of them named in package.json and 1 new in this version. bun.lock is 18 kB and holds a hash for each one. No install script ran, and none has a native addon. Adding a package asks for no approval.
      </p>
      <ul className="ps-pkgs">
        {shown.map((k) => (
          <li key={k.name}>
            <code>{k.name}</code>
            <span className="muted">{k.version}</span>
            {k.direct && <Chip>In package.json</Chip>}
            {k.added && <Chip tone="info">Added</Chip>}
          </li>
        ))}
      </ul>
      {max && !all && (
        <span className="pa-acts">
          <Button size="sm" onClick={() => setAll(true)}>
            Show all {PACKAGES.length}
          </Button>
        </span>
      )}
    </div>
  );
}

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The files, by folder: a folder opens, a long one shows its first files and a count. */
function Files({ tree }: { tree?: boolean }) {
  const p = useProto();
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(false);
  const rows = FILES.filter((f) => (!only || f.change) && f.path.toLowerCase().includes(q.toLowerCase()));
  const folders = [...new Set(rows.map((f) => folderOf(f.path)))].sort();
  const file = (f: FileRow) =>
    tree ? (
      <ListRow key={f.path} className="ps-tree__file" title={baseOf(f.path)} aria-current={p.part === "file" && p.file === f.path ? "true" : undefined} onClick={() => proto.file(f.path)} trailing={f.change ? <span className="ps-dot" data-change={f.change} title={WORD[f.change]} /> : undefined} />
    ) : (
      <Row key={f.path} icon="file" title={<span className="pa-mono">{baseOf(f.path)}</span>} onOpen={() => proto.file(f.path)} chip={<ChangeChip f={f} />} end={<span className="small muted">{delta(f)}</span>} />
    );
  return (
    <div className="pm-stack">
      <div className="ps-filebar">
        <SearchField placeholder="Find a file" aria-label="Find a file" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} clearLabel="Clear" />
        <label className="ps-switch">
          <Switch checked={only} onCheckedChange={setOnly} aria-label="Changed only" />
          <span>Changed only</span>
        </label>
      </div>
      {rows.length === 0 && <p className="pm-none">No file matches.</p>}
      {folders.map((d) => {
        const inside = rows.filter((f) => folderOf(f.path) === d);
        const cut = inside.length > 12 && !q ? inside.slice(0, 8) : inside;
        const changed = inside.filter((f) => f.change).length;
        const body = (
          <>
            {tree ? <div className="ps-tree__files">{cut.map(file)}</div> : <List aria-label={d || "Top folder"}>{cut.map(file)}</List>}
            {cut.length < inside.length && <span className="small muted ps-tree__more">and {inside.length - cut.length} more here. Find one by name.</span>}
          </>
        );
        if (!d) return <div key="root">{body}</div>;
        return (
          <Disclosure key={d} defaultOpen={changed > 0 && inside.length <= 12} summary={<span className="pa-mono">{d}/</span>} end={<span className="small muted">{changed ? (tree ? `${changed} of ${inside.length}` : `${changed} changed of ${inside.length}`) : inside.length}</span>} face={<Icon name="drive" size={16} tone="muted" />}>
            {body}
          </Disclosure>
        );
      })}
    </div>
  );
}

function contentOf(path: string): { now: string[]; before: string[] | null } {
  const f = FILES.find((x) => x.path === path);
  if (f?.change === "added") return { now: NEW_FILE, before: [] };
  if (f?.change === "removed") return { now: [], before: BEFORE };
  if (f?.change === "changed") return { now: AFTER, before: BEFORE };
  return { now: AFTER, before: null };
}

function FileView({ path, bare, inCard }: { path: string; bare?: boolean; inCard?: boolean }) {
  const f = FILES.find((x) => x.path === path) ?? { path, lines: 64 };
  const c = contentOf(path);
  const [view, setView] = useState(c.before ? "diff" : "now");
  return (
    <div className="pm-stack">
      <div className="ps-filehead">
        {!inCard && (
          <span className="ps-filehead__path">
            {!bare && <Icon name="file" size={16} tone="muted" />}
            <b className="pa-mono">{path}</b>
            <ChangeChip f={f} />
            <span className="small muted">{delta(f)}</span>
          </span>
        )}
        {c.before && c.now.length > 0 && c.before.length > 0 && (
          <Segmented size="sm" label="What to show" value={view} onValueChange={setView} options={[{ value: "diff", label: "Against version 7" }, { value: "now", label: "As it is" }]} />
        )}
      </div>
      {c.before && view === "diff" ? <Diff code lines={diffLines(c.before, c.now)} addedLabel="Added" removedLabel="Removed" aria-label={`Changes to ${path}`} /> : <Code lines={c.now} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The head of a Version's page, and the three ways to read it
// ---------------------------------------------------------------------------------------------------------------
function Head() {
  const v = VERSIONS[0];
  return (
    <>
      <Back to="Versions" onClick={() => proto.set({ screen: "versions" })} />
      <PageHeader
        title="Version 8"
        count={<Chip tone="info">Ready, not live</Chip>}
        meta={<FactLine facts={[{ key: "by", icon: "agent", text: `Made by ${v?.by}` }, { key: "from", icon: "layers", text: "From version 7, the live one" }, { key: "when", icon: "clock", text: v?.when ?? "" }]} />}
        actions={
          <span className="pa-acts">
            <Button onClick={() => proto.set({ dialog: "export" })}>Export</Button>
            <Button variant="primary" onClick={() => proto.set({ dialog: "golive" })}>
              Make it live
            </Button>
          </span>
        }
      />
      <p className="ps-message">{v?.message}</p>
    </>
  );
}

function FilePage() {
  const p = useProto();
  return (
    <div className="pa-own">
      <Back to="Version 8" onClick={() => proto.set({ part: p.variant === "C" ? "changes" : "source" })} />
      <FileView path={p.file} />
    </div>
  );
}

function ReadA() {
  return (
    <div className="pa-own">
      <Head />
      <div className="pm-secs">
        <Sec title="What changed against version 7" count={`${CHANGED.length} files`}>
          <Worded />
          <ChangedFiles max={5} />
        </Sec>
        <Sec title="What it needs" count={NEEDS.length} note="Named in its source, bound by a person">
          <Needs />
        </Sec>
        <Sec title="What agents are told" count={TOLD.tools.length + TOLD.skills.length}>
          <Told />
        </Sec>
        <Sec title="Packages" count={PACKAGES.length}>
          <Packages max={8} />
        </Sec>
        <Sec title="Source" count={`${num(FILE_TOTAL)} files`}>
          <Files />
        </Sec>
      </div>
    </div>
  );
}

const PARTS: { value: Part; label: string; n?: string; alert?: boolean }[] = [
  { value: "changes", label: "What changed", n: String(CHANGED.length), alert: true },
  { value: "needs", label: "What it needs", n: "1 not bound", alert: true },
  { value: "told", label: "What agents are told" },
  { value: "packages", label: "Packages", n: String(PACKAGES.length) },
];

function ReadB() {
  const p = useProto();
  const part = p.part === "source" ? "changes" : p.part;
  const pane: Record<Exclude<Part, "source">, ReactNode> = {
    changes: (
      <>
        <Worded />
        <ChangedFiles />
      </>
    ),
    needs: <Needs />,
    told: <Told />,
    packages: <Packages />,
    file: <FileView path={p.file} bare />,
  };
  return (
    <div className="pa-own">
      <Head />
      <div className="ps-reader">
        <nav className="ps-reader__nav" aria-label="Parts and files of version 8">
          {PARTS.map((x) => (
            <ListRow key={x.value} title={x.label} aria-current={part === x.value ? "true" : undefined} onClick={() => proto.set({ part: x.value })} trailing={x.n ? <Chip tone={x.alert ? "waiting" : "neutral"}>{x.n}</Chip> : undefined} />
          ))}
          <b className="ps-reader__h">Source, {num(FILE_TOTAL)} files</b>
          <Files tree />
        </nav>
        <div className="ps-reader__pane">{pane[part]}</div>
      </div>
    </div>
  );
}

function ReadC() {
  const p = useProto();
  const all = p.part !== "changes";
  return (
    <div className="pa-own">
      <Head />
      <Segmented label="What to read" value={all ? "all" : "changes"} onValueChange={(v) => proto.set({ part: v === "all" ? "source" : "changes" })} options={[{ value: "changes", label: `What changed · ${CHANGED.length} files` }, { value: "all", label: "Everything it is" }]} />
      {all ? (
        <div className="pm-secs">
          <Sec title="What it needs" count={NEEDS.length}>
            <Needs />
          </Sec>
          <Sec title="What agents are told" count={TOLD.tools.length + TOLD.skills.length}>
            <Told />
          </Sec>
          <Sec title="Packages" count={PACKAGES.length}>
            <Packages max={8} />
          </Sec>
          <Sec title="Source" count={`${num(FILE_TOTAL)} files`}>
            <Files />
          </Sec>
        </div>
      ) : (
        <div className="pm-stack">
          <Worded />
          {CHANGED.map((f, i) => (
            <Disclosure key={f.path} defaultOpen={i === 6 || i === 8} className="ps-diffcard" summary={
                <span className="ps-filehead__path">
                  <b className="pa-mono">{f.path}</b>
                  <ChangeChip f={f} />
                </span>
              }
              end={<span className="small muted">{delta(f)}</span>}
              face={<Icon name="file" size={16} tone="muted" />}
            >
              <FileView path={f.path} bare inCard />
            </Disclosure>
          ))}
          <p className="pa-quiet">{FILE_TOTAL - CHANGED.length + 1} files are the same as in version 7. They are under "Everything it is".</p>
        </div>
      )}
    </div>
  );
}

export function VersionScreen() {
  const p = useProto();
  const file = p.part === "file" && p.variant !== "B";
  return <AppPage tab="versions">{file ? <FilePage /> : p.variant === "A" || p.variant === "D" ? <ReadA /> : p.variant === "B" ? <ReadB /> : <ReadC />}</AppPage>;
}

export function VersionsScreen() {
  const STATE = { ready: <Chip tone="info">Ready, not live</Chip>, live: <Chip tone="done" icon="check">Live</Chip>, was: undefined, never: <Chip>Never live</Chip> } as const;
  return (
    <AppPage tab="versions">
      <div className="pm-secs">
        <Sec title="Needs a person" count={1}>
          <List aria-label="Needs a person">
            <Row
              icon="layers"
              tone="warn"
              title="Version 8 is ready"
              onOpen={() => proto.set({ screen: "version", part: "changes" })}
              end={
                <Button size="sm" variant="primary" onClick={() => proto.set({ dialog: "golive" })}>
                  Make it live
                </Button>
              }
              body="It asks for one new thing: to call status.example.com, with no account."
            />
          </List>
        </Sec>
        <Sec title="Versions" count={VERSIONS.length + 3} aside={<Button size="sm" onClick={() => proto.set({ dialog: "export" })}>Export a Package</Button>}>
          <List aria-label="Versions">
            {VERSIONS.map((v) => (
              <Row key={v.n} icon="layers" title={`Version ${v.n}`} onOpen={() => proto.set({ screen: "version", part: "changes" })} chip={STATE[v.state]} end={<span className="small muted">{v.when}</span>} body={`${v.by} · ${v.message || "No message"}`} />
            ))}
          </List>
          <span className="pa-acts">
            <Button size="sm">Show 3 older</Button>
            <span className="small muted">Any of them can be made live again. That brings back its code, never the data or what was done outside.</span>
          </span>
        </Sec>
      </div>
    </AppPage>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Dialogs: make it live, export a Package
// ---------------------------------------------------------------------------------------------------------------
export function GoLiveDialog() {
  const [move, setMove] = useState("leave");
  return (
    <Dialog open onOpenChange={(o) => !o && proto.close()} title="Make version 8 live?" leading={<AppMark color="green" name="Clinic inbox" size={28} />} description="It replaces version 7 for the 22 people who use Clinic inbox.">
      <DialogBody>
        <FormStack>
          <Notice tone="warn" icon="shield" title="Making it live approves one new thing.">
            To call status.example.com, with no account. You manage apps, so you can.
          </Notice>
          <ul className="ps-worded">
            {WORDED.slice(1).map((w) => (
              <li key={w.text}>
                <Icon name={w.icon} size={16} tone="muted" />
                <span>{w.text}</span>
              </li>
            ))}
          </ul>
          <RadioGroup value={move} onValueChange={setMove} aria-label="The 3 executions that are running" className="ps-choices">
            <label className="ps-choice">
              <Radio value="leave" />
              <span>
                <b>Leave the 3 running executions on version 7</b>
                <small>They finish on the code they started with.</small>
              </span>
            </label>
            <label className="ps-choice">
              <Radio value="move" />
              <span>
                <b>Move them to version 8</b>
                <small>Each goes on from its next step with the new code. Steps already done are not run again.</small>
              </span>
            </label>
          </RadioGroup>
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button variant="link" className="ps-foot" onClick={() => proto.set({ dialog: "none", screen: "version", part: "changes" })}>
          Read version 8
        </Button>
        <Button onClick={proto.close}>Cancel</Button>
        <Button variant="primary" onClick={proto.close}>
          Make it live
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function ExportDialog() {
  const [v, setV] = useState("7");
  return (
    <Dialog open onOpenChange={(o) => !o && proto.close()} title="Export Clinic inbox as a Package" leading={<AppMark color="green" name="Clinic inbox" size={28} />} description="One .zip file that another workspace, or another server, imports.">
      <DialogBody>
        <FormStack>
          <Field label="Version">
            <Select value={v} onValueChange={setV} options={VERSIONS.map((x) => ({ value: String(x.n), label: `Version ${x.n}${x.state === "live" ? ", the live one" : x.state === "ready" ? ", ready and not live" : ""}` }))} />
          </Field>
          <div className="ps-inout">
            <div>
              <b>It holds</b>
              <ul>
                <li>The source of version {v} as it is: {v === "8" ? "400" : "398"} files, 212 kB</li>
                <li>Its name, its mark and what it declares</li>
                <li>The names of the accounts it needs, and of its packages with their hashes</li>
              </ul>
            </div>
            <div>
              <b>It leaves here</b>
              <ul>
                <li>Its data and its files</li>
                <li>Its accounts and every secret</li>
                <li>What was approved, who uses it, and anything else of this workspace</li>
              </ul>
            </div>
          </div>
          <p className="pa-quiet">A Package is not signed. Whoever imports it reads it and approves everything again.</p>
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button onClick={proto.close}>Cancel</Button>
        <Button variant="primary" icon="download" onClick={proto.close}>
          Download clinic-inbox-v{v}.zip
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
