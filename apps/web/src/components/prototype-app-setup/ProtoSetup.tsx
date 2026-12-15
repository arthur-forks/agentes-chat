// PROTOTYPE, throwaway: never merged. Connecting an App account, reading a Version and moving a Package, for the
// people who manage a workspace app. Three screens come in three variants each, switchable with `?variant=A|B|C` on
// their own story (apps/web/stories/prototype/AppSetup.stories.tsx); the rest is drawn once.
//
// Words are written here in English and nothing is saved: the question is how it reads, not how it is built.
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ConnectDialog, OAuthDialog } from "./Connect";
import type { AcctKey } from "./data";
import { ImportScreen } from "./Import";
import { AgentScreen, ConnectorsScreen, Phones, VaultScreen } from "./Other";
import { ChatScreen, ConfirmDialog, PageScreen, ReachScreen, WidenDialog } from "./Reach";
import { DIALOGS, type Dialog, IMPORT_STEPS, type ImportStep, type Part, proto, SCREENS, type Screen, STEPS, type Step, useProto, VARIANTS, type Viewer } from "./store";
import { ExportDialog, GoLiveDialog, VersionScreen, VersionsScreen } from "./Version";
import "../prototype-app-manage/proto-manage.css";
import "../prototype-app-activity/proto-activity.css";
import "./proto-setup.css";

const ACCT_NAMES: { value: AcctKey; label: string }[] = [
  { value: "billing", label: "12 fields" },
  { value: "meta", label: "1 field" },
  { value: "portal", label: "One of many" },
  { value: "google", label: "A person's own" },
];
const PARTS: { value: Part; label: string }[] = [
  { value: "changes", label: "What changed" },
  { value: "needs", label: "What it needs" },
  { value: "told", label: "What agents are told" },
  { value: "packages", label: "Packages" },
  { value: "source", label: "Source" },
  { value: "file", label: "One file" },
];

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    // biome-ignore lint: the prototype's own bar, apart from the design it shows
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Switcher() {
  const p = useProto();
  const set = VARIANTS[p.screen];
  const v = set?.find((x) => x.key === p.variant) ?? set?.[0];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], [role=tablist], [role=menu], [role=toolbar], [role=radiogroup], [role=dialog], [role=listbox]")) return;
      if (e.key === "ArrowLeft") proto.flip(-1);
      if (e.key === "ArrowRight") proto.flip(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const connecting = p.dialog === "connect" || p.dialog === "oauth";
  const asks = p.screen === "reach" || p.screen === "chat" || p.screen === "page";
  const more: ReactNode[] = [];
  if (asks || p.screen === "versions" || p.screen === "version")
    more.push(<Pick key="dialog" label="Dialog" value={p.dialog} options={DIALOGS} onChange={(dialog: Dialog) => proto.set({ dialog, acct: dialog === "oauth" ? "google" : p.acct === "google" ? "billing" : p.acct })} />);
  if (connecting) {
    if (p.dialog === "connect") more.push(<Pick key="acct" label="Account" value={p.acct} options={ACCT_NAMES.filter((a) => a.value !== "google")} onChange={(acct: AcctKey) => proto.set({ acct })} />);
    more.push(<Pick key="step" label="State" value={p.step} options={STEPS} onChange={(step: Step) => proto.set({ step })} />);
    if (p.dialog === "connect")
      more.push(
        // biome-ignore lint: the prototype's own bar
        <button key="why" type="button" aria-pressed={p.why === "reconnect"} onClick={() => proto.set({ why: p.why === "reconnect" ? "new" : "reconnect" })}>
          Reconnect
        </button>,
      );
  }
  if (p.screen === "reach" && !connecting)
    more.push(
      // biome-ignore lint: the prototype's own bar
      <button key="open" type="button" aria-pressed={p.open === "portals"} onClick={() => proto.set({ open: p.open === "portals" ? "none" : "portals" })}>
        38 accounts
      </button>,
    );
  if (p.screen === "version") more.push(<Pick key="part" label="Part" value={p.part} options={PARTS} onChange={(part: Part) => proto.set({ part })} />);
  if (p.screen === "import") {
    more.push(<Pick key="imp" label="Step" value={p.imp} options={IMPORT_STEPS} onChange={(imp: ImportStep) => proto.set({ imp })} />);
    more.push(
      // biome-ignore lint: the prototype's own bar
      <button key="origin" type="button" aria-pressed={p.origin === "none"} onClick={() => proto.set({ origin: p.origin === "none" ? "match" : "none" })}>
        No app from it
      </button>,
    );
  }
  if (asks || p.screen === "connectors")
    more.push(
      // biome-ignore lint: the prototype's own bar
      <button key="as" type="button" aria-pressed={p.as === "member"} onClick={() => proto.set({ as: (p.as === "member" ? "manager" : "member") as Viewer })}>
        Not a manager
      </button>,
    );
  return (
    <div className="pa-dock">
      <div className="pm-gist">{v ? v.gist : "This screen is the same in the three variants."}</div>
      {/* biome-ignore-start lint: the prototype's own bar, apart from the design it shows */}
      <div className="pm-switch">
        <span className="pm-switch__tag">PROTOTYPE</span>
        {v && (
          <>
            <button type="button" aria-label="Previous variant" onClick={() => proto.flip(-1)}>
              ←
            </button>
            <span className="pm-switch__label">
              {v.key} ({v.name})
            </span>
            <button type="button" aria-label="Next variant" onClick={() => proto.flip(1)}>
              →
            </button>
          </>
        )}
        <Pick label="Screen" value={p.screen} options={SCREENS} onChange={(screen: Screen) => proto.set({ screen, dialog: "none", open: "none" })} />
        {more}
      </div>
      {/* biome-ignore-end lint: the prototype's own bar */}
    </div>
  );
}

function ScreenOf() {
  const p = useProto();
  if (p.screen === "reach") return <ReachScreen />;
  if (p.screen === "chat") return <ChatScreen />;
  if (p.screen === "page") return <PageScreen />;
  if (p.screen === "versions") return <VersionsScreen />;
  if (p.screen === "version") return <VersionScreen />;
  if (p.screen === "import") return <ImportScreen />;
  if (p.screen === "agent") return <AgentScreen />;
  if (p.screen === "connectors") return <ConnectorsScreen />;
  if (p.screen === "vault") return <VaultScreen />;
  return null;
}

function DialogOf() {
  const p = useProto();
  if (p.dialog === "connect") return <ConnectDialog key={`${p.acct}-${p.why}-${p.step}-${p.variant}`} />;
  if (p.dialog === "oauth") return <OAuthDialog key={p.step} />;
  if (p.dialog === "widen") return <WidenDialog />;
  if (p.dialog === "confirm") return <ConfirmDialog />;
  if (p.dialog === "export") return <ExportDialog />;
  if (p.dialog === "golive") return <GoLiveDialog />;
  return null;
}

/** Mounted once by the sidebar: everything the prototype draws, over the product's own page. */
export function ProtoSetupRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (p.on) setPages(document.querySelector(".shell__pages"));
  }, [p.on]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(<ScreenOf />, pages)}
      <DialogOf />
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
