/**
 * Whether a Workspace app acts and why not, in the product's words, and what a person who looks after it may do (ADR
 * 0401 §7, ADR 0416 §9): one for the web and the phone.
 */
import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import type { ManagedWorkspaceApp, WorkspaceAppStanding, WorkspaceAppStateAct } from "../api/types";
import { errorText } from "./errors";
import { formatShortDate, namesText } from "./format";
import { appsNamed } from "./workspace-apps";

/** Its page among the workspace's apps, in Settings › Apps: `?service=app:<id>`. */
const OPENS = "app:";
export const appService = (id: string) => `${OPENS}${id}`;
export const appOfService = (service: string | undefined) =>
  service?.startsWith(OPENS) ? service.slice(OPENS.length) : null;

/** Why it is Paused, or that it is Archived. Null while it acts, and where the workspace's own line says it. */
export function appStandingLine(
  t: TFunction,
  { standing: { state, reason, by }, owner }: Pick<ManagedWorkspaceApp, "standing" | "owner">,
  { workspace, locale }: { workspace: string; locale: string },
): string | null {
  const name = by?.name;
  if (state === "archived") {
    const at = by?.at ?? new Date().toISOString();
    const date = formatShortDate(locale, at, new Date(at).getFullYear() !== new Date().getFullYear());
    return name
      ? t("workspaceApps.standing.archived", { name, date })
      : t("workspaceApps.standing.archivedGone", { date });
  }
  switch (reason) {
    case undefined:
    case "deleting":
      return null;
    case "workspace_hold":
      return t("workspaceApps.onHold", { workspace });
    case "person":
      return name ? t("workspaceApps.standing.person", { name }) : t("workspaceApps.standing.personGone");
    case "owner_left":
      return owner?.name
        ? t("workspaceApps.standing.ownerLeft", { name: owner.name })
        : t("workspaceApps.standing.ownerLeftNobody");
    case "owner_away":
      return t("workspaceApps.standing.ownerAway");
    default:
      return t(`workspaceApps.standing.${reason}`);
  }
}

/** Whether the whole workspace waits, on hold or being deleted. */
const workspaceWaits = ({ reasons }: WorkspaceAppStanding) =>
  reasons.some((reason) => reason === "workspace_hold" || reason === "deleting");

/** Whether a Version may go live on it: an app Paused by itself takes one, which is what ends some of its pauses. */
export const takesVersions = (standing: WorkspaceAppStanding) =>
  standing.state !== "archived" && !workspaceWaits(standing);

/**
 * What whoever looks after the app may do to it now, the first the one its page offers. A pause of their own can stand
 * beside one of agentes.chat's, and nothing resumes while the whole workspace waits.
 */
export function appActs(standing: WorkspaceAppStanding): WorkspaceAppStateAct[] {
  const { state, resumable } = standing;
  if (state === "archived") return ["restore"];
  if (!resumable) return ["pause", "archive"];
  return workspaceWaits(standing) ? ["archive"] : ["resume", "archive"];
}

/** Why an act was refused: the Drafts that leave no room for a restored one are its owner's, who may not be the reader. */
export function appActError(t: TFunction, error: unknown, { owner }: Pick<ManagedWorkspaceApp, "owner">, me?: string) {
  if (error instanceof ApiError && error.code === "workspace_app.drafts_limit" && owner && owner.id !== me)
    return t("chat.workspaceApp.draftsOf", { name: owner.name, max: Number(error.params?.max) });
  return errorText(t, error);
}

/** How it runs, on its page in Settings: `appStandingLine`, or the plain state where nothing more is said of it. */
export function appRunsLine(
  t: TFunction,
  app: Pick<ManagedWorkspaceApp, "standing" | "owner" | "version">,
  at: { workspace: string; locale: string },
): string {
  const { state } = app.standing;
  return appStandingLine(t, app, at) ?? t(PLAIN[state === "live" && app.version === null ? "none" : state]);
}
const PLAIN = {
  live: "workspaceApps.live",
  none: "workspaceApps.nothingLive",
  paused: "workspaceApps.paused",
  archived: "workspaceApps.archived",
} as const;

/** More than these are found by their name, or listed on a press. */
const INLINE = 10;

/** What the list of every app shows for `query`, or for a press on "See all" (`all`): the Archived ones apart. */
export function managedAppList(apps: readonly ManagedWorkspaceApp[], { query, all }: { query: string; all: boolean }) {
  const long = apps.length > INLINE;
  const asked = long ? query.trim() : "";
  const found = asked ? appsNamed(apps, asked) : [...apps];
  const shown = long && !asked && !all ? found.slice(0, INLINE) : found;
  const isArchived = ({ standing }: ManagedWorkspaceApp) => standing.state === "archived";
  return {
    asked,
    /** Whether the list has a search. */
    long,
    /** Whether it can be cut, and shown whole. */
    folds: long && !asked,
    acting: shown.filter((app) => !isArchived(app)),
    archived: shown.filter(isArchived),
  };
}

/** The app in the list of all of them: whose it is, what is live, who can use it, and what of it agents may be given. */
export function managedAppLine(t: TFunction, app: ManagedWorkspaceApp): string {
  const { owner, audience, version, tools, offered } = app;
  const { everyone, roles, people } = audience;
  const who = everyone
    ? t("vault.access.everyone")
    : roles + people === 0
      ? owner && t("workspaceApps.share.nobody")
      : namesText(t, [
          ...(roles > 0 ? [t("devices.who.roles", { count: roles })] : []),
          ...(people > 0 ? [t("devices.who.people", { count: people })] : []),
        ]);
  return [
    owner?.name || t("workspaceApps.noOwner"),
    version === null ? t("workspaceApps.nothingLive") : t("workspaceApps.reach.version", { version }),
    version !== null && who,
    tools > 0 && t("workspaceApps.tools.offeredOf", { offered, total: tools }),
  ]
    .filter(Boolean)
    .join(" · ");
}
