/**
 * The document of a Workspace app's page (ADR 0410 §1), and the few rules its host keeps on both the web and the phone.
 * Everything a page says is a message to weigh (`AppBridge`): its code is an agent's and not to be trusted.
 */
import type { PageStart } from "@agenteschat/app-kit-runtime/host";
import type { KitText } from "@agenteschat/app-kit-runtime/text";
import { filePath, messagePath } from "@agenteschat/tokens/message-links";
import type { TFunction } from "i18next";
import type { ApiClient } from "../api/client";
import { ApiError } from "../api/http";
import type { AppPageAnswer, WorkspaceAppPage } from "../api/types";
import { BLOCK_VIEWPORT } from "./blocks";
import { errorCode, isGone } from "./errors";
import { appPageText } from "./page-text";
import { appStandingLine } from "./workspace-app-states";
import { limitText } from "./workspace-app-usage";

/** An app that has a page to open. */
export type AppWithPage = WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> };

/** Why the app or the platform refused what a page asked. */
export type AppFailure = Extract<AppPageAnswer, { ok: false }>["error"];

/** The kit's files as text, each in the order it is written. */
export interface KitTexts {
  scripts: readonly string[];
  styles: readonly string[];
}

/** What the frame draws a page out of (`DRAW_APP_PAGE`). */
export interface AppPageParts extends KitTexts {
  start: PageStart;
}

/** The kit, then the page's own script. The name stands in the page's errors, which its builder reads. */
export const appPageParts = (page: { script: string }, kit: KitTexts, start: PageStart): AppPageParts => ({
  styles: kit.styles,
  scripts: [...kit.scripts, `${page.script}\n//# sourceURL=page.js`],
  start,
});

/** The whole document of an app's page, where no frame of the server's waits for its parts: the phone's web view. */
export const appPageDocument = (parts: AppPageParts): string =>
  appPageText(JSON.stringify(parts).replace(/</g, "\\u003c"), BLOCK_VIEWPORT);

/**
 * What a page may know of how its app stands. Its code is an agent's: who paused it stays with the host. No page is
 * drawn of an Archived app, and one that was open is on its way out.
 */
export const standingForPage = ({ state, reason }: WorkspaceAppPage["standing"]): PageStart["standing"] => ({
  state: state === "live" ? "live" : "paused",
  reason,
});

/** What the document starts the page with, out of what the server answered and what the host is. */
export const appPageStart = (
  { page, viewer, standing }: AppWithPage,
  here: Pick<PageStart, "language" | "route" | "look" | "inset"> & { text: KitText },
): PageStart => ({
  viewer,
  standing: standingForPage(standing),
  appLanguage: page.language,
  reads: page.reads,
  ...here,
});

const WITHOUT = {
  held: "held",
  archived: "archived",
  nothing_live: "nothingLive",
  no_page: "noPage",
  needs_update: "needsUpdate",
  files_lost: "filesLost",
} as const;

/** Whether what stands in for an app's page says already why it is Paused or Archived: that is said once. */
export const saysItsStanding = ({ page, without, standing }: Pick<WorkspaceAppPage, "page" | "without" | "standing">) =>
  !page && (isClosed({ without }) || standing.reason === "outdated" || standing.reason === "files");

/** Whether nothing of the app is there for anyone now: nothing is offered over the notice in its page's place. */
export const isClosed = ({ without }: Pick<WorkspaceAppPage, "without">) =>
  without === "archived" || without === "held";

/** Why an app has no page to show, in the product's words. Null for a failure like any other, which can be tried again. */
export function appWithoutPage(
  t: TFunction,
  why:
    | { opened: Pick<WorkspaceAppPage, "app" | "without" | "standing" | "owner">; workspace: string; locale: string }
    | { error: unknown },
): { title: string; line: string; lock?: true } | null {
  if ("opened" in why) {
    const { opened } = why;
    const state = WITHOUT[opened.without ?? "no_page"];
    if (state === "held")
      return {
        title: t("workspaceApps.pausedNotice.other", { name: opened.app.name }),
        line: appStandingLine(t, opened, why) ?? t("workspaceApps.standing.held"),
      };
    const title = t(`workspaceApps.states.${state}.title`, { name: opened.app.name });
    if (state === "filesLost") return { title, line: t("workspaceApps.standing.files") };
    if (state === "archived") return { title, line: appStandingLine(t, opened, why) ?? "" };
    return { title, line: t(`workspaceApps.states.${state}.line`) };
  }
  const code = errorCode(why.error);
  if (code === "workspace_app.not_open") {
    const params = why.error instanceof ApiError ? why.error.params : undefined;
    return {
      title: t("workspaceApps.states.notOpen.title", { name: String(params?.app) }),
      // Its owner's account may be gone.
      line:
        typeof params?.owner === "string"
          ? t("workspaceApps.states.notOpen.line", { owner: params.owner })
          : t("workspaceApps.states.notOpen.noOwner"),
      lock: true,
    };
  }
  if (code === "workspace_app.off")
    return { title: t("errors.workspaceApps.off"), line: t("workspaceApps.states.off.line") };
  if (!isGone(why.error)) return null;
  return { title: t("workspaceApps.states.gone.title"), line: t("workspaceApps.states.gone.line") };
}

