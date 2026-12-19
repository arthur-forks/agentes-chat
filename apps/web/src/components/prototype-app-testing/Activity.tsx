// PROTOTYPE, throwaway: never merged. Test runs in the app's Activity, listed apart from the live app's, and one Test
// run opened: what it recorded and did not deliver, drawn as it would have looked, and what really happened.
import {
  Button,
  Chip,
  Disclosure,
  EmptyState,
  FactLine,
  GroupHeading,
  Icon,
  type IconName,
  List,
  Message,
  MessageText,
  Notice,
  PageHeader,
  Segmented,
  TabPanel,
  Tabs,
} from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { Agent, appName, BUILDER, EDITOR, LIVE, Mark, may, OWNER, openScreen, Plain, TEST } from "./parts";
import { proto, useProto } from "./store";

type Run = {
  id: string;
  icon: IconName;
  title: ReactNode;
  by: string;
  agent?: boolean;
  when: string;
  chip: ReactNode;
  kept?: string;
  note?: string;
  opens?: boolean;
};

const Done = ({ children = "Done" }: { children?: ReactNode }) => (
  <Chip tone="done" icon="check">
    {children}
  </Chip>
);
const c = (s: string) => <code className="ac-inlinecode">{s}</code>;

const RUNS: Run[] = [
  {
    id: "r1",
    icon: "clock",
    title: <>Fired the schedule {c("morning-reminders")}</>,
    by: BUILDER,
    agent: true,
    when: "10:48 AM",
    chip: <Done />,
    kept: "Recorded, not delivered: 1 post, 2 notifications",
    note: "1 outside call was really made",
    opens: true,
  },
  {
    id: "r2",
    icon: "eye",
    title: "Opened the page",
    by: OWNER,
    when: "10:51 AM",
    chip: <Done>14 calls</Done>,
    note: "1 call changed test data",
  },
  {
    id: "r3",
    icon: "bolt",
    title: <>Called the tool {c("reminders.list")}</>,
    by: BUILDER,
    agent: true,
    when: "10:44 AM",
    chip: <Done />,
  },
  {
    id: "r4",
    icon: "link",
    title: <>Sent a made-up call to the webhook {c("whatsapp")}, with an invalid signature</>,
    by: BUILDER,
    agent: true,
    when: "10:40 AM",
    chip: <Chip>Refused, as it should</Chip>,
  },
  {
    id: "r5",
    icon: "plug",
    title: <>Started the Listener {c("whatsapp")}</>,
    by: BUILDER,
    agent: true,
    when: "10:22 AM",
    chip: <Chip>Stopped after its 15 minutes</Chip>,
    note: "1 connection, 18 KB",
  },
  {
    id: "r6",
    icon: "layers",
    title: "Durable execution: Follow up with a made-up customer",
    by: BUILDER,
    agent: true,
    when: "10:15 AM",
    chip: <Chip tone="waiting">Halted at Step 3</Chip>,
    note: "needs_approval: calling api.billing.example.com is not approved yet",
  },
  {
    id: "r7",
    icon: "message",
    title: "Sent a made-up message to the message handler",
    by: "Atlas",
    agent: true,
    when: "9:58 AM",
    chip: <Done />,
    kept: "Recorded, not delivered: 1 post",
  },
];

function RunRow({ r }: { r: Run }) {
  const open = () => proto.set({ state: "run" });
  return (
    <div className="ac-list__row ac-mediarow ac-mediarow--row pt-run">
      <span className="ac-mediarow__face">
        <Icon name={r.icon} size={16} tone="muted" />
      </span>
      <span className="ac-mediarow__head">
        {r.opens ? (
          <Button variant="link" className="pt-run__open" onClick={open}>
            <span>{r.title}</span>
          </Button>
        ) : (
          <b className="pt-run__name">{r.title}</b>
        )}
        {r.chip}
      </span>
      <span className="ac-mediarow__end ac-mediarow__end--wrap">
        <span className="small muted tabular">{r.when}</span>
      </span>
      <span className="ac-mediarow__body small muted">
        <span className="pt-run__by">
          Started by {r.by}
          {r.agent ? ", with test_app" : ", by opening the test"}
        </span>
        {r.kept && <span className="pt-run__kept">{r.kept}</span>}
        {r.note && <span>{r.note}</span>}
      </span>
    </div>
  );
}

