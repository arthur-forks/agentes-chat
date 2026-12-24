import type { Agent, WorkspaceAppEntry, WorkspaceAppPlace } from "@agenteschat/client";
import { useArrangeWorkspaceApps, useMuteApp, useWorkspaceApps } from "@agenteschat/client";
import { setDraftFor } from "@agenteschat/client/lib/drafts";
import { errorText } from "@agenteschat/client/lib/errors";
import { badgeCount } from "@agenteschat/client/lib/unread";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  APP_PLACES,
  appBeside,
  appsAt,
  appsWaiting,
  moveApp,
  placeApp,
  putApp,
} from "@agenteschat/client/lib/workspace-apps";
import {
  AppMark,
  CountBadge,
  CountChip,
  cx,
  Icon,
  type IconName,
  Menu,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MoreMenu,
  Popover,
} from "@agenteschat/ui";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { type HTMLAttributes, type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { CreateRow, MoreRow, RowLabel } from "@/components/SidebarLines";
import { useDirectory } from "@/hooks/useDirectory";
import type { MenuEntry } from "@/lib/context-menu";
import { entityMenu } from "@/lib/entity-menu";
import { keysInTurn } from "@/lib/keys";
import { useToast } from "@/lib/toast";

export type MyApps = ReturnType<typeof useMyApps>;

/**
 * My Workspace apps (ADR 0260, addendum of 2026-12-21): where each one shows, what changes that, and whom I may ask for
 * one. For the sidebar's section and the page that lists them all.
 */
export function useMyApps(orgId: string) {
  const { t } = useTranslation();
  const { data, isLoading, error, refetch } = useWorkspaceApps(orgId);
  const change = useArrangeWorkspaceApps(orgId);
  const { mutate: mute } = useMuteApp(orgId);
  const toast = useToast();
  const dir = useDirectory(orgId);
  const navigate = useNavigate();
  const apps = data?.apps ?? [];
  const shown = appsAt(apps, "shown");

  const item = (id: string, label: string, icon: IconName, run: () => void, disabled = false): MenuEntry => ({
    kind: "item",
    id,
    label,
    icon,
    disabled,
    run,
  });
  /** An app's menu, the same on its row in the sidebar and on the page. `done` runs after a change. */
  const entries = (app: WorkspaceAppEntry, done: () => void = () => {}): MenuEntry[] => {
    const to = (place: WorkspaceAppPlace) => () => {
      change((now) => placeApp(now, app.id, place));
      done();
    };
    const move = (by: -1 | 1) => () => {
      change((now) => moveApp(now, app.id, by));
      done();
    };
    const placed: Record<WorkspaceAppPlace, MenuEntry> = {
      shown: item("show", t("workspaceApps.places.show"), "eye", to("shown")),
      more: item("to-more", t("workspaceApps.places.toMore"), "more", to("more")),
      hidden: item("hide", t("workspaceApps.places.hide"), "eyeOff", to("hidden")),
    };
    const muted = app.muted ?? false;
    const setMuted = () => {
      mute(
        { id: app.id, muted: !muted },
        {
          onSuccess: () => !muted && toast.show(t("workspaceApps.notices.mutedLine", { app: app.name })),
          onError: (error) => toast.show(errorText(t, error), "error"),
        },
      );
      done();
    };
    return [
      { kind: "header", label: app.name },
      item(
        "mute",
        t(muted ? "workspaceApps.notices.unmute" : "workspaceApps.notices.mute"),
        muted ? "sound" : "mute",
        setMuted,
      ),
      item("holds", t("workspaceApps.lending.open"), "key", () => {
        void navigate({ to: "/org/$orgId/settings/lent/$app", params: { orgId, app: app.handle } });
      }),
      { kind: "separator" },
      ...APP_PLACES.filter((place) => place !== app.place).map((place) => placed[place]),
      { kind: "separator" },
      item("move-up", t("contextMenu.moveUp"), "chevronUp", move(-1), !appBeside(apps, app.id, -1)),
      item("move-down", t("contextMenu.moveDown"), "chevronDown", move(1), !appBeside(apps, app.id, 1)),
    ];
  };

  const agents = (data?.ask?.agentIds ?? []).flatMap((id) => dir.agentById.get(id) ?? []);
  const ask = data?.ask && {
    agents,
    /** To the agent's conversation, the request begun in its box. */
    askAgent: (agent: Agent) => {
      setDraftFor(`agent:${agent.id}`, `${t("workspaceApps.askDraft")} `);
      void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId, agentId: agent.id } });
    },
    /** With no agent that builds apps, the page says what is missing. */
    openPage: () => void navigate({ to: "/org/$orgId/apps", params: { orgId } }),
  };

  return {
    on: data?.on ?? false,
    apps,
    shown,
    more: appsAt(apps, "more"),
    ask: ask || null,
    /** With no app, the section is only for who may ask for one. */
    section: apps.length > 0 || Boolean(ask),
    isLoading,
    error,
    refetch,
    entries,
    /** Dragged before another one in sight, or to the end. */
    put: (id: string, before: string | null) =>
      change((now) => {
        const last = appsAt(now, "shown").at(-1);
        return before ? putApp(now, id, before, "before") : last ? putApp(now, id, last.id, "after") : now;
      }),
    move: (id: string, by: -1 | 1) => change((now) => moveApp(now, id, by)),
  };
}

