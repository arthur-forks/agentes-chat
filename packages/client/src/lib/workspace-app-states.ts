/**
 * Whether a Workspace app acts and why not, in the product's words, and what a person who looks after it may do (ADR
 * 0401 §7, ADR 0416 §9): one for the web and the phone.
 */
import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import type {
  MadeWorkspaceApp,
  ManagedWorkspaceApp,
  WorkspaceAppConnector,
  WorkspaceAppStanding,
  WorkspaceAppStateAct,
} from "../api/types";
import { errorText } from "./errors";
import { formatShortDate, NAMES_SHOWN, namesText } from "./format";
import { appsNamed } from "./workspace-apps";

/** Why it is Paused, or that it is Archived. Null while it acts, and where the workspace's own line says it. */
export function appStandingLine(
  t: TFunction,
  { standing: { state, reason, by, ownerTold }, owner }: Pick<ManagedWorkspaceApp, "standing" | "owner">,
  { workspace, locale }: { workspace: string; locale: string },
): string | null {
  const name = by?.name;
  // An App hold outlasts an archive, and is what closes it.
  if (state === "archived" && reason !== "app_hold") {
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
    case "app_hold":
      return ownerTold && owner?.name
        ? t("workspaceApps.standing.heldTold", { name: owner.name })
        : t("workspaceApps.standing.held");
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

/** Whether nobody may add to the app: agentes.chat holds it, or the whole workspace waits, on hold or being deleted. */
const waits = ({ reasons }: WorkspaceAppStanding) =>
  reasons.some((reason) => reason === "app_hold" || reason === "workspace_hold" || reason === "deleting");

/** Whether a page of it that is open goes away: nobody sees one of an Archived app, nor of one agentes.chat holds. */
export const closesPage = ({ state, reason }: WorkspaceAppStanding) => state === "archived" || reason === "app_hold";

/** Whether a Version may go live on it: an app Paused by itself takes one, which is what ends some of its pauses. */
export const takesVersions = (standing: WorkspaceAppStanding) => standing.state !== "archived" && !waits(standing);

/**
 * What whoever looks after the app may do to it now, the first the one its page offers. A pause of their own can stand
 * beside one of agentes.chat's, and nothing resumes or is restored while it or the whole workspace is held. None while it
 * is being deleted: it takes no change then.
 */
export function appActs(standing: WorkspaceAppStanding): WorkspaceAppStateAct[] {
  const { state, reasons, resumable } = standing;
  if (reasons.includes("deleting")) return [];
  if (state === "archived") return waits(standing) ? [] : ["restore"];
  if (!resumable) return ["pause", "archive"];
  return waits(standing) ? ["archive"] : ["resume", "archive"];
}

/** Whether whoever looks after it may delete it: under a hold too, but not once its workspace goes with all of its apps. */
export const canDeleteApp = ({ reasons }: WorkspaceAppStanding) => !reasons.includes("deleting");

/** What a person reads before they delete an app, a line for each: what goes and stays, and where a sign-in may stay. */
export const deletingLines = (t: TFunction, { signIns }: Pick<ManagedWorkspaceApp, "signIns">): string[] => [
  t("workspaceApps.deleting.goes"),
  ...(signIns.length > 0
    ? [t("workspaceApps.deleting.signIns", { services: namesText(t, signIns, NAMES_SHOWN) })]
    : []),
  t("workspaceApps.deleting.backups"),
];

/** What is said once it is deleted. `all`: nothing is left to do about it, for it logged out wherever it should. */
export const deletedLine = (t: TFunction, { name }: { name: string }, notLoggedOut: string[]) =>
  notLoggedOut.length > 0
    ? {
        text: t("workspaceApps.deleting.notLoggedOut", { services: namesText(t, notLoggedOut, NAMES_SHOWN) }),
        all: false,
      }
    : { text: t("workspaceApps.deleting.done", { name }), all: true };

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

/** An app of the list "Made in this workspace": one I look after, or a Connector somebody else does. */
export type MadeHere = ManagedWorkspaceApp | WorkspaceAppConnector;
export const isManaged = (app: MadeHere): app is ManagedWorkspaceApp => "standing" in app;
export const isPausedHere = (app: MadeHere) => (isManaged(app) ? app.standing.state === "paused" : app.paused);

/**
 * What the list of the apps made here shows for `query`, or for a press on "See all" (`all`): by name, the Archived ones
 * apart.
 */
export function madeHereList(apps: readonly MadeHere[], { query, all }: { query: string; all: boolean }) {
  const long = apps.length > INLINE;
  const asked = long ? query.trim() : "";
  const isArchived = (app: MadeHere) => isManaged(app) && app.standing.state === "archived";
  const sorted = [...apps].sort(
    (a, b) => Number(isArchived(a)) - Number(isArchived(b)) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1),
  );
  const found = asked ? appsNamed(sorted, asked) : sorted;
  const shown = long && !asked && !all ? found.slice(0, INLINE) : found;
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

/** The app in that list, under what it is for: whose it is, what of it agents may be given and how many have some. */
export function madeHereLine(t: TFunction, app: MadeHere): string {
  if (isManaged(app)) return managedAppLine(t, app);
  return [app.owner?.name || t("workspaceApps.noOwner"), ...forAgents(t, app)].join(" · ");
}
const forAgents = (t: TFunction, { tools, offered, agents }: MadeWorkspaceApp) => [
  ...(tools > 0 ? [t("workspaceApps.tools.offeredOf", { offered, total: tools })] : []),
  ...(agents > 0 ? [t("connectors.store.agents", { count: agents })] : []),
];

/** One I look after, also on its own page: what is live and who can use it too. */
export function managedAppLine(t: TFunction, app: ManagedWorkspaceApp): string {
  const { owner, audience, version } = app;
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
    ...forAgents(t, app),
  ]
    .filter(Boolean)
    .join(" · ");
}