/** What a page may ask to open in the product. */
export const APP_OPENS = ["channel", "message", "file", "wiki", "task", "person"] as const;
export type AppOpenKind = (typeof APP_OPENS)[number];
/** What a page may ask the name of. A message has none. */
export const APP_NAMED = ["person", "channel", "file", "wiki", "task"] as const satisfies AppOpenKind[];

/**
 * The address in the product of a thing a page asks to open, or null where the person has no such thing: the server says
 * where a message and a task are only to who may see them, and every other screen checks who opens it.
 */
export async function appOpenPath(
  api: Pick<ApiClient, "chat">,
  orgId: string,
  kind: AppOpenKind,
  id: string,
): Promise<string | null> {
  const at = `/org/${orgId}`;
  const one = encodeURIComponent(id);
  if (kind === "channel") return `${at}/c/${one}`;
  if (kind === "person") return `${at}/dm/person/${one}`;
  if (kind === "wiki") return `${at}/wiki/${one}`;
  if (kind === "file") return filePath(orgId, one);
  if (kind === "task" && /^\d+$/.test(id)) return `${at}/issues/${id}`;
  const ref = await api.chat.idRef(orgId, id).catch(() => null);
  if (kind === "task") return ref?.kind === "task" ? `${at}/issues/${ref.number}` : null;
  return ref?.kind === "message" ? messagePath(orgId, ref.message) : null;
}

/**
 * The sentence of each code a page can meet (ADR 0416 §8). The codes of parts not built yet have none, and read as the
 * app's own failure.
 */
const REFUSAL_SENTENCES = {
  unknown_tool: "unknownTool",
  invalid_input: "invalidInput",
  not_a_read: "notARead",
  denied: "denied",
  too_many_watches: "tooManyWatches",
  message_too_large: "messageTooLarge",
  answer_too_large: "answerTooLarge",
  paused: "paused",
  updating: "updating",
  unreachable: "unreachable",
  timed_out: "timedOut",
  failed: "failed",
  host_not_approved: "hostNotApproved",
  not_bound: "notBound",
  needs_reconnect: "needsReconnect",
  not_lent: "notLentAccount",
  read_only: "readOnly",
  sql_refused: "sqlRefused",
  sql_error: "sqlError",
  ambiguous_columns: "ambiguousColumns",
  store_full: "appFull",
  stopping: "stopping",
  not_running: "notRunning",
  too_many_sockets: "tooManySockets",
  redirected: "redirected",
  handshake_failed: "handshakeFailed",
  scheme_refused: "schemeRefused",
  rate_limited: "rateLimited",
  limit_reached: "limitReached",
  needs_approval: "needsApproval",
  navigation_stalled: "navigationStalled",
  insecure_address: "insecureAddress",
  element_not_found: "elementNotFound",
  field_masked: "fieldMasked",
  visit_expired: "visitExpired",
  no_browser: "noBrowser",
} as const;
/** Why a computer opens no browser at all, where it isn't that every one was taken. */
const NO_BROWSER = {
  switched_off: "workspaceApps.reach.browserOff",
  old_runner: "errors.said.updateComputerApp",
  no_certificates: "workspaceApps.reach.noCertificates",
  offline: "missions.computerOffline",
  computer_paused: "codeTerminal.paused",
  profile_in_use: "browser.profiles.busy",
} as const;

/** What a person reads for a refusal, in their language: the app's own words where it refused in them. */
export function appRefusalText(t: TFunction, failure: Omit<AppFailure, "retryable"> & { retryable?: boolean }): string {
  const { code, what, message, seconds, reason } = failure;
  if (code === "app_error" && message) return message;
  // Both end with the day, which no count of seconds says to a person.
  if (code === "limit_reached" || what?.endsWith("_a_day"))
    return t("workspaceApps.refusals.limitReached", { what: limitText(t, what) });
  if (code === "store_full" && what === "workspace") return t("workspaceApps.refusals.workspaceFull");
  // What they can see is lent as a whole, so which part of it was read says nothing more.
  if (code === "not_lent" && reason === "view") return t("workspaceApps.refusals.notLentView");
  if (code === "no_browser" && reason && Object.hasOwn(NO_BROWSER, reason))
    return t(NO_BROWSER[reason as keyof typeof NO_BROWSER]);
  if (code === "navigation_stalled" && reason === "certificate")
    return t("common.joinSentences", {
      a: t("workspaceApps.refusals.navigationStalled", { host: what ?? "" }),
      b: t("workspaceApps.refusals.certificateStalled"),
    });
  const known = Object.hasOwn(REFUSAL_SENTENCES, code);
  const key = known ? REFUSAL_SENTENCES[code as keyof typeof REFUSAL_SENTENCES] : "failed";
  // `redirected` says in its reason which answer it was: "status 302".
  const status = reason?.replace(/\D/g, "") || "3xx";
  return t(`workspaceApps.refusals.${key}`, { host: what ?? "", what: what ?? "", seconds: seconds ?? 10, status });
}