const agentItems = ({ agents, askAgent }: NonNullable<MyApps["ask"]>) =>
  agents.map((agent) => (
    <MenuItem
      key={agent.id}
      leading={<AgentAvatar agentId={agent.id} name={agent.name} size="sm" />}
      onSelect={() => askAgent(agent)}
    >
      {agent.name}
    </MenuItem>
  ));

/** What asks an agent for an app: at once where one agent builds them, else a menu of the ones that do. */
export function AskForApp({
  ask,
  as,
}: {
  ask: NonNullable<MyApps["ask"]>;
  /** The button, given what it does; as a menu's trigger, nothing. */
  as: (button: { onClick?: () => void }) => ReactElement;
}) {
  const { t } = useTranslation();
  const [first, ...others] = ask.agents;
  if (others.length === 0) return as({ onClick: () => (first ? ask.askAgent(first) : ask.openPage()) });
  return (
    <Menu label={t("workspaceApps.ask")} trigger={as({})}>
      {agentItems(ask)}
    </Menu>
  );
}

/** The heading's menu: the page with every app, and a new one asked for. */
export function AppsSectionMenu({ apps: { ask } }: { apps: MyApps }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const [only, ...others] = ask?.agents ?? [];
  return (
    <MoreMenu
      label={t("agentGroups.options", { name: t("settings.workspaceApps.title") })}
      className="sidebar__section-add"
    >
      <MenuItem icon="grid" onSelect={() => void navigate({ to: "/org/$orgId/apps", params: { orgId: org.id } })}>
        {t("workspaceApps.all")}
      </MenuItem>
      {ask && only && (
        <>
          <MenuSeparator />
          {others.length > 0 ? (
            <MenuSub label={t("workspaceApps.ask")} icon="message">
              {agentItems(ask)}
            </MenuSub>
          ) : (
            <MenuItem icon="message" onSelect={() => ask.askAgent(only)}>
              {t("workspaceApps.ask")}
            </MenuItem>
          )}
        </>
      )}
    </MoreMenu>
  );
}

/**
 * The section's rows: the apps in sight, "More apps" and, under it, the open app when it isn't in sight.
 * With no app at all, the one row that asks for the first. `rail`: the shrunk sidebar has the marks alone.
 */
