// PROTOTYPE, throwaway: never merged. Three variants of where workspace apps sit in the sidebar, switchable with
// `?variant=A|B|C` on the sidebar's own story (apps/web/stories/prototype/AppsInSidebar.stories.tsx).
//
//   A  A section in the list     apps are rows under their own heading, an open app's pages hang under its row
//   B  Tiles in the column       each app is a tile among the tools, its pages are tabs over the page
//   C  One Apps tool             one tile opens every app, and inside an app the list becomes the app's own
//
// Words are written here in English and nothing is saved: the question is where things sit, not how they are built.
import { BLOCK_KIT_CSS } from "@agenteschat/client/lib/block-kit";
import { isolatedPage, PAGE_SANDBOX } from "@agenteschat/client/lib/isolated-page";
import {
  AppMark,
  Button,
  CountBadge,
  CountChip,
  Dialog,
  Icon,
  Menu,
  MenuHeading,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  Segmented,
  Tabs,
} from "@agenteschat/ui";
import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { DATA_SETS, type DataSet, type ProtoApp, pageBody } from "./data";
import "./proto-apps.css";
import { type Place, proto, useProto, VARIANTS } from "./store";

const badge = (n: number) => (n > 99 ? "99+" : String(n));

/** What waits on me in red, what is only unread in the quiet chip: the sidebar's own two counts. */
function Count({ app }: { app: ProtoApp }) {
  if (app.mine > 0) return <CountBadge aria-label={`${app.mine} waiting on you`}>{badge(app.mine)}</CountBadge>;
  if (app.unread > 0) return <CountChip className="sidebar__count">{badge(app.unread)}</CountChip>;
  return null;
}

/** An app's own menu, the same wherever its row or tile is. */
function AppMenuItems({ app }: { app: ProtoApp }) {
  const p = useProto();
  const place = p.placeOf(app);
  return (
    <>
      {place !== "always" && (
        <MenuItem icon="pin" onSelect={() => proto.place(app.id, "always")}>
          Keep in the sidebar
        </MenuItem>
      )}
      {place === "always" && (
        <MenuItem icon="more" onSelect={() => proto.place(app.id, "more")}>
          Move to More apps
        </MenuItem>
      )}
      <MenuItem icon="eyeOff" onSelect={() => proto.place(app.id, "hidden")}>
        Hide from my sidebar
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="audiencePeople">Who can use it</MenuItem>
      <MenuItem icon="agent">Ask for a change</MenuItem>
      <MenuItem icon="settings">App settings</MenuItem>
    </>
  );
}

/** An app with many pages must not push the rest of the list away: the first ones, and the open one if it is past them. */
const PAGES_IN_LIST = 6;
const inList = (app: ProtoApp, open?: string) => {
  const first = app.pages.slice(0, PAGES_IN_LIST);
  const now = app.pages.find((pg) => pg.id === open);
  return now && !first.includes(now) ? [...first.slice(0, -1), now] : first;
};

/** One app as a row of the list. */
function AppRow({ app, children }: { app: ProtoApp; children?: ReactNode }) {
  const p = useProto();
  const active = p.app?.id === app.id;
  return (
    <>
      <div className="sidebar__row" data-acts={1} data-unread={app.mine + app.unread > 0}>
        <button
          type="button"
          className="sidebar__item proto-row"
          data-proto-active={active || undefined}
          data-state={app.state}
          title={app.state === "paused" ? `${app.name} · Paused: ${app.why}` : app.name}
          onClick={() => proto.open(app.id)}
        >
          <AppMark color={app.color} name={app.name} size={20} />
          <span className="sidebar__item-label">{app.name}</span>
          {app.state === "draft" && <span className="proto-draft">Draft</span>}
          {app.state === "paused" && <Icon name="pause" />}
          <Count app={app} />
        </button>
        <span className="sidebar__row-acts">
          <MoreMenu label={`Actions for ${app.name}`} className="sidebar__row-menu">
            <AppMenuItems app={app} />
          </MoreMenu>
        </span>
      </div>
      {children}
    </>
  );
}