const TestRuns = () => (
  <>
    <GroupHeading title={`Version ${TEST}`} count={<Chip tone="info">A test</Chip>} />
    <p className="pt-headnote small muted">
      142 rows in its Test database. Dropped when it goes live, or after 7 days unused.
    </p>
    <List>
      {RUNS.map((r) => (
        <RunRow key={r.id} r={r} />
      ))}
    </List>
  </>
);

const COUNTS = [
  ["Running", 2],
  ["Sleeping", 14],
  ["Waiting", 3],
  ["Halted", 2],
  ["Done", 1208],
] as const;

const LiveActivity = ({ short }: { short?: boolean }) => (
  <>
    <dl className="pt-counts">
      {COUNTS.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className="tabular">{v.toLocaleString("en-US")}</dd>
        </div>
      ))}
    </dl>
    <GroupHeading title="Needs a person" count={2} />
    <List>
      <div className="ac-list__row ac-mediarow ac-mediarow--row pt-run">
        <span className="ac-mediarow__face">
          <Icon name="alert" size={16} tone="muted" />
        </span>
        <span className="ac-mediarow__head">
          <b className="pt-run__name">Order 1042 for Marta Oliveira</b>
          <Chip tone="waiting">Halted</Chip>
        </span>
        <span className="ac-mediarow__end ac-mediarow__end--wrap">
          <span className="small muted tabular">8:02 AM</span>
        </span>
        <span className="ac-mediarow__body small muted">Step 4, an outside call failed. On Version {LIVE}.</span>
      </div>
      {!short && (
        <div className="ac-list__row ac-mediarow ac-mediarow--row pt-run">
          <span className="ac-mediarow__face">
            <Icon name="alert" size={16} tone="muted" />
          </span>
          <span className="ac-mediarow__head">
            <b className="pt-run__name">Refund for Tito's Garage</b>
            <Chip tone="waiting">Halted</Chip>
          </span>
          <span className="ac-mediarow__end ac-mediarow__end--wrap">
            <span className="small muted tabular">Yesterday</span>
          </span>
          <span className="ac-mediarow__body small muted">Step 2, the app's code threw. On Version {LIVE}.</span>
        </div>
      )}
    </List>
  </>
);

const TABS = [
  { value: "reach", label: "Reach", count: 9 },
  { value: "tools", label: "Tools", count: 3 },
  { value: "versions", label: "Versions · 1 ready", count: 8 },
  { value: "activity", label: "Activity · 2 halted" },
  { value: "data", label: "Data" },
];

function ManagePage({ children }: { children: ReactNode }) {
  return (
    <Plain>
      <div className="page page--mid pt-manage">
        <PageHeader
          lead={
            <span className="pt-manage__lead">
              <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Every app" />
              <Mark />
            </span>
          }
          title={appName()}
          count={
            <Chip tone="done" icon="check">
              Live
            </Chip>
          }
          meta={
            <FactLine
              facts={[
                { key: "owner", icon: "person", text: `Owner ${OWNER}` },
                { key: "version", icon: "layers", text: `Version ${LIVE} is live` },
                { key: "by", icon: "agent", text: `Built by ${BUILDER}` },
              ]}
            />
          }
          actions={<Button>Pause</Button>}
        />
        <Tabs label={`Manage ${appName(false)}`} value="activity" onValueChange={() => {}} items={TABS}>
          <TabPanel value="activity">{children}</TabPanel>
        </Tabs>
      </div>
    </Plain>
  );
}

