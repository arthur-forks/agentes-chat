// PROTOTYPE, throwaway: never merged. The made-up app and people, and the parts every screen shares: the app's page as
// the host draws it (its header, the host's own lines, the stage the sealed frame stands on, a column beside it).
import { AppMark, Avatar, Button, Chip, CountChip, cx, MenuItem, MoreMenu, useMatchMedia } from "@agenteschat/ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { PEOPLE } from "./Frame";
import { type As, proto, readProto, useProto } from "./store";

/** Ninety characters, the longest an app's name may be. */
export const LONG_NAME = "Clinic inbox for the front desk, the billing office and the weekend on-call team of Lisbon";
export const appName = (worst = readProto().data === "worst") => (worst ? LONG_NAME : "Clinic inbox");
export const LIVE = 7;
export const TEST = 8;

export const OWNER = "Walter";
export const BUILDER = "Ada";
export const ADMIN = "Rafael Lima";
export const EDITOR = "Bruno Lima";
export const youAre = (as: As) => (as === "owner" ? OWNER : as === "edit" ? EDITOR : ADMIN);
/** What the person at the screen may do. The owner here does not manage apps: approving Reach is someone else's. */
export const may = (as: As) => ({
  owner: as === "owner",
  manage: as === "manager",
  goLive: as === "owner" || as === "manager",
});
export const lookerOf = (who: "owner" | "edit" | "use") => PEOPLE[who === "owner" ? 0 : who === "edit" ? 1 : 2];
export const LOOKERS = [
  { value: "owner" as const, label: "Walter, its owner" },
  { value: "edit" as const, label: "Bruno Lima, edit level" },
  { value: "use" as const, label: "Carla Mendes, who only uses it" },
];

export const Person = ({ name, size = "sm" }: { name: string; size?: "xs" | "sm" | "md" }) => (
  <Avatar name={name} size={size} />
);
export const Agent = ({ name, size = "sm" }: { name: string; size?: "xs" | "sm" | "md" }) => (
  <Avatar kind="agent" name={name} size={size} />
);
export const Mark = ({ size = 28 }: { size?: number }) => <AppMark color="green" name="Clinic inbox" size={size} />;

const watchTheme = (on: () => void) => {
  const seen = new MutationObserver(on);
  seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
};
/** The product's own theme now: a live app's page is drawn in it. */
export const useHostTheme = (): "light" | "dark" =>
  useSyncExternalStore(watchTheme, () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));

/** 760 and under: the web app at a phone's width, standing in for the phone app's twin. */
export const useNarrow = () => useMatchMedia("(max-width: 760px)");

/** A Version's standing as one chip. */
export function VersionChip({ n, standing }: { n: number; standing: "live" | "test" }) {
  return standing === "live" ? (
    <Chip tone="done" icon="check">
      Version {n}, live
    </Chip>
  ) : (
    <Chip tone="info" icon="eye">
      Version {n}, a test
    </Chip>
  );
}

/**
 * The app's page as the host draws it. Everything here is the host's: the header, the lines under it, the column
 * beside the page. `children` is the stage, which holds the sealed frame.
 */
export function AppHost({
  version,
  standing,
  lines,
  side,
  sideOpen = true,
  talkCount,
  talkOpen,
  onTalk,
  onAsk,
  askOn,
  children,
  stageNote,
  inset,
  stack,
}: {
  /** On a phone the page stays above the column, as a picture stays above its comments. */ stack?: boolean;
  version: number;
  standing: "live" | "test";
  lines?: ReactNode;
  side?: ReactNode;
  sideOpen?: boolean;
  talkCount?: number;
  talkOpen?: boolean;
  onTalk?: () => void;
  onAsk?: () => void;
  askOn?: boolean;
  children: ReactNode /** A quiet label on the stage's edge, when the page stands inset. */;
  stageNote?: ReactNode /** The page stands inset on a stage, away from the host's own controls. */;
  inset?: boolean;
}) {
  const p = useProto();
  const narrow = useNarrow();
  const can = may(p.as);
  const beside = Boolean(side) && sideOpen;
  return (
    <section className="pt-page" aria-label="Prototype">
      <header className="pt-apphead">
        {narrow && <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Back" />}
        <Mark size={narrow ? 24 : 28} />
        <h1 className="pt-apphead__name">{appName()}</h1>
        <VersionChip n={version} standing={standing} />
        <span className="pt-apphead__acts">
          {onAsk && (
            <Button
              size="sm"
              icon="edit"
              iconOnly={narrow}
              aria-label="Ask for a change"
              aria-pressed={askOn || undefined}
              onClick={onAsk}
            >
              {narrow ? undefined : "Ask for a change"}
            </Button>
          )}
          {onTalk && (
            <Button
              size="sm"
              variant="ghost"
              icon="comment"
              iconOnly={!talkCount}
              aria-label="App conversation"
              aria-pressed={talkOpen}
              onClick={onTalk}
            >
              {talkCount ? <CountChip size="sm">{talkCount}</CountChip> : undefined}
            </Button>
          )}
          {(can.owner || can.manage) && !narrow && <Button size="sm">Manage</Button>}
          <MoreMenu label="More about this app">
            {(can.owner || can.manage) && narrow && <MenuItem icon="settings">Manage</MenuItem>}
            <MenuItem icon="layers">Versions</MenuItem>
            <MenuItem icon="eye">What it holds of yours</MenuItem>
            <MenuItem icon="bell">Mute</MenuItem>
          </MoreMenu>
        </span>
      </header>
      {lines}
      <div className={cx("pt-body", beside && "pt-body--side", beside && stack && "pt-body--stack")}>
        <div className={cx("pt-stage", inset && "pt-stage--inset")}>
          {inset && stageNote && <span className="pt-stage__note">{stageNote}</span>}
          {children}
        </div>
        {beside && side}
      </div>
    </section>
  );
}

/** A line of the host's own across the app's page, under its header. */
export function HostLine({
  tone = "plain",
  icon,
  title,
  children,
  actions,
}: {
  tone?: "plain" | "test" | "warn" | "danger";
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={cx("pt-line ac-actline", `pt-line--${tone}`)} role="status">
      <p className={cx("pt-line__words", Boolean(icon) && "ac-iconline")}>
        {icon}
        <span>
          {title && <b>{title}</b>}
          {title && children ? " " : null}
          {children}
        </span>
      </p>
      {actions && <span className="ac-acts pt-line__acts">{actions}</span>}
    </div>
  );
}

/** A page of the product that is not an app's: a chat, the page that manages the app. */
export function Plain({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cx("pt-page pt-scroll", className)} aria-label="Prototype">
      {children}
    </section>
  );
}

export const openScreen = (
  screen: Parameters<typeof proto.set>[0]["screen"],
  more: Parameters<typeof proto.set>[0] = {},
) => proto.set({ screen, ...more });
