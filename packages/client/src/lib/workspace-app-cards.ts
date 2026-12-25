/**
 * The Workspace apps an agent worked on in a reply, as it carries them (`meta.workspaceApps`, ADR 0412): one card per
 * app, how its last try ended, and the words of the card, one for the web and the phone.
 */
import type { TFunction } from "i18next";
import { PROJECT_COLORS } from "./issue-projects";
import { limitRefusalText } from "./limits";
import { hashOf } from "./wiki-scene";

const STATES = ["live", "waiting", "ready", "held", "failed", "refused"] as const;

export interface WorkspaceAppCard {
  /** Null: none was made. */
  appId: string | null;
  name: string;
  /** The Version it is about; where a change failed, the live one it leaves as it was. */
  version?: number;
  state: (typeof STATES)[number];
  /** `failed`: the Version that was built all the same, and can be made live once what was in the way has passed. */
  kept?: number;
  /** Why, where the app's source is not at fault. */
  code?: string;
  /** The limit a build met, by its name in the build's answer. */
  limit?: string;
  /** The number `code` is about: how many Drafts one person may have, how many apps the workspace, or a storage limit's bytes. */
  max?: number;
  /** `refused` for the workspace's apps: how many it has of those. */
  count?: number;
  /** `live`: it has a page to open. */
  page?: boolean;
  /** Whom it was made or changed for: a Draft's owner, the only person who can use it. */
  forUserId: string;
  /** Whose app it is, where that isn't who it was for. Null: nobody's. */
  ownerUserId?: string | null;
  /** Others may use it: it is no Draft. */
  shared?: boolean;
  /** What it asks to reach, whose card stands under this one (`workspace-app-reach.ts`). */
  requestId?: string;
  /** The accounts of outside services it uses that nobody had connected by then, by their names in the app. */
  accounts?: string[];
}

/** The most a reply draws (the engine's `APP_CARDS_MAX`). */
const MAX = 4;

export function workspaceAppCardsOf(meta: Record<string, unknown> | null | undefined): WorkspaceAppCard[] {
  const list = Array.isArray(meta?.workspaceApps) ? (meta.workspaceApps as unknown[]) : [];
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const whole = (value: unknown) => (typeof value === "number" && Number.isInteger(value) ? value : undefined);
  return list
    .flatMap((given): WorkspaceAppCard[] => {
      const card = (given ?? {}) as Partial<Record<keyof WorkspaceAppCard, unknown>>;
      const state = STATES.find((one) => one === card.state);
      const [name, forUserId] = [text(card.name), text(card.forUserId)];
      if (!state || !name || !forUserId) return [];
      const requestId = text(card.requestId);
      const [version, code, limit, max] = [whole(card.version), text(card.code), text(card.limit), whole(card.max)];
      const [kept, count] = [whole(card.kept), whole(card.count)];
      const accounts = Array.isArray(card.accounts) ? card.accounts.flatMap((one) => text(one) ?? []) : [];
      return [
        {
          appId: text(card.appId) ?? null,
          name,
          state,
          forUserId,
          ...(card.ownerUserId === null || text(card.ownerUserId)
            ? { ownerUserId: text(card.ownerUserId) ?? null }
            : {}),
          ...(version === undefined ? {} : { version }),
          ...(kept === undefined ? {} : { kept }),
          ...(code ? { code } : {}),
          ...(limit ? { limit } : {}),
          ...(max === undefined ? {} : { max }),
          ...(count === undefined ? {} : { count }),
          ...(card.page === true ? { page: true } : {}),
          ...(card.shared === true ? { shared: true } : {}),
          ...(requestId ? { requestId } : {}),
          ...(accounts.length > 0 ? { accounts } : {}),
        },
      ];
    })
    .slice(0, MAX);
}

/** A Workspace app's color, always the same for one app: nobody picks it (ADR 0401 §8). */
export const workspaceAppColor = (appId: string | null): string =>
  appId === null ? "graphite" : (PROJECT_COLORS[hashOf(appId) % PROJECT_COLORS.length] as string);

/**
 * The app a card opens for this person, by its id; null where there is nothing of it they can open. `mine`: the apps they
 * can use now, which say it of one that others use too.
 */
export const workspaceAppToOpen = (
  { appId, state, page, forUserId, shared }: WorkspaceAppCard,
  meId: string | null,
  mine: readonly { id: string }[] = [],
) => (state === "live" && page && (shared ? mine.some(({ id }) => id === appId) : forUserId === meId) ? appId : null);

const ownerOf = ({ ownerUserId, forUserId }: WorkspaceAppCard) => (ownerUserId === undefined ? forUserId : ownerUserId);

/**
 * The app a card leads to the manage page of, by its id: one with nothing to open (a Connector, ADR 0408 §11), for
 * whoever looks after it. Null for anyone else.
 */
export const workspaceAppToManage = (card: WorkspaceAppCard, { meId, manages }: Looking) =>
  card.state === "live" && !card.page && (manages || ownerOf(card) === meId) ? card.appId : null;