function ListScreen() {
  const p = useProto();
  const [which, setWhich] = useState<"live" | "test">("test");
  if (p.variant === "B")
    return (
      <ManagePage>
        <div className="pt-groups">
          <LiveActivity short />
          <section>
            <GroupHeading title="Test runs" count={RUNS.length} />
            <p className="pt-headnote small muted">Never counted above. A halted one tells nobody. Kept 7 days.</p>
            <Disclosure
              summary={`Version ${TEST}`}
              meta="142 rows in its Test database. Dropped when it goes live, or after 7 days unused."
              end={<Chip tone="info">A test</Chip>}
              defaultOpen
            >
              <List>
                {RUNS.map((r) => (
                  <RunRow key={r.id} r={r} />
                ))}
              </List>
            </Disclosure>
          </section>
        </div>
      </ManagePage>
    );
  return (
    <ManagePage>
      <div className="pt-groups">
        <Segmented
          label="Whose activity"
          value={which}
          onValueChange={setWhich}
          options={[
            { value: "live", label: "The live app" },
            { value: "test", label: "Test runs", count: RUNS.length },
          ]}
        />
        {which === "test" ? (
          <>
            <Notice icon="eye">
              Test runs are started by hand, by an agent or by a person opening a test. They are never counted with the
              live app's, and a halted one tells nobody. Kept 7 days.
            </Notice>
            <TestRuns />
          </>
        ) : (
          <LiveActivity />
        )}
      </div>
    </ManagePage>
  );
}

/** Something a Test run recorded and did not deliver, drawn as it would have looked. */
function Kept({ what, children }: { what: ReactNode; children: ReactNode }) {
  return (
    <figure className="pt-kept">
      <figcaption className="pt-kept__cap">
        <span>{what}</span>
        <Chip icon="block">Not delivered</Chip>
      </figcaption>
      <div className="pt-kept__as">{children}</div>
    </figure>
  );
}

const AppFace = () => <Mark size={32} />;

