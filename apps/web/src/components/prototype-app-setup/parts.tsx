// PROTOTYPE, throwaway: never merged. The small parts every screen of the prototype shares.
import { AppMark, Button, Chip, FactLine, GroupHeading, Icon, type IconName, type IconProps, type LineFact, PageHeader, TabPanel, Tabs } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { proto, useProto } from "./store";

export type IconTone = NonNullable<IconProps["tone"]>;
export const num = (n: number) => n.toLocaleString("en-US");

/** A row of a list: a mark, a name that may open something, a chip, what ends its line, and a line under it. */
export function Row({ icon, tone, mark, title, onOpen, chip, end, body, on }: { icon?: IconName; tone?: IconTone; mark?: ReactNode; title: ReactNode; onOpen?: () => void; chip?: ReactNode; end?: ReactNode; body?: ReactNode; on?: boolean }) {
  return (
    <div className="ac-list__row ac-mediarow ac-mediarow--row pm-row pa-line" data-on={on ? "" : undefined}>
      <span className="ac-mediarow__face">{mark ?? (icon && <Icon name={icon} size={16} tone={tone ?? "muted"} />)}</span>
      <span className="ac-mediarow__head">
        {onOpen ? (
          <Button variant="link" className="pa-line__open" onClick={onOpen}>
            {title}
          </Button>
        ) : (
          <b className="ps-rowname">{title}</b>
        )}
        {chip}
      </span>
      {end && <span className="ac-mediarow__end ac-mediarow__end--wrap">{end}</span>}
      {body && <span className="ac-mediarow__body small muted">{body}</span>}
    </div>
  );
}

export const Sec = ({ title, count, aside, note, children }: { title: string; count?: ReactNode; aside?: ReactNode; note?: ReactNode; children: ReactNode }) => (
  <section className="pm-sec" aria-label={title}>
    <GroupHeading title={title} count={count} aside={aside} note={note} />
    {children}
  </section>
);

/** Source as it is: numbered lines in the code face, wrapped and never cut. */
export const Code = ({ lines, from = 1 }: { lines: string[]; from?: number }) => (
  <ol className="ps-code" start={from}>
    {lines.map((l, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: lines repeat; their order is their identity
      <li key={i}>
        <code>{l || " "}</code>
      </li>
    ))}
  </ol>
);

export const Back = ({ to, onClick }: { to: string; onClick: () => void }) => (
  <Button className="pa-own__back" variant="ghost" size="sm" icon="chevronLeft" onClick={onClick}>
    {to}
  </Button>
);

const APP_FACTS: LineFact[] = [
  { key: "owner", icon: "person", text: "Owner Marina Costa" },
  { key: "version", icon: "layers", text: "Version 7 is live" },
  { key: "by", icon: "agent", text: "Built by Ada" },
];
const TABS = [
  { value: "reach", label: "Reach · 3 to look at", count: 21 },
  { value: "tools", label: "Tools", count: 3 },
  { value: "versions", label: "Versions · 1 ready", count: 8 },
  { value: "activity", label: "Activity" },
  { value: "data", label: "Data" },
];

/** The page that manages one app, as decided before this prototype: its head, its tabs, and one tab's content. */
export function AppPage({ tab, children, draft }: { tab: "reach" | "versions"; children: ReactNode; draft?: boolean }) {
  const p = useProto();
  return (
    <section className="pm-page pm-scroll" aria-label="Prototype">
      <div className="page page--mid">
        <PageHeader
          className="pm-apphead"
          lead={
            <span className="pm-apphead__lead">
              <Button variant="ghost" size="sm" iconOnly icon="chevronLeft" aria-label="Every app" />
              <AppMark color="green" name="Clinic inbox" size={28} />
            </span>
          }
          title={draft ? "Clinic inbox (imported)" : "Clinic inbox"}
          count={
            draft ? (
              <Chip>Draft</Chip>
            ) : (
              <Chip tone="done" icon="check">
                Live
              </Chip>
            )
          }
          meta={<FactLine facts={draft ? [{ key: "owner", icon: "person", text: "Owner Walter, only you use it" }, { key: "version", icon: "layers", text: "Version 1, not live" }] : APP_FACTS} />}
          actions={
            draft ? undefined : (
              <span className="pa-acts">
                {p.as === "manager" && <Button onClick={() => proto.set({ dialog: "widen" })}>Share</Button>}
                <Button>Pause</Button>
              </span>
            )
          }
        />
        <Tabs
          label="Manage Clinic inbox"
          value={tab}
          onValueChange={(v) => (v === "reach" || v === "versions") && proto.set({ screen: v, dialog: "none", open: "none" })}
          items={draft ? [{ value: "reach", label: "Reach · 20 asked", count: 0 }, { value: "tools", label: "Tools", count: 3 }, { value: "versions", label: "Versions", count: 1 }, { value: "activity", label: "Activity" }, { value: "data", label: "Data" }] : TABS}
        >
          <TabPanel value={tab}>{children}</TabPanel>
        </Tabs>
      </div>
    </section>
  );
}