interface Looking {
  meId: string | null;
  manages: boolean;
}

/**
 * The Version a card can make live, with what its button says; null where it has none for this person. What stands in its
 * way by then is said where it opens.
 */
export function workspaceAppToMakeLive(
  t: TFunction,
  card: WorkspaceAppCard,
  { meId, manages }: Looking,
): { app: string; version: number; label: string } | null {
  const { appId, state, version, kept } = card;
  if (appId === null || !(manages || ownerOf(card) === meId)) return null;
  if (state === "ready" && version) return { app: appId, version, label: t("workspaceApps.versions.makeLive") };
  if (state === "failed" && kept) return { app: appId, version: kept, label: t("common.retry") };
  return null;
}

/** A build's limits as a person reads them. Several are one thing to them: how large its npm packages are. */
const LIMITS = {
  tools: "tools",
  source_files: "sourceFiles",
  source_bytes: "sourceBytes",
  file_bytes: "fileBytes",
  typescript_bytes: "typescriptBytes",
  packages: "packages",
  packed_bytes: "packagesBytes",
  packages_bytes: "packagesBytes",
  bundle_bytes: "bundleBytes",
  map_bytes: "bundleBytes",
  page_bytes: "pageBytes",
  memory: "memory",
  time: "time",
  declaration_time: "time",
  skills: "skills",
  skill_chars: "skillChars",
  hosts: "hosts",
  accounts: "accounts",
  account_fields: "accountFields",
  account_hosts: "accountHosts",
} as const;

const limitOf = (limit: string) => (Object.hasOwn(LIMITS, limit) ? LIMITS[limit as keyof typeof LIMITS] : "other");

/** What a build says that met a limit. `limit`: its name in the build's answer. */
export const buildLimitText = (t: TFunction, limit: string) =>
  t("chat.workspaceApp.stopped", { limit: t(`chat.workspaceApp.limits.${limitOf(limit)}`) });

/** It was built, and what it changes of the app's data failed: nothing was changed, and it isn't live. */
const DATA_UNCHANGED = "workspace_app.data_unchanged";
/** The same, for a reason that passes. */
const DATA_LATER = "workspace_app.data_later";

/** Why a build kept nothing, or what it kept isn't live. */
function notBuilt(t: TFunction, locale: string, { code, limit, max }: WorkspaceAppCard): string {
  const storage = limitRefusalText(t, locale, code, { limitBytes: max });
  if (storage) return storage;
  if (code === "workspace_app.no_memory") return t("errors.workspaceApps.noMemory");
  if (code === DATA_UNCHANGED) return t("chat.workspaceApp.dataUnchanged");
  if (code === DATA_LATER) return t("chat.workspaceApp.dataLater");
  if (code) return t("errors.workspaceApps.notBuilding");
  if (limit) return buildLimitText(t, limit);
  return t("chat.workspaceApp.codeErrors");
}

/** The card's state in a chip, and its sentences. */
export function workspaceAppCardWords(
  t: TFunction,
  card: WorkspaceAppCard,
  { meId, locale, nameOf }: { meId: string | null; locale: string; nameOf: (userId: string) => string },
): { chip: string; lines: string[] } {
  const { version, max, forUserId } = card;
  const mine = forUserId === meId;
  const name = mine ? "" : nameOf(forUserId);
  switch (card.state) {
    case "live":
      return {
        chip: t("chat.workspaceApp.live", { version }),
        lines: [
          card.shared
            ? t("chat.workspaceApp.shared")
            : mine
              ? t("chat.workspaceApp.onlyYou")
              : t("chat.workspaceApp.onlyThem", { name }),
        ],
      };
    case "waiting":
      return { chip: t("chat.workspaceApp.waiting", { version }), lines: [t("chat.workspaceApp.needsApproval")] };
    case "ready":
      return {
        chip: t("chat.workspaceApp.ready", { version }),
        lines: [t(`chat.workspaceApp.${ownerOf(card) === meId ? "readyMine" : "readyTheirs"}`)],
      };
    case "held":
      return { chip: t("chat.workspaceApp.waiting", { version }), lines: [t("chat.workspaceApp.held")] };
    case "refused":
      return {
        chip: t("chat.workspaceApp.notMade"),
        lines: [
          card.code === "workspace_app.apps_limit"
            ? t("errors.workspaceApps.appsLimit", { count: card.count ?? max, limit: max })
            : mine
              ? t("chat.workspaceApp.drafts", { max })
              : t("chat.workspaceApp.draftsOf", { name, max }),
        ],
      };
    case "failed":
      return {
        chip: t(
          card.code === DATA_UNCHANGED || card.code === DATA_LATER
            ? "chat.workspaceApp.notLive"
            : "chat.workspaceApp.notBuilt",
        ),
        lines: [
          notBuilt(t, locale, card),
          ...(version === undefined ? [] : [t("chat.workspaceApp.stillLive", { version })]),
        ],
      };
  }
}
