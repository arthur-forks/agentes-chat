// PROTOTYPE, throwaway: never merged. A Version that is not live, opened as a test: the host's line saying so, the
// switches in three places, a page that crashes on load, a Test database dropped while its page is open, and pairing an
// account the app holds itself inside a test. The page in the frame is told nothing of the test.
import {
  Button,
  Chip,
  CloseButton,
  Dialog,
  DialogBody,
  EmptyState,
  Field,
  FormStack,
  Icon,
  InfoHint,
  Menu,
  MenuCheckboxItem,
  Popover,
  Segmented,
  Select,
  SettingRow,
  SettingRows,
  Switch,
} from "@agenteschat/ui";
import { useState } from "react";
import { AppFrame, type PageError } from "./Frame";
import { AppHost, appName, HostLine, LOOKERS, lookerOf, may, OWNER, openScreen, TEST, useNarrow } from "./parts";
import { type Lang, proto, useProto } from "./store";

const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "pt-BR", label: "Português" },
  { value: "ar", label: "العربية" },
];
const MEETS = [
  { key: "paused", label: "Paused", about: "Reads answer. Every change is refused, as when the app is paused." },
  { key: "notlent", label: "Not lent", about: "As for a person who lent the app no view of the workspace." },
  { key: "slow", label: "Slow reads", about: "Reads take longer than the page waits before saying so." },
  { key: "failing", label: "Failing reads", about: "Every read fails." },
  { key: "failwrite", label: "A failing write", about: "The next change fails once." },
] as const;
type Meet = (typeof MEETS)[number]["key"];

function useMeets() {
  const p = useProto();
  const on: Record<Meet, boolean> = {
    paused: p.paused,
    notlent: !p.lent,
    slow: p.net === "slow",
    failing: p.net === "failing",
    failwrite: p.failwrite,
  };
  const set = (k: Meet, v: boolean) => {
    if (k === "paused") proto.set({ paused: v });
    if (k === "notlent") proto.set({ lent: !v });
    if (k === "slow") proto.set({ net: v ? "slow" : "normal" });
    if (k === "failing") proto.set({ net: v ? "failing" : "normal" });
    if (k === "failwrite") proto.set({ failwrite: v });
  };
  return { on, set, count: Object.values(on).filter(Boolean).length };
}
const reset = () =>
  proto.set({
    who: "owner",
    w: "1280",
    ptheme: "light",
    lang: "en",
    paused: false,
    lent: true,
    net: "normal",
    failwrite: false,
  });

const Who = ({ size = "sm" }: { size?: "sm" | "md" }) => {
  const p = useProto();
  return (
    <Select
      aria-label="Who is looking"
      size={size}
      value={p.who}
      onValueChange={(who) => proto.set({ who })}
      options={LOOKERS}
    />
  );
};
const Width = ({ block }: { block?: boolean }) => {
  const p = useProto();
  return (
    <Segmented
      label="Width"
      size="sm"
      block={block}
      value={p.w}
      onValueChange={(w) => proto.set({ w })}
      options={[
        { value: "1280", label: "1280" },
        { value: "390", label: "390" },
      ]}
    />
  );
};
const Theme = ({ block }: { block?: boolean }) => {
  const p = useProto();
  return (
    <Segmented
      label="Theme"
      size="sm"
      block={block}
      value={p.ptheme}
      onValueChange={(ptheme) => proto.set({ ptheme })}
      options={[
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ]}
    />
  );
};
const Language = ({ size = "sm" }: { size?: "sm" | "md" }) => {
  const p = useProto();
  return (
    <Select
      aria-label="Language"
      size={size}
      value={p.lang}
      onValueChange={(lang) => proto.set({ lang })}
      options={LANGS}
    />
  );
};

/** The switches with their names, one under the other: the panel beside the frame, and the sheet on the phone. */
function SwitchList({ phone }: { phone?: boolean }) {
  const meets = useMeets();
  return (
    <div className="pt-switches">
      <FormStack>
        <Field label="Who is looking">
          <Who size="md" />
        </Field>
        {!phone && (
          <Field label="Width">
            <Width block />
          </Field>
        )}
        <Field label="Theme">
          <Theme block />
        </Field>
        <Field label="Language">
          <Language size="md" />
        </Field>
      </FormStack>
      <div>
        <h3 className="pt-switches__h ac-hintline">
          <span>What the page meets</span>
          <InfoHint name="What the page meets">
            States a page cannot reach by itself. The host answers as if they were so. The page is not told it is a
            test.
          </InfoHint>
        </h3>
        <SettingRows>
          {MEETS.map((m) => (
            <SettingRow key={m.key} title={m.label} hint={{ name: m.label, text: m.about }}>
              <Switch checked={meets.on[m.key]} onCheckedChange={(v) => meets.set(m.key, v)} />
            </SettingRow>
          ))}
        </SettingRows>
      </div>
      <Button size="sm" variant="ghost" icon="undo" onClick={reset} disabled={proto.switched() === 0}>
        Back to how it opens
      </Button>
    </div>
  );
}

