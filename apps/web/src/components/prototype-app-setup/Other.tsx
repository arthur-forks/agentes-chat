// PROTOTYPE, throwaway: never merged. The screens that are the same in every variant: the switch on an agent, the
// connectors screen, a Vault item's access, and the phone.
import { AppMark, Avatar, Button, Chip, Dialog, DialogBody, DialogFooter, Field, Icon, type IconName, List, Meter, Notice, PageHeader, Select, Switch } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { CONNECTORS, ENTRIES, GIVERS, type Giver, NEEDS, PLACES, TOOL_APPS, VAULT_ACCESS } from "./data";
import { type IconTone, num, Row, Sec } from "./parts";
import { useProto } from "./store";

// ---------------------------------------------------------------------------------------------------------------
// On an agent
// ---------------------------------------------------------------------------------------------------------------
const LEVELS = { look: "Only look and tell", act: "May act" } as const;

function GiverCard({ g }: { g: Giver }) {
  const [on, setOn] = useState(g.on);
  const [share, setShare] = useState(String(g.share));
  const [level, setLevel] = useState<string>(g.level);
  const near = g.used / g.share > 0.9;
  return (
    <div className="ps-giver" data-off={on ? undefined : ""}>
      <div className="ps-giver__head">
        <AppMark color={g.color} name={g.app} size={28} />
        <span className="ps-giver__name">
          <b>{g.app}</b>
          <small>
            {g.by} approved that it may give Ada work, who {g.cap === "act" ? "may act" : "only looks and tells"}.
          </small>
        </span>
        <Switch checked={on} onCheckedChange={setOn} aria-label={`${g.app} may give Ada work`} />
      </div>
      {g.fresh && !on && (
        <Notice icon="info" title="It waits for you.">
          It gives Ada no work until you switch it on.
        </Notice>
      )}
      {on && (
        <div className="ps-giver__set">
          <Field label="Share of Ada's monthly budget" example={`${g.used}% used this month, in ${num(g.n)} assignments.`}>
            <Select value={share} onValueChange={setShare} options={["5", "10", "25", "50"].map((v) => ({ value: v, label: `Up to ${v}%` }))} />
          </Field>
          <Field label="What Ada may do for it" example={g.cap === "look" ? "Whoever manages apps set this. It cannot be made looser here." : "You can make it stricter than what was approved, never looser."}>
            <Select value={level} onValueChange={setLevel} options={[{ value: "look", label: LEVELS.look }, { value: "act", label: LEVELS.act, disabled: g.cap === "look" }]} />
          </Field>
          <div className="ps-giver__meter">
            <Meter value={g.used} max={Number(share)} label={`${g.used}% of ${share}% used`} />
            {near && <Chip tone="waiting">Almost at its share</Chip>}
          </div>
        </div>
      )}
    </div>
  );
}