/** The apps one click away, and the way to all of them. */
function MoreApps({ trigger, side = "right" }: { trigger: ReactNode; side?: "right" | "bottom" }) {
  const p = useProto();
  return (
    <Menu label="More apps" side={side} trigger={trigger}>
      {p.inMore.length > 0 && <MenuHeading>More apps</MenuHeading>}
      {p.inMore.map((a) => (
        <MenuItem
          key={a.id}
          leading={<AppMark color={a.color} name={a.name} size={20} />}
          hint={a.mine + a.unread > 0 ? badge(a.mine + a.unread) : a.state === "draft" ? "Draft" : undefined}
          onSelect={() => proto.open(a.id)}
        >
          {a.name}
        </MenuItem>
      ))}
      {p.inMore.length > 0 && <MenuSeparator />}
      <MenuItem icon="grid" onSelect={proto.launcher}>
        All apps
      </MenuItem>
      <MenuItem icon="plus">Ask an agent to build one</MenuItem>
      <MenuItem icon="preference" onSelect={() => proto.customize(true)}>
        Customize
      </MenuItem>
    </Menu>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Variant A: a section in the list
// ---------------------------------------------------------------------------------------------------------------

type SectionProps = {
  id: never;
  label: string;
  sections: unknown;
  className?: string;
  summary?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
};

/** In the list, after the inbox: the sidebar passes its own section so the heading folds like Channels does. */
export function ProtoListSection({ Section, sections }: { Section: ComponentType<never>; sections: unknown }) {
  const p = useProto();
  if (!p.on || p.variant !== "A") return null;
  const S = Section as unknown as ComponentType<SectionProps>;
  const waiting = p.apps.reduce((n, a) => n + a.mine, 0);
  return (
    <div className="sidebar__block" data-section="apps">
      <S
        id={"apps" as never}
        label="Apps"
        sections={sections}
        className="sidebar__section--part"
        summary={waiting > 0 && <CountBadge>{badge(waiting)}</CountBadge>}
        action={
          <MoreMenu label="Apps" className="sidebar__section-add">
            <MenuItem icon="plus">Ask an agent to build one</MenuItem>
            <MenuItem icon="grid" onSelect={proto.launcher}>
              All apps
            </MenuItem>
            <MenuItem icon="preference" onSelect={() => proto.customize(true)}>
              Customize
            </MenuItem>
          </MoreMenu>
        }
      >
        {p.inSight.map((a) => (
          <AppRow key={a.id} app={a}>
            {/* The open app's pages hang under it; one page needs no list. */}
            {p.app?.id === a.id &&
              a.pages.length > 1 &&
              inList(a, p.page?.id).map((pg) => (
                <button
                  key={pg.id}
                  type="button"
                  className="sidebar__item proto-row proto-sub"
                  data-proto-active={p.page?.id === pg.id || undefined}
                  onClick={() => proto.open(a.id, pg.id)}
                >
                  <span className="sidebar__item-label">{pg.name}</span>
                  {pg.count ? <CountChip className="sidebar__count">{badge(pg.count)}</CountChip> : null}
                </button>
              ))}
            {p.app?.id === a.id && a.pages.length > PAGES_IN_LIST && (
              <Menu
                label="More pages"
                side="right"
                trigger={
                  <button type="button" className="sidebar__item proto-row proto-sub">
                    <span className="sidebar__item-label">More pages</span>
                    <CountChip className="sidebar__count">{a.pages.length - PAGES_IN_LIST}</CountChip>
                  </button>
                }
              >
                {a.pages.map((pg) => (
                  <MenuItem key={pg.id} onSelect={() => proto.open(a.id, pg.id)}>
                    {pg.name}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </AppRow>
        ))}
        {p.inMore.length > 0 && (
          <MoreApps
            trigger={
              <button type="button" className="sidebar__item proto-row">
                <Icon name="grid" />
                <span className="sidebar__item-label">More apps</span>
                <CountChip className="sidebar__count">{p.inMore.length}</CountChip>
              </button>
            }
          />
        )}
        {p.apps.length === 0 && (
          <button type="button" className="sidebar__item proto-row">
            <Icon name="plus" />
            <span className="sidebar__item-label">Ask an agent to build an app</span>
          </button>
        )}
      </S>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Variants B and C: the column
// ---------------------------------------------------------------------------------------------------------------

function AppTile({ app }: { app: ProtoApp }) {
  const p = useProto();
  return (
    <button
      type="button"
      className="sidebar__tile"
      data-proto-active={p.app?.id === app.id || undefined}
      data-state={app.state}
      data-mark={app.mine ? "you" : app.unread ? "unread" : undefined}
      aria-label={app.name}
      title={app.state === "draft" ? `${app.name} · Draft` : app.state === "paused" ? `${app.name} · Paused` : app.name}
      onClick={() => proto.open(app.id)}
    >
      <AppMark color={app.color} name={app.name} size={24} />
      {app.state === "paused" && <Icon name="pause" className="proto-paused" />}
      {app.mine > 0 ? (
        <CountBadge className="sidebar__tile-count" aria-hidden="true">
          {badge(app.mine)}
        </CountBadge>
      ) : app.unread > 0 ? (
        <CountChip className="sidebar__tile-count sidebar__tile-count--quiet" aria-hidden="true">
          {badge(app.unread)}
        </CountChip>
      ) : null}
    </button>
  );
}

/** In the tool column, after More. */
export function ProtoColumn() {
  const p = useProto();
  if (!p.on || p.variant === "A") return null;
  const waiting = p.apps.reduce((n, a) => n + a.mine, 0);
  if (p.variant === "C")
    return (
      <button
        type="button"
        className="sidebar__tile"
        data-proto-active={p.launcher || !!p.app || undefined}
        data-mark={waiting ? "you" : undefined}
        aria-label="Apps"
        title="Apps"
        onClick={proto.launcher}
      >
        <Icon name="grid" />
        {waiting > 0 && (
          <CountBadge className="sidebar__tile-count" aria-hidden="true">
            {badge(waiting)}
          </CountBadge>
        )}
      </button>
    );
  return (
    <>
      <hr className="sidebar__col-line" />
      {p.inSight.map((a) => (
        <AppTile key={a.id} app={a} />
      ))}
      <MoreApps
        trigger={
          <button type="button" className="sidebar__tile" aria-label="More apps" title="More apps">
            <Icon name={p.apps.length === 0 ? "plus" : "grid"} />
          </button>
        }
      />
    </>
  );
}

/** Variant C, inside an app: what the list becomes. Null anywhere else, and the sidebar draws its own list. */
export function useProtoListTakeover(): ReactNode {
  const p = useProto();
  if (!p.on || p.variant !== "C" || !p.app) return null;
  const app = p.app;
  return (
    <div className="proto-nav">
      <button type="button" className="sidebar__item proto-row" onClick={proto.launcher}>
        <Icon name="chevronLeft" />
        <span className="sidebar__item-label">Apps</span>
      </button>
      <div className="proto-nav__head">
        <AppMark color={app.color} name={app.name} size={28} />
        <span className="proto-nav__name">{app.name}</span>
        <MoreMenu label={`Actions for ${app.name}`}>
          <AppMenuItems app={app} />
        </MoreMenu>
      </div>
      {app.pages.map((pg) => (
        <button
          key={pg.id}
          type="button"
          className="sidebar__item proto-row"
          data-proto-active={p.page?.id === pg.id || undefined}
          onClick={() => proto.open(app.id, pg.id)}
        >
          <span className="sidebar__item-label">{pg.name}</span>
          {pg.count ? <CountChip className="sidebar__count">{badge(pg.count)}</CountChip> : null}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The app's page, the launcher, the customize dialog, the phone, the switcher
// ---------------------------------------------------------------------------------------------------------------

/** The product draws everything above the frame; the app draws only what is inside it. */
function AppPage() {
  const p = useProto();
  const app = p.app;
  const page = p.page;
  const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const doc = useMemo(
    () =>
      app && page
        ? `${isolatedPage("")}<style>${BLOCK_KIT_CSS}</style><script>document.documentElement.dataset.theme=${JSON.stringify(theme)}</script>${pageBody(app, page)}`
        : "",
    [app, page, theme],
  );
  if (!app || !page) return null;
  const tabs = p.variant === "B" && app.pages.length > 1;
  return (
    <section className="proto-page" aria-label={app.name}>
      <header className="proto-page__head">
        <AppMark color={app.color} name={app.name} size={28} />
        <div className="proto-page__title">
          <b>{app.name}</b>
          {!tabs && app.pages.length > 1 && <span>{page.name}</span>}
        </div>
        {tabs ? (
          <div className="proto-page__tabs">
            <Tabs
              label={`${app.name}'s pages`}
              value={page.id}
              onValueChange={(v) => proto.open(app.id, v)}
              items={app.pages.map((pg) => ({ value: pg.id, label: pg.name, count: pg.count }))}
              more={{ label: "More pages", items: [] }}
            >
              {null}
            </Tabs>
          </div>
        ) : (
          <span className="proto-page__gap" />
        )}
        <MoreMenu label={`Actions for ${app.name}`}>
          <AppMenuItems app={app} />
        </MoreMenu>
      </header>
      {app.state === "draft" && (
        <div className="proto-page__note">
          <Icon name="eyeOff" />
          <span>A draft. Only you see it, and its agent can still change it.</span>
          <Button size="sm">Share with the team</Button>
        </div>
      )}
      {app.state === "paused" ? (
        <div className="proto-page__state">
          <b>{app.name} is paused</b>
          <span>{app.why}. Its page, its tools and its schedules are stopped until someone who manages apps turns it back on.</span>
          <Button size="sm" variant="ghost">
            Ask {app.owner}
          </Button>
        </div>
      ) : (
        <iframe className="proto-page__frame" title={`${app.name}: ${page.name}`} sandbox={PAGE_SANDBOX} srcDoc={doc} />
      )}
    </section>
  );
}

/** Every app the person can use: the launcher of variant C, and "All apps" in the others. */
function AllApps() {
  const p = useProto();
  const [q, setQ] = useState("");
  const shown = p.apps.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <section className="proto-page" aria-label="Apps">
      <div className="proto-all">
        <div className="proto-all__in">
          <div className="proto-all__top">
            <h1>Apps</h1>
            <Button size="sm" variant="ghost" icon="preference" onClick={() => proto.customize(true)}>
              Customize
            </Button>
            <Button size="sm" icon="plus">
              Ask an agent to build one
            </Button>
          </div>
          {p.apps.length > 6 && (
            <input className="ac-input" type="search" placeholder="Find an app" aria-label="Find an app" value={q} onChange={(e) => setQ(e.target.value)} />
          )}
          {p.apps.length === 0 ? (
            <div className="proto-page__state">
              <b>No apps yet</b>
              <span>An app is something an agent builds for this workspace: a page of its own here, and tools the agents can use.</span>
            </div>
          ) : (
            <div className="proto-all__list">
              {shown.map((a) => (
                <button key={a.id} type="button" className="proto-all__row" onClick={() => proto.open(a.id)}>
                  <AppMark color={a.color} name={a.name} size={36} />
                  <span className="proto-all__text">
                    <b>{a.name}</b>
                    <span>{a.state === "paused" ? `Paused: ${a.why}` : a.line}</span>
                  </span>
                  {a.state === "draft" && <span className="proto-draft">Draft</span>}
                  {p.placeOf(a) === "hidden" && <Icon name="eyeOff" />}
                  <Count app={a} />
                </button>
              ))}
              {shown.length === 0 && (
                <div className="proto-page__state">
                  <b>No app with that name</b>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const PLACE_WORDS: Record<"A" | "B" | "C", { value: Place; label: string }[]> = {
  A: [
    { value: "always", label: "In the list" },
    { value: "more", label: "In More apps" },
    { value: "hidden", label: "Hidden" },
  ],
  B: [
    { value: "always", label: "In the column" },
    { value: "more", label: "In More apps" },
    { value: "hidden", label: "Hidden" },
  ],
  C: [
    { value: "always", label: "Shown" },
    { value: "hidden", label: "Hidden" },
  ],
};

/** Each person's own: where each app goes and in what order, as the sidebar's tools already are. */
function Customize() {
  const p = useProto();
  return (
    <Dialog open={p.customizing} onOpenChange={proto.customize} title="Apps in your sidebar" size="md">
      <ul className="proto-setup">
        {p.apps.map((a, i) => (
          <li key={a.id}>
            <AppMark color={a.color} name={a.name} size={24} />
            <span className="proto-setup__name">{a.name}</span>
            <Segmented
              size="sm"
              label={a.name}
              value={p.variant === "C" && p.placeOf(a) === "more" ? "always" : p.placeOf(a)}
              onValueChange={(v) => proto.place(a.id, v as Place)}
              options={PLACE_WORDS[p.variant]}
            />
            <Button size="sm" variant="ghost" iconOnly icon="chevronUp" aria-label={`Move up: ${a.name}`} disabled={i === 0} onClick={() => proto.move(a.id, -1)} />
            <Button
              size="sm"
              variant="ghost"
              iconOnly
              icon="chevronDown"
              aria-label={`Move down: ${a.name}`}
              disabled={i === p.apps.length - 1}
              onClick={() => proto.move(a.id, 1)}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function PhoneItem({ app }: { app: ProtoApp }) {
  return (
    <div className="proto-phone__item">
      <AppMark color={app.color} name={app.name} size={28} />
      <span className="proto-phone__name">{app.name}</span>
      {app.state === "draft" && <small>Draft</small>}
      {app.mine > 0 && <CountBadge>{badge(app.mine)}</CountBadge>}
    </div>
  );
}

function Phone({ title, note, bar, small, children }: { title: string; note: string; bar: string; small?: boolean; children: ReactNode }) {
  return (
    <div className="proto-phone">
      <b>{title}</b>
      <small>{note}</small>
      <div className="proto-phone__screen">
        <div className="proto-phone__bar" data-small={small || undefined}>
          {small && <Icon name="chevronLeft" />}
          <b>{bar}</b>
          <Icon name={small ? "more" : "plus"} />
        </div>
        <div className="proto-phone__body">{children}</div>
        {!small && (
          <div className="proto-phone__tabs">
            <span data-on="">Chats</span>
            <span>Activity</span>
            <span>Agents</span>
            <span>Drive</span>
            <span>Search</span>
          </div>
        )}
      </div>
    </div>
  );
}

const chats = ["Ada", "eng", "Atlas", "general", "João"].map((n) => (
  <div key={n} className="proto-phone__item">
    <span className="proto-phone__face" style={{ width: 28, height: 28 }} />
    <span className="proto-phone__name">{n}</span>
    <small>now</small>
  </div>
));

/** Where apps would sit on the phone. Drawn by hand over the home's parts: not the phone's kit. */
function Phones() {
  const p = useProto();
  const apps = p.apps.filter((a) => p.placeOf(a) !== "hidden");
  const first = apps[0];
  return (
    <div className="proto-phones">
      <p>
        The phone, drawn by hand: these are not the phone app's own parts, only where apps would sit on its home (Chats).
        The data follows the switcher below.
      </p>
      <div className="proto-phones__row">
        <Phone title="1. A part of the home" note="Apps are a part of Chats like Pinned and Recent: it folds, hides and reorders with them. Past five, a See all row." bar="Chats">
          <div className="proto-phone__field">Ask Ada something</div>
          <div className="proto-phone__label">Apps</div>
          {apps.slice(0, 5).map((a) => (
            <PhoneItem key={a.id} app={a} />
          ))}
          {apps.length > 5 && (
            <div className="proto-phone__item">
              <span className="proto-phone__name">See all</span>
              <small>{apps.length}</small>
            </div>
          )}
          {apps.length === 0 && <div className="proto-phone__item"><span className="proto-phone__name">No part at all until there is an app</span></div>}
          <div className="proto-phone__label">Recent</div>
          {chats}
        </Phone>
        <Phone title="2. In the pinned strip" note="An app is pinned like a conversation: its mark beside the faces. Unpinned apps are reached from the row at the strip's end." bar="Chats">
          <div className="proto-phone__field">Ask Ada something</div>
          <div className="proto-phone__label">Pinned</div>
          <div className="proto-phone__strip">
            <div className="proto-phone__pin">
              <span className="proto-phone__face" />
              <span className="proto-phone__name">Ada</span>
            </div>
            {apps.slice(0, 3).map((a) => (
              <div key={a.id} className="proto-phone__pin">
                <AppMark color={a.color} name={a.name} size={44} />
                <span className="proto-phone__name">{a.name}</span>
              </div>
            ))}
            <div className="proto-phone__pin">
              <span className="proto-phone__face" style={{ display: "grid", placeItems: "center" }}>
                <Icon name="grid" />
              </span>
              <span className="proto-phone__name">Apps</span>
            </div>
          </div>
          <div className="proto-phone__label">Recent</div>
          {chats}
        </Phone>
        <Phone title="3. One row to a screen" note="The home gets one row, as it has for Dashboards. It pushes a screen that lists every app." bar="Chats">
          <div className="proto-phone__field">Ask Ada something</div>
          <div className="proto-phone__item">
            <Icon name="grid" />
            <span className="proto-phone__name">Apps</span>
            {apps.reduce((n, a) => n + a.mine, 0) > 0 && <CountBadge>{badge(apps.reduce((n, a) => n + a.mine, 0))}</CountBadge>}
            <small>{apps.length}</small>
          </div>
          <div className="proto-phone__label">Recent</div>
          {chats}
        </Phone>
        <Phone title="An app, opened" note="A pushed screen in every option: the app's name in the bar, its pages under it, and the app's own page in a WebView below." bar={first?.name ?? "No app"} small>
          {first && first.pages.length > 1 && (
            <div className="proto-phone__seg">
              {first.pages.slice(0, 4).map((pg, i) => (
                <span key={pg.id} data-on={i === 0 ? "" : undefined}>
                  {pg.name}
                </span>
              ))}
            </div>
          )}
          <div className="proto-phone__web">The app's page, in the sealed frame. A swipe from the edge goes back a page inside the app first, then to the home.</div>
        </Phone>
      </div>
    </div>
  );
}

/** The bar that flips between the variants. Fixed at the bottom, plainly not part of what is being judged. */
function Switcher() {
  const p = useProto();
  const v = VARIANTS.find((x) => x.key === p.variant) ?? VARIANTS[0];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], [role=tablist], [role=menu], [role=toolbar]")) return;
      if (e.key === "ArrowLeft") proto.step(-1);
      if (e.key === "ArrowRight") proto.step(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <div className="proto-gist">{v?.gist}</div>
      <div className="proto-switch">
        <span className="proto-switch__tag">PROTOTYPE</span>
        <button type="button" aria-label="Previous variant" onClick={() => proto.step(-1)}>
          ←
        </button>
        <span className="proto-switch__label">
          {v?.key} ({v?.name})
        </span>
        <button type="button" aria-label="Next variant" onClick={() => proto.step(1)}>
          →
        </button>
        <select aria-label="Data" value={p.set} onChange={(e) => proto.data(e.target.value as DataSet)}>
          {DATA_SETS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
        <button type="button" aria-pressed={p.phone} onClick={() => proto.phone(!p.phone)}>
          Phone
        </button>
      </div>
    </>
  );
}

/** Mounted once by the sidebar: what the prototype draws outside it. */
export function ProtoRoot() {
  const p = useProto();
  const [pages, setPages] = useState<Element | null>(null);
  useEffect(() => {
    if (p.on) setPages(document.querySelector(".shell__pages"));
  }, [p.on]);
  // Going anywhere of the product's own leaves the app.
  useEffect(() => {
    if (!p.on) return;
    const left = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.(".sidebar a[href]")) proto.close();
    };
    document.addEventListener("click", left, true);
    return () => document.removeEventListener("click", left, true);
  }, [p.on]);
  if (!p.on || import.meta.env.PROD) return null;
  return (
    <>
      {pages && createPortal(p.launcher ? <AllApps /> : <AppPage />, pages)}
      <Customize />
      {createPortal(
        <>
          {p.phone && <Phones />}
          <Switcher />
        </>,
        document.body,
      )}
    </>
  );
}