/** Variant A: the switches as one bar of the host, above the page. */
function Rail() {
  const narrow = useNarrow();
  const meets = useMeets();
  return (
    <div className="pt-rail" role="toolbar" aria-label="Test switches">
      <span className="pt-rail__name ac-iconline">
        <Icon name="preference" size={16} />
        <span>Switches</span>
      </span>
      <Who />
      {!narrow && <Width />}
      <Theme />
      <Language />
      <Menu
        label="What the page meets"
        align="end"
        trigger={
          <Button size="sm" icon="bolt" aria-label="What the page meets">
            Meets{meets.count > 0 ? ` · ${meets.count}` : ""}
          </Button>
        }
      >
        {MEETS.map((m) => (
          <MenuCheckboxItem
            key={m.key}
            checked={meets.on[m.key]}
            onCheckedChange={(v) => meets.set(m.key, v)}
            description={m.about}
          >
            {m.label}
          </MenuCheckboxItem>
        ))}
      </Menu>
      {meets.count > 0 && !narrow && (
        <span className="pt-rail__on">
          {MEETS.filter((m) => meets.on[m.key]).map((m) => (
            <Chip key={m.key} tone="waiting">
              {m.label}
            </Chip>
          ))}
        </span>
      )}
    </div>
  );
}

const SwitchesButton = ({ pressed, onClick }: { pressed?: boolean; onClick?: () => void }) => {
  const n = proto.switched();
  return (
    <Button size="sm" icon="preference" aria-pressed={pressed} onClick={onClick}>
      Switches{n > 0 ? ` · ${n}` : ""}
    </Button>
  );
};

/** What a test's line says, and the ways out of the test. */
function TestLine({ switches, pairing, ended }: { switches?: React.ReactNode; pairing?: boolean; ended?: boolean }) {
  const p = useProto();
  const narrow = useNarrow();
  const can = may(p.as);
  if (ended)
    return (
      <HostLine tone="warn" icon={<Icon name="database" size={16} />} title="This test has ended.">
        Version {TEST} is live now.
      </HostLine>
    );
  const more = "Nothing here touches the live app or its data. Posts and notifications are recorded, not sent.";
  return (
    <HostLine
      tone="test"
      icon={<Icon name="eye" size={16} />}
      title={`A test of Version ${TEST}, on test data.`}
      actions={
        <>
          {switches}
          {can.goLive ? <Button size="sm">Make it live</Button> : null}
          <Button size="sm" variant="ghost" onClick={() => openScreen("ask", { state: "closed" })}>
            Leave the test
          </Button>
        </>
      }
    >
      {pairing ? "An account paired here ends with the test." : narrow ? null : more}
      {!can.goLive && !narrow ? ` ${OWNER}, its owner, makes it live.` : null}
    </HostLine>
  );
}

function Crashed({ error, onAgain }: { error: PageError; onAgain: () => void }) {
  const first = error.message.replace(/^Uncaught /, "");
  return (
    <div className="pt-cover">
      <EmptyState
        icon="alert"
        title={`Version ${TEST}'s page stopped before it drew anything`}
        actions={
          <span className="ac-acts">
            <Button variant="primary" onClick={() => openScreen("talk", { state: "plain" })}>
              Ask the builder to fix it
            </Button>
            <Button onClick={onAgain}>Try again</Button>
          </span>
        }
      >
        The host caught this from the page and kept it with the app's log. Asking posts it in the App conversation.
      </EmptyState>
      <ol className="pt-errs pt-cover__err">
        <li>
          <code>{first}</code>
        </li>
        <li>
          <code>at src/pages/inbox.tsx:4:22</code>
        </li>
      </ol>
    </div>
  );
}

const Dropped = ({ pairing }: { pairing?: boolean }) => (
  <div className="pt-cover pt-cover--over">
    <EmptyState
      icon="database"
      title="This test has ended"
      actions={
        <Button variant="primary" onClick={() => openScreen("ask", { state: "closed" })}>
          Open the live app
        </Button>
      }
    >
      Version {TEST} went live at 2:14 PM, so its Test database was dropped. What you typed into the test went with it
      {pairing ? ", and so did the number paired in it" : ""}.
    </EmptyState>
  </div>
);