function RunScreen() {
  return (
    <Plain>
      <div className="page page--mid pt-manage">
        <PageHeader
          lead={
            <Button variant="ghost" size="sm" icon="chevronLeft" onClick={() => proto.set({ state: "list" })}>
              Activity
            </Button>
          }
          title={<>Fired the schedule {c("morning-reminders")}</>}
          count={
            <span className="pt-chips">
              <Chip tone="info" icon="eye">
                Test run
              </Chip>
              <Done />
            </span>
          }
          meta={
            <FactLine
              facts={[
                { key: "app", icon: "layers", text: `${appName(false)}, Version ${TEST}` },
                { key: "by", icon: <Agent name={BUILDER} size="xs" />, text: `Started by ${BUILDER} with test_app` },
                { key: "when", icon: "clock", text: "Today, 10:48 AM, took 1.2 s" },
              ]}
            />
          }
        />
        <div className="pt-groups">
          <p className="pt-plain">
            The handler ran as if the 8:00 AM slot had come: {c("firing { slot: 8:00 AM, missed: false }")}. It worked
            on Version {TEST}'s Test database.
          </p>

          <section>
            <GroupHeading title="Recorded, not delivered" count={3} note="As each would have looked" />
            <div className="pt-keptlist">
              <Kept
                what={
                  <>
                    A post in <b>#support</b>
                  </>
                }
              >
                <Message avatar={<AppFace />} author={appName(false)} meta={<Chip>App</Chip>} time="8:00 AM">
                  <MessageText>
                    3 appointments tomorrow have no confirmation yet: Marta Oliveira at 9:00, Cida Ferreira at 10:30,
                    Tito's Garage at 2:00 PM.
                  </MessageText>
                </Message>
              </Kept>
              <Kept
                what={
                  <>
                    A notification to <b>{EDITOR}</b>
                  </>
                }
              >
                <div className="pt-notif">
                  <Mark size={24} />
                  <span className="pt-notif__words">
                    <b>{appName(false)}</b>
                    <span>Cida Ferreira has not confirmed tomorrow's 10:30. You handle her conversation.</span>
                  </span>
                  <span className="small muted">now</span>
                </div>
              </Kept>
              <Kept
                what={
                  <>
                    A notification to <b>{OWNER}</b>
                  </>
                }
              >
                <div className="pt-notif">
                  <Mark size={24} />
                  <span className="pt-notif__words">
                    <b>{appName(false)}</b>
                    <span>Marta Oliveira has not confirmed tomorrow's 9:00. You handle her conversation.</span>
                  </span>
                  <span className="small muted">now</span>
                </div>
              </Kept>
            </div>
          </section>

          <section>
            <GroupHeading title="Really happened" count={2} />
            <p className="pt-headnote small muted">A Test run acts inside the Reach already approved</p>
            <Notice tone="warn" icon="alert" title="1 outside call was really made.">
              The WhatsApp Business account is approved for this app, so a test uses it too.
            </Notice>
            <List>
              <div className="ac-list__row ac-mediarow ac-mediarow--row pt-run">
                <span className="ac-mediarow__face">
                  <Icon name="globe" size={16} tone="muted" />
                </span>
                <span className="ac-mediarow__head">
                  <b className="pt-run__name">{c("POST")} graph.facebook.com</b>
                  <Chip>200</Chip>
                </span>
                <span className="ac-mediarow__end ac-mediarow__end--wrap">
                  <span className="small muted tabular">412 ms</span>
                </span>
                <span className="ac-mediarow__body small muted">
                  With the workspace's WhatsApp Business account. Never its content.
                </span>
              </div>
              <div className="ac-list__row ac-mediarow ac-mediarow--row pt-run">
                <span className="ac-mediarow__face">
                  <Icon name="database" size={16} tone="muted" />
                </span>
                <span className="ac-mediarow__head">
                  <b className="pt-run__name">Changes to the Test database</b>
                </span>
                <span className="ac-mediarow__body small muted">
                  {c("reminders")} 3 rows added. {c("appointments")} 3 rows changed.
                </span>
              </div>
            </List>
          </section>

          <section>
            <GroupHeading title="What the code logged" count={3} />
            <ol className="pt-errs">
              <li>
                <code>10:48:02.114 info found 3 appointments without a confirmation</code>
              </li>
              <li>
                <code>10:48:02.640 info asked for 1 template message</code>
              </li>
              <li>
                <code>10:48:03.301 info posted the summary, notified 2 people</code>
              </li>
            </ol>
          </section>
        </div>
      </div>
    </Plain>
  );
}

/** The edit level without manage_apps: the page that lists an app's runs is not theirs, their own Test runs included. */
function NotYours() {
  return (
    <Plain>
      <div className="page page--mid pt-manage">
        <PageHeader
          lead={
            <span className="pt-manage__lead">
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="chevronLeft"
                aria-label="Back to the app"
                onClick={() => openScreen("ask", { state: "closed" })}
              />
              <Mark />
            </span>
          }
          title={appName()}
        />
        <div className="pt-notyours">
          <EmptyState
            icon="lock"
            title={`${OWNER} and the people who manage apps open this page`}
            actions={
              <>
                <Button variant="primary" onClick={() => openScreen("test")}>
                  Open Version {TEST} as a test
                </Button>
                <Button>Ask {OWNER}</Button>
              </>
            }
          >
            With the edit level you use {appName(false)}, open a Version as a test, comment on its page and ask for a
            change. Its Test runs are listed here, yours too, so you cannot look at what a test of yours recorded.
          </EmptyState>
        </div>
      </div>
    </Plain>
  );
}

export function ActivityScreen() {
  const p = useProto();
  const can = may(p.as);
  if (!can.owner && !can.manage) return <NotYours />;
  return p.state === "run" ? <RunScreen /> : <ListScreen />;
}