export function SidebarApps({
  apps,
  rail,
  drag,
}: {
  apps: MyApps;
  rail: boolean;
  drag: (id: string) => HTMLAttributes<HTMLAnchorElement>;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [first] = apps.apps;
  const away = apps.apps.filter(({ place }) => place !== "shown");
  return (
    <>
      {apps.shown.map((app) => (
        <AppRow key={app.id} app={app} rail={rail} entries={() => apps.entries(app)} rowProps={drag(app.id)} />
      ))}
      {!rail && apps.more.length > 0 && <MoreApps apps={apps.more} />}
      {/* Every one hidden: the section still leads to them. */}
      {!rail && first && apps.shown.length + apps.more.length === 0 && (
        <Link to="/org/$orgId/apps" params={{ orgId: org.id }} className="sidebar__item sidebar__see-all">
          <Icon name="grid" />
          <RowLabel>{t("workspaceApps.all")}</RowLabel>
        </Link>
      )}
      <OpenApp apps={away} rail={rail} entries={apps.entries} />
      {!rail && !first && apps.ask && (
        <AskForApp ask={apps.ask} as={(button) => <CreateRow label={t("workspaceApps.ask")} {...button} />} />
      )}
    </>
  );
}

/**
 * An app in the sidebar (ADR 0401 §8): its mark, its name, "Draft", a mark when it is Paused, and one count: in red what
 * waits on me, else what is only unread.
 */
function AppRow({
  app,
  rail,
  entries,
  rowProps,
}: {
  app: WorkspaceAppEntry;
  rail: boolean;
  entries: () => MenuEntry[];
  /** Dragging it, and Alt+Shift+↑/↓. */
  rowProps?: HTMLAttributes<HTMLAnchorElement>;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const menu = entityMenu(entries);
  const paused = app.state === "paused";
  return (
    <Link
      to="/org/$orgId/apps/$app/$"
      params={{ orgId: org.id, app: app.handle, _splat: "" }}
      className="sidebar__item sidebar__app"
      data-paused={paused || undefined}
      data-unread={Boolean(app.waiting || app.unread) || undefined}
      onContextMenu={menu.onContextMenu}
      {...rowProps}
      onKeyDown={keysInTurn(rowProps?.onKeyDown, menu.onKeyDown)}
    >
      <AppMark color={workspaceAppColor(app.id)} name={app.name} size={rail ? 28 : 20} className="sidebar__app-mark" />
      <RowLabel whole={[app.name, ...appTags(app).map((tag) => t(tag))].join(" · ")}>{app.name}</RowLabel>
      {app.draft && <span className="sidebar__kind ac-tag">{t("workspaceApps.draft")}</span>}
      {paused && (
        <span className="sidebar__kind sidebar__app-paused" role="img" aria-label={t("workspaceApps.paused")}>
          <Icon name="pause" size={16} />
        </span>
      )}
      <AppCount app={app} />
    </Link>
  );
}

/** What an app counts for me: in red what waits on me, else what is only unread. */
function AppCount({ app: { waiting = 0, unread = 0 } }: { app: Pick<WorkspaceAppEntry, "waiting" | "unread"> }) {
  const { t } = useTranslation();
  if (waiting > 0)
    return (
      <CountBadge
        className="sidebar__unread"
        role="img"
        aria-label={t("notifications.summaryWaiting", { count: waiting })}
      >
        {badgeCount(waiting)}
      </CountBadge>
    );
  if (unread > 0)
    return (
      <CountChip
        className="sidebar__unread sidebar__unread--quiet"
        role="img"
        aria-label={t("shell.unread", { count: unread })}
      >
        {badgeCount(unread)}
      </CountChip>
    );
  return null;
}

/** On the closed section's heading: what waits on me in its apps, all of them but the hidden ones. */
export function AppsWaiting({ apps }: { apps: MyApps }) {
  return <AppCount app={{ waiting: appsWaiting([...apps.shown, ...apps.more]) }} />;
}

/** What an app is beside its name, in words. */
export const appTags = ({ draft, state }: WorkspaceAppEntry) => [
  ...(draft ? (["workspaceApps.draft"] as const) : []),
  ...(state === "paused" ? (["workspaceApps.paused"] as const) : []),
];

/** "More apps": the ones out of sight, in a panel beside the sidebar. */
function MoreApps({ apps }: { apps: WorkspaceAppEntry[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [open, setOpen] = useState(false);
  const label = t("workspaceApps.more");
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={label}
      side="right"
      className="sidebar__more-menu"
      trigger={<MoreRow label={label} />}
    >
      {apps.map((app) => (
        <Link
          key={app.id}
          to="/org/$orgId/apps/$app/$"
          params={{ orgId: org.id, app: app.handle, _splat: "" }}
          className="ac-menu__item sidebar__more-item"
          onClick={() => setOpen(false)}
        >
          <span className={cx("ac-menu__mark", app.state === "paused" && "sidebar__app-faded")} aria-hidden="true">
            <AppMark color={workspaceAppColor(app.id)} name={app.name} size={20} />
          </span>
          <span className={cx("ac-menu__label sidebar__more-name", app.state === "paused" && "sidebar__app-faded")}>
            {app.name}
          </span>
          {appTags(app).map((tag) => (
            <span key={tag} className="ac-tag sidebar__more-tag">
              {t(tag)}
            </span>
          ))}
          <AppCount app={app} />
        </Link>
      ))}
      <div className="ac-menu__separator" aria-hidden="true" />
      <Link
        to="/org/$orgId/apps"
        params={{ orgId: org.id }}
        activeOptions={{ exact: true }}
        className="ac-menu__item sidebar__more-item"
        onClick={() => setOpen(false)}
      >
        <Icon name="grid" />
        <span className="ac-menu__label">{t("workspaceApps.all")}</span>
      </Link>
    </Popover>
  );
}

/** The open app, in sight while it is open wherever I put it. It alone reads the address, so the sidebar doesn't. */
function OpenApp({ apps, rail, entries }: { apps: WorkspaceAppEntry[]; rail: boolean; entries: MyApps["entries"] }) {
  const open = useRouterState({
    select: ({ location }) => /^\/org\/[^/]+\/apps\/([^/]+)/.exec(location.pathname)?.[1] ?? null,
  });
  const app = open && apps.find(({ id, handle }) => handle === open || id === open);
  return app ? <AppRow app={app} rail={rail} entries={() => entries(app)} /> : null;
}