export function TestScreen() {
  const p = useProto();
  const narrow = useNarrow();
  const [error, setError] = useState<PageError | null>(null);
  const [round, setRound] = useState(0);
  const looker = lookerOf(p.who);
  const panel = p.variant === "B" && !narrow;
  const sheet = narrow && p.variant !== "A";
  const pop = p.variant === "C" && !narrow;
  const [shut, setShut] = useState(false);
  const toggle = () => (panel ? setShut((v) => !v) : proto.set({ open: !p.open }));
  const crash = p.state === "crash";
  const ended = p.state === "dropped";
  return (
    <AppHost
      version={TEST}
      standing={ended ? "live" : "test"}
      inset={p.variant !== "C"}
      stageNote={`Version ${TEST}'s page, as ${looker.name} sees it`}
      onAsk={() => openScreen("ask", { state: "open" })}
      onTalk={() => openScreen("talk")}
      talkCount={3}
      sideOpen={panel && !shut && !ended}
      side={
        <aside className="pt-panel" aria-label="Test switches">
          <div className="pt-panel__head">
            <b>Test switches</b>
            <CloseButton label="Close the switches" onClick={toggle} />
          </div>
          <SwitchList />
        </aside>
      }
      lines={
        <>
          <TestLine
            ended={ended}
            switches={
              panel || sheet ? (
                <SwitchesButton pressed={panel ? !shut : p.open} onClick={toggle} />
              ) : pop ? (
                <Popover
                  label="Test switches"
                  side="bottom"
                  align="end"
                  open={p.open}
                  onOpenChange={(open) => proto.set({ open })}
                  className="pt-pop"
                  trigger={SwitchesButton({ pressed: p.open })}
                >
                  <SwitchList />
                </Popover>
              ) : undefined
            }
          />
          {p.variant === "A" && !ended && <Rail />}
          {p.paused && !ended && (
            <HostLine tone="warn" title={`Paused by ${OWNER}.`}>
              People can read it. Nothing can be changed and it does nothing by itself.
            </HostLine>
          )}
          {!p.lent && !ended && (
            <HostLine
              title={`${appName(false)} reads nothing of the workspace in ${looker.name === OWNER ? "your" : `${looker.name}'s`} name.`}
              actions={<Button size="sm">Review</Button>}
            >
              Some of this page stays empty.
            </HostLine>
          )}
        </>
      }
    >
      <div className="pt-device" data-w={narrow ? "fill" : p.w}>
        {crash && error ? (
          <Crashed
            error={error}
            onAgain={() => {
              setError(null);
              setRound((n) => n + 1);
            }}
          />
        ) : (
          <AppFrame
            key={`${round}${p.net}`}
            page={crash ? "crash" : "inbox"}
            route="/c/c2"
            title={`${appName()}, Version ${TEST}, as ${looker.name}`}
            appName={appName(false)}
            viewer={looker}
            theme={p.ptheme}
            lang={p.lang}
            paused={p.paused}
            lent={p.lent}
            net={p.net}
            failWrite={p.failwrite}
            worst={p.data === "worst"}
            onError={setError}
          />
        )}
        {p.state === "dropped" && <Dropped />}
      </div>
      <Dialog open={sheet && p.open} onOpenChange={(open) => proto.set({ open })} title="Test switches" size="sm">
        <DialogBody>
          <SwitchList phone />
        </DialogBody>
      </Dialog>
    </AppHost>
  );
}

const PAIR_WORDS = `It ends with the test: when Version ${TEST} goes live, or after 7 days unused. The live app keeps its own pairing.`;

export function PairScreen() {
  const p = useProto();
  const narrow = useNarrow();
  const looker = lookerOf("owner");
  const stopped = p.state === "stopped";
  const linked = p.state === "linked";
  return (
    <AppHost
      version={TEST}
      standing="test"
      inset
      stageNote={`Version ${TEST}'s page, as ${looker.name} sees it`}
      onAsk={() => openScreen("ask", { state: "open" })}
      onTalk={() => openScreen("talk")}
      talkCount={3}
      lines={
        <>
          <TestLine pairing={p.variant === "B"} switches={<SwitchesButton />} />
          {p.variant === "A" && !stopped && (
            <HostLine
              tone="warn"
              icon={<Icon name="plug" size={16} />}
              title={
                linked
                  ? "+55 11 5550-0199 is paired for this test only."
                  : "A number paired here is for this test only."
              }
              actions={
                linked ? (
                  <Button size="sm">End it now</Button>
                ) : (
                  <span className="pt-fact ac-iconline">
                    <Icon name="clock" size={14} />
                    <span>Its Listener runs 11 more minutes</span>
                  </span>
                )
              }
            >
              {linked
                ? `It ends when the test does, in 6 days at most. The live app keeps its own pairing.`
                : narrow
                  ? "It ends when the test does. The live app's pairing is not touched."
                  : PAIR_WORDS}
            </HostLine>
          )}
          {stopped && (
            <HostLine
              tone="warn"
              icon={<Icon name="clock" size={16} />}
              title="This test's Listener stopped after its 15 minutes."
              actions={<Button size="sm">Start it for 15 minutes</Button>}
            >
              No code can arrive until it runs again. In a test a Listener never starts by itself.
            </HostLine>
          )}
        </>
      }
    >
      <div className="pt-device" data-w={narrow ? "fill" : "1280"}>
        <AppFrame
          page="pairing"
          route="/number"
          title={`${appName()}, Version ${TEST}, as ${looker.name}`}
          appName={appName(false)}
          viewer={looker}
          theme={p.ptheme}
          lang={p.lang}
          pairing={stopped ? "starting" : linked ? "linked" : "code"}
          lent
        />
      </div>
    </AppHost>
  );
}
