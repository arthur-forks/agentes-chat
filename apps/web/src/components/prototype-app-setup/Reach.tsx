// PROTOTYPE, throwaway: never merged. The Reach tab with its accounts and the places it reads, a collection of
// accounts opened as a page, and the two other places the connect dialog opens from: a card in the chat and the
// app's own page.
import { AppMark, Avatar, Button, Checkbox, Chip, DayDivider, Dialog, DialogBody, DialogFooter, EmptyState, Field, FormStack, Icon, List, MenuItem, Message, MessageText, MoreMenu, Notice, PageHeader, SearchField, Select, Toolbar, UsageDays } from "@agenteschat/ui";
import { useState } from "react";
import { ENTRIES, ENTRY_TOTAL, PLACES, type Place } from "./data";
import { AppPage, Back, num, Row, Sec } from "./parts";
import { proto, useProto } from "./store";

const Private = () => (
  <Chip icon="lock">Private</Chip>
);

function PlaceRow({ p }: { p: Place }) {
  return (
    <Row
      icon={p.icon}
      title={p.name}
      chip={
        <>
          {p.private && <Private />}
          {p.state === "stopped" && <Chip tone="waiting">Stopped</Chip>}
        </>
      }
      end={<span className="small muted">{p.state === "stopped" ? "No reads since 12 Dec" : `${num(p.today)} reads today`}</span>}
      body={
        <span className="ps-count">
          <span>
            {p.words}. {num(p.week)} reads in the last 7 days.
          </span>
          <UsageDays className="ps-count__days" label={`Reads a day over 14 days, ${num(p.week)} in the last 7`} days={p.days.map((v, i) => ({ key: String(i), title: `${num(v)} reads`, parts: [{ key: "r", value: v }] }))} />
        </span>
      }
    />
  );
}

function Portals() {
  const [q, setQ] = useState("");
  const shown = ENTRIES.filter((e) => e.key.includes(q.toLowerCase()));
  return (
    <div className="pa-own">
      <Back to="Reach" onClick={() => proto.set({ open: "none" })} />
      <PageHeader
        title="Insurer portals"
        count={<Chip tone="waiting">1 needs reconnect</Chip>}
        meta={<span className="small muted">An account of Clinic inbox, the workspace's, one per insurer. Used only toward portal.insurers.example.com. Approving the collection once covered every insurer added since.</span>}
        actions={
          <Button variant="primary" icon="plus" onClick={() => proto.connect("portal")}>
            Add one
          </Button>
        }
      />
      <Toolbar label="Filters" search={<SearchField placeholder="Find an insurer" aria-label="Find an insurer" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} clearLabel="Clear" />} />
      <List aria-label="Insurer portals">
        {shown.map((e) => (
          <Row
            key={e.key}
            icon={e.state === "reconnect" ? "alert" : "check"}
            tone={e.state === "reconnect" ? "warn" : "ok"}
            title={<span className="pa-mono">{e.key}</span>}
            chip={e.state === "reconnect" ? <Chip tone="waiting">Needs reconnect</Chip> : undefined}
            end={
              <span className="pa-acts">
                {e.state === "reconnect" && (
                  <Button size="sm" onClick={() => proto.connect("portal", "reconnect")}>
                    Reconnect
                  </Button>
                )}
                <MoreMenu label={`Actions for ${e.key}`}>
                  <MenuItem icon="refresh" onSelect={() => proto.connect("portal", "reconnect")}>
                    Replace
                  </MenuItem>
                  <MenuItem icon="trash" danger>
                    Remove
                  </MenuItem>
                </MoreMenu>
              </span>
            }
            body={`${e.why ? `${e.why} ` : ""}Connected as ${e.as} · by ${e.by} on ${e.since}`}
          />
        ))}
      </List>
      <span className="pa-acts">
        <Button size="sm">Show {ENTRY_TOTAL - ENTRIES.length} more</Button>
        <span className="small muted">The app's code removes one when its own record of the insurer goes.</span>
      </span>
    </div>
  );
}