export function AgentScreen() {
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader lead={<Avatar name="Ada" />} title="Ada" meta={<span className="small muted">Agent · you manage it · the Work tab of its page</span>} />
        <div className="pm-secs">
          <Sec title="Workspace apps that give Ada work" count={GIVERS.length} note="Each under a share of Ada's budget">
            <div className="pm-stack">
              {GIVERS.map((g) => (
                <GiverCard key={g.app} g={g} />
              ))}
            </div>
            <p className="pa-quiet">Switching one off stops the work it gave Ada that is still running, which then answers "stopped by a person", and refuses new work.</p>
          </Sec>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The connectors screen
// ---------------------------------------------------------------------------------------------------------------
export function ConnectorsScreen() {
  const p = useProto();
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader title="Connectors" actions={<Button icon="plus">Add a connector</Button>} />
        <div className="pm-secs">
          <Sec title="Connected" count={CONNECTORS.length}>
            <List aria-label="Connected">
              {CONNECTORS.map((c) => (
                <Row key={c.name} icon="plug" title={c.name} body={`${c.words} · ${c.n}`} />
              ))}
            </List>
          </Sec>
          <Sec title="Made in this workspace" count={TOOL_APPS.length} note="Workspace apps with tools and no page">
            <List aria-label="Made in this workspace">
              {TOOL_APPS.map((a) => (
                <Row
                  key={a.name}
                  mark={<AppMark color={a.color} name={a.name} size={20} />}
                  title={a.name}
                  end={p.as === "manager" ? <Button size="sm">Manage</Button> : undefined}
                  body={[a.words || "No description", a.n, `Owner ${a.owner}`].join(" · ")}
                />
              ))}
            </List>
            <p className="pa-quiet">They are not in the sidebar, since there is nothing to open. An agent gets some or all of an app's tools where it gets a connector's.</p>
          </Sec>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// A Vault item's access
// ---------------------------------------------------------------------------------------------------------------
export function VaultScreen() {
  const [asking, setAsking] = useState(false);
  const mark = (v: (typeof VAULT_ACCESS)[number]) => (v.kind === "app" ? <AppMark color={v.name === "Tax filings" ? "blue" : "green"} name={v.name} size={20} /> : v.kind === "role" ? <Icon name="members" size={16} tone="muted" /> : <Avatar name={v.name} size="xs" />);
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader title="Unimed Leste portal" meta={<span className="small muted">A login in the Vault, the team's · portal.insurers.example.com</span>} />
        <div className="pm-secs">
          <Sec title="Who can use it" count={VAULT_ACCESS.length} aside={<Button size="sm">Add someone</Button>}>
            <List aria-label="Who can use it">
              {VAULT_ACCESS.map((v) => (
                <Row
                  key={v.name}
                  mark={mark(v)}
                  title={v.name}
                  chip={v.kind === "app" ? <Chip>Workspace app</Chip> : undefined}
                  end={
                    v.kind === "app" ? (
                      <Button size="sm" onClick={() => setAsking(true)}>
                        Remove
                      </Button>
                    ) : undefined
                  }
                  body={v.detail}
                />
              ))}
            </List>
            <p className="pa-quiet">An app is here because someone who may use the item pointed one of its accounts at it. It holds a pointer, never a copy, and nobody adds an app from this list.</p>
          </Sec>
          <Sec title="Uses" count={3}>
            <List aria-label="Uses">
              <Row mark={<AppMark color="green" name="Clinic inbox" size={20} />} title="Clinic inbox used the password" end={<span className="small muted">Today 9:12</span>} body="Toward portal.insurers.example.com, for its account Insurer portals › unimed-leste" />
              <Row mark={<Avatar name="Ada" size="xs" />} title="Ada typed it into a browser" end={<span className="small muted">Yesterday 16:40</span>} body="On portal.insurers.example.com, asked by Marina Costa" />
              <Row mark={<AppMark color="green" name="Clinic inbox" size={20} />} title="Clinic inbox used the password" end={<span className="small muted">Yesterday 9:12</span>} body="Toward portal.insurers.example.com, for its account Insurer portals › unimed-leste" />
            </List>
          </Sec>
        </div>
      </div>
      <Dialog open={asking} onOpenChange={setAsking} title="Remove Clinic inbox from this item?" size="sm">
        <DialogBody>
          <p className="pa-plain">Its account Insurer portals › unimed-leste stops working at once and shows as "needs reconnect". Marina Costa, who connected it, is told.</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setAsking(false)}>Keep it</Button>
          <Button variant="danger" onClick={() => setAsking(false)}>
            Remove
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The phone, drawn by hand
// ---------------------------------------------------------------------------------------------------------------
function Phone({ title, note, bar, children, foot }: { title: string; note: string; bar: string; children: ReactNode; foot?: ReactNode }) {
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
        {foot && <div className="pm-phone__foot">{foot}</div>}
      </div>
    </figure>
  );
}
const PItem = ({ icon, tone, title, lines, end }: { icon: IconName; tone?: IconTone; title: string; lines: string[]; end?: string }) => (
  <div className="pm-phone__item">
    <Icon name={icon} tone={tone ?? "muted"} size={16} />
    <span>
      <b>{title}</b>
      {lines.map((l) => (
        <small key={l}>{l}</small>
      ))}
    </span>
    {end && <small className="ps-phone__end">{end}</small>}
  </div>
);
const Fake = ({ primary, children }: { primary?: boolean; children: ReactNode }) => (
  <span className="pm-phone__btn" data-primary={primary || undefined}>
    {children}
  </span>
);

export function Phones() {
  return (
    <div className="pm-phones">
      <p>
        The phone, drawn by hand at 390 wide. These are not the phone app's own parts, only how each thing would sit. A dialog of the web is a sheet from the foot or a pushed screen here, and a page of its own is a pushed screen.
      </p>
      <div className="pm-phones__row">
        <Phone
          title="1. Connecting an account"
          note="A pushed screen, a row per field. A field opens the keyboard, or the Vault's own picker. A certificate comes from Files."
          bar="Connect Billing system"
          foot={<Fake primary>Connect, 8 of 12 set</Fake>}
        >
          <small className="ps-phone__note">Used only toward api.billing.example.com and auth.billing.example.com.</small>
          <PItem icon="check" tone="ok" title="Tenant" lines={["clinica-vida"]} />
          <PItem icon="check" tone="ok" title="User name" lines={["From the Vault: Billing system, service login"]} />
          <PItem icon="check" tone="ok" title="Password" lines={["From the Vault: Billing system, service login"]} />
          <PItem icon="dash" tone="faint" title="API key" lines={["Not set"]} end="Set" />
          <PItem icon="dash" tone="faint" title="Signing key" lines={["Not set · the app can read this value itself"]} end="Set" />
          <PItem icon="dash" tone="faint" title="Certificate" lines={["Not set · a .pfx from Files"]} end="Choose" />
        </Phone>
        <Phone title="2. A collection of accounts" note="A list and a search. Reconnect opens screen 1 with what is kept." bar="Insurer portals" foot={<Fake primary>Add one</Fake>}>
          <div className="pm-phone__field">Find an insurer</div>
          {ENTRIES.slice(0, 5).map((e) => (
            <PItem key={e.key} icon={e.state === "reconnect" ? "alert" : "check"} tone={e.state === "reconnect" ? "warn" : "ok"} title={e.key} lines={[e.state === "reconnect" ? `Needs reconnect · ${e.why}` : `Connected by ${e.by} on ${e.since}`]} end={e.state === "reconnect" ? "Reconnect" : undefined} />
          ))}
        </Phone>
        <Phone title="3. The Reach tab" note="What needs a person, then accounts and places. A place shows its count, not the bars of each day." bar="Clinic inbox">
          <b className="pm-phone__h">Needs a person</b>
          <PItem icon="plug" tone="warn" title="Billing system" lines={["Not connected"]} end="Connect" />
          <PItem icon="lock" tone="warn" title="#finance turned private" lines={["Stopped on 12 Dec"]} end="Look" />
          <b className="pm-phone__h">Places it reads</b>
          {PLACES.slice(0, 3).map((x) => (
            <PItem key={x.id} icon={x.icon} title={x.name} lines={[`${num(x.today)} reads today · ${num(x.week)} in 7 days`]} />
          ))}
        </Phone>
        <Phone title="4. Reading a Version" note="Its parts as rows that push. Files are found by name, one at a time." bar="Version 8" foot={<Fake primary>Make it live</Fake>}>
          <small className="ps-phone__note">Made by Ada, for Marina Costa · from version 7 · today 10:12</small>
          <PItem icon="shield" tone="warn" title="What changed" lines={["Asks for one new thing · 12 files"]} />
          <PItem icon="link" title="What it needs" lines={[`${NEEDS.length} needs, 1 not bound`]} />
          <PItem icon="agent" title="What agents are told" lines={["3 tools, 2 App skills"]} />
          <PItem icon="archive" title="Packages" lines={["89 from npm, 1 new"]} />
          <PItem icon="file" title="Source" lines={["400 files"]} />
        </Phone>
        <Phone title="5. One file" note="As it is, or against the live version. Lines wrap, the screen never scrolls sideways." bar="send.ts">
          <div className="pm-phone__seg">
            <span data-on="">Against version 7</span>
            <span>As it is</span>
          </div>
          <pre className="ps-phone__code">{"  const apt = await ctx.step(\n    \"Read the appointment\", …);"}</pre>
          <pre className="ps-phone__code" data-kind="del">{"− const text = legacyText(apt);"}</pre>
          <pre className="ps-phone__code" data-kind="add">{"+ const template = await ctx.step(\n+   \"Pick the template\", …);"}</pre>
        </Phone>
        <Phone title="6. On an agent" note="The same switch, share and level, a card per app." bar="Ada">
          <b className="pm-phone__h">Apps that give Ada work</b>
          <div className="pm-phone__card">
            <b>Clinic inbox</b>
            <small>May act · up to 10% of the monthly budget · 3.2% used</small>
            <div className="pm-phone__pair">
              <Fake>Change</Fake>
              <Fake>Switch off</Fake>
            </div>
          </div>
          <div className="pm-phone__card">
            <b>Onboarding checklist for new hires at the São Paulo and Belo Horizonte offices</b>
            <small>Waits for you. It gives Ada no work until you switch it on.</small>
            <Fake primary>Switch on</Fake>
          </div>
        </Phone>
        <Phone title="7. Connectors" note="The same heading under the connectors, a row an app." bar="Connectors">
          <b className="pm-phone__h">Connected</b>
          <PItem icon="plug" title="GitHub" lines={["12 tools · 3 agents"]} />
          <PItem icon="plug" title="Google Drive" lines={["8 tools · 5 agents"]} />
          <b className="pm-phone__h">Made in this workspace</b>
          <PItem icon="code" title="CNPJ lookup" lines={["2 tools · 4 agents"]} />
          <PItem icon="code" title="Q" lines={["1 tool · 1 agent"]} />
        </Phone>
      </div>
      <p>Left out on the phone: importing and exporting a Package, pasting a service's client id and secret for a server, the reader with files on the left, and the bars of reads by day. Making a version live was drawn before, as a sheet from the foot.</p>
    </div>
  );
}