export function ReachScreen() {
  const p = useProto();
  const manager = p.as === "manager";
  if (p.open === "portals")
    return (
      <AppPage tab="reach">
        <Portals />
      </AppPage>
    );
  return (
    <AppPage tab="reach">
      <div className="pm-secs">
        <Sec title="Needs a person" count={3}>
          <List aria-label="Needs a person">
            <Row
              icon="plug"
              tone="warn"
              title="Billing system"
              chip={<Chip tone="waiting">Not connected</Chip>}
              end={
                <Button size="sm" variant="primary" onClick={() => proto.connect("billing")}>
                  Connect
                </Button>
              }
              body="An account, the workspace's. Rafael Lima approved it on 12 Dec. Whoever holds its credentials connects it."
            />
            <Row
              icon="alert"
              tone="warn"
              title="Insurer portals › unimed-leste"
              chip={<Chip tone="waiting">Needs reconnect</Chip>}
              end={
                <Button size="sm" onClick={() => proto.connect("portal", "reconnect")}>
                  Reconnect
                </Button>
              }
              body="The certificate ran out on 12 Dec. Marina Costa connected it and was told."
            />
            <Row
              icon="lock"
              tone="warn"
              title="#finance turned private"
              chip={<Chip tone="waiting">Stopped</Chip>}
              end={
                manager ? (
                  <Button size="sm" onClick={() => proto.set({ dialog: "confirm" })}>
                    Look at it
                  </Button>
                ) : undefined
              }
              body={manager ? "The app stopped reading it on 12 Dec. You manage apps and are a member of #finance, so you can let it read again or take the piece back." : "The app stopped reading it on 12 Dec. Someone who manages apps and is a member of #finance decides. Rafael Lima and Bia Nunes can."}
            />
          </List>
        </Sec>
        <Sec title="Accounts" count={5}>
          <List aria-label="Accounts">
            <Row
              icon="plug"
              title="WhatsApp Business"
              chip={
                <Chip tone="done" icon="check">
                  Connected
                </Chip>
              }
              end={
                <MoreMenu label="Actions for WhatsApp Business">
                  <MenuItem icon="refresh" onSelect={() => proto.connect("meta", "reconnect")}>
                    Replace
                  </MenuItem>
                  <MenuItem icon="power">Disconnect</MenuItem>
                  <MenuItem icon="undo" danger>
                    Take back
                  </MenuItem>
                </MoreMenu>
              }
              body="The workspace's · Connected as Clínica Vida, number ending 0142 · by Marina Costa on 3 Nov · used only toward graph.facebook.com"
            />
            <Row icon="plug" title="Billing system" chip={<Chip tone="waiting">Not connected</Chip>} body="The workspace's · 12 fields · used only toward api.billing.example.com and auth.billing.example.com" />
            <Row icon="plug" title="Insurer portals" onOpen={() => proto.set({ open: "portals" })} chip={<Chip tone="waiting">1 needs reconnect</Chip>} end={<span className="small muted">{ENTRY_TOTAL} connected</span>} body="The workspace's, one per insurer · used only toward portal.insurers.example.com" />
            <Row
              icon="plug"
              title="WhatsApp device"
              chip={<Chip icon="key">Held by the app</Chip>}
              end={
                <Button size="sm" icon="external">
                  Open the app's page
                </Button>
              }
              body="4 numbers paired. This app holds its own sign-in to web.whatsapp.com and mmg.whatsapp.net, and its code can read it. A number is paired, and paired again, on the app's own page."
            />
            <Row
              icon="plug"
              title="Google Calendar"
              chip={<Chip>Each person's own</Chip>}
              end={
                <Button size="sm" onClick={() => proto.connect("google", "new", "start")}>
                  Connect yours
                </Button>
              }
              body="14 of the 22 people who use the app connected theirs. Each one sees and disconnects their own under Settings, Workspace apps."
            />
          </List>
        </Sec>
        <Sec title="Places it reads" count={PLACES.length} note="Counts by day, never what was read">
          <List aria-label="Places it reads">
            {PLACES.map((x) => (
              <PlaceRow key={x.id} p={x} />
            ))}
          </List>
        </Sec>
        <Sec title="Everything else it reaches" count={12}>
          <List aria-label="Everything else it reaches">
            <Row icon="globe" title="5 outside addresses" body="graph.facebook.com, lookaside.fbsbx.com, portal.insurers.example.com, api.billing.example.com, auth.billing.example.com" />
            <Row icon="bolt" title="1 Listener, 2 schedules, 1 webhook" body="WhatsApp device keeps running all the time and holds a connection open to web.whatsapp.com and mmg.whatsapp.net." />
            <Row icon="agent" title="Gives work to Ada, who may act" body="Up to 10% of Ada's monthly budget. Whoever manages Ada switched it on." />
            <Row icon="code" title="Offers 3 tools to agents" body="2 App skills come with them." />
          </List>
        </Sec>
      </div>
    </AppPage>
  );
}

export function WidenDialog() {
  const [agree, setAgree] = useState(false);
  const privates = PLACES.filter((x) => x.private && x.state !== "stopped");
  return (
    <Dialog open onOpenChange={(o) => !o && proto.close()} title="Share Clinic inbox with more people" leading={<AppMark color="green" name="Clinic inbox" size={28} />}>
      <DialogBody>
        <FormStack>
          <Field label="Who can use it">
            <Select value="sales" onValueChange={() => {}} options={[{ value: "now", label: "Front desk (22 people), as now" }, { value: "sales", label: "Front desk and Sales (64 people)" }, { value: "all", label: "Everyone in the workspace (212 people)" }]} />
          </Field>
          <Notice tone="warn" icon="lock" title="42 more people will see what it shows from private places.">
            The app reads these, and whoever uses it may see what it shows from them, member or not.
          </Notice>
          <ul className="ps-privates">
            {privates.map((x) => (
              <li key={x.id}>
                <Icon name={x.icon} size={16} tone="muted" />
                <span>
                  <b>{x.name}</b>
                  <small>{x.id === "support" ? "A private channel of 9 members. You are one." : "A private folder shared with 6 people. You are one."}</small>
                </span>
              </li>
            ))}
          </ul>
          <label className="ps-agree">
            <Checkbox checked={agree} onCheckedChange={setAgree} />
            <span>I am a member of both and agree that these 64 people may see what the app shows from them.</span>
          </label>
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button onClick={proto.close}>Cancel</Button>
        <Button variant="primary" disabled={!agree} onClick={proto.close}>
          Share with 64 people
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function ConfirmDialog() {
  return (
    <Dialog open onOpenChange={(o) => !o && proto.close()} title="#finance turned private" leading={<AppMark color="green" name="Clinic inbox" size={28} />} size="sm">
      <DialogBody>
        <FormStack>
          <p className="pa-plain">Clinic inbox read #finance while everyone could. It stopped on 12 Dec, when Bia Nunes made the channel private.</p>
          <p className="pa-plain">If you let it read again, the 22 people who use the app may see what it shows from #finance, members of the channel or not.</p>
          <p className="pa-quiet">Copies it made before 12 Dec may remain in its own data either way.</p>
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button variant="danger" onClick={proto.close}>
          Take this piece back
        </Button>
        <Button variant="primary" onClick={proto.close}>
          Let it read #finance again
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The card the building agent posts: the same dialog opens from it. */
export function ChatScreen() {
  const p = useProto();
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid pa-chat">
        <PageHeader title="Ada" />
        <DayDivider>Today</DayDivider>
        <Message avatar={<Avatar name="Ada" />} author="Ada" time="10:14 AM" agent>
          <MessageText>Version 8 is built and I can test everything except the invoices. Those need the billing system's account, which Rafael Lima approved this morning.</MessageText>
          <div className="pa-card">
            <span className="pa-card__h pa-iconline">
              <AppMark color="green" name="Clinic inbox" size={20} />
              <b>Clinic inbox needs its Billing system account</b>
            </span>
            <span className="small muted">The workspace's, 12 fields. Used only toward api.billing.example.com and auth.billing.example.com.</span>
            <span className="small muted">You enter it in a dialog of agentes.chat. Nothing you type passes through this chat, through Ada or through the app's code.</span>
            <span className="pa-acts">
              <Button variant="primary" size="sm" onClick={() => proto.connect("billing", "new", p.step)}>
                Connect
              </Button>
              <Button size="sm">Not now</Button>
            </span>
          </div>
        </Message>
      </div>
    </section>
  );
}

/** The app's own page asks through the Bridge: the page draws its own button, the platform draws the dialog. */
export function PageScreen() {
  const p = useProto();
  const [asked, setAsked] = useState(false);
  const may = p.as === "manager";
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader lead={<AppMark color="green" name="Clinic inbox" size={28} />} title="Clinic inbox" actions={<Button size="sm">Manage</Button>} />
        <div className="ps-frame">
          <span className="ps-frame__tag small muted">The app's own page, drawn by its code in the sealed frame</span>
          <EmptyState
            title="No invoices yet"
            size="panel"
            actions={
              <Button variant="primary" onClick={() => (may ? proto.connect("billing", "new", p.step) : setAsked(true))}>
                Connect the billing system
              </Button>
            }
          >
            Invoices come from the billing system. Connect its account and they show here.
          </EmptyState>
        </div>
      </div>
      <Dialog open={asked} onOpenChange={setAsked} title="Connect Billing system" leading={<AppMark color="green" name="Clinic inbox" size={28} />} size="sm">
        <DialogBody>
          <p className="pa-plain">This account is the workspace's. Its owner, Marina Costa, or someone who manages apps connects it.</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setAsked(false)}>Close</Button>
          <Button variant="primary" onClick={() => setAsked(false)}>
            Ask Marina Costa
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}
