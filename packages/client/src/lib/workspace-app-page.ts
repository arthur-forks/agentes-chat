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
import { isolatedPage, STORAGE_STANDINS } from "./isolated-page";

/** The kit's files as text, each in the order it is written. */
export interface KitTexts {
  scripts: readonly string[];
  styles: readonly string[];
}

const attribute = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** After the frame's own `load` has been told outside it: then the page's script runs, and what it left is drawn. */
const START = `(function (held, start) {
addEventListener("load", function () { setTimeout(function () {
var own = document.createElement("script"); own.text = held.text; held.replaceWith(own); agentesKit.open(start);
}); });
})`;

/**
 * The policy first, then the kit, then the page's own script, each a script of its own, and last what starts them. The kit
 * and the page's build left nothing in their scripts that could end the tag; nothing before the policy is the app's.
 */
export function appPageDocument(page: { script: string }, kit: KitTexts, start: PageStart): string {
  // Told with the document too, so that a dark page is never white before it draws.
  const html = `<html lang="${attribute(start.appLanguage)}" data-theme="${start.look.theme}">`;
  const styles = kit.styles.map((text) => `<style>${text}</style>`).join("");
  const scripts = kit.scripts.map((text) => `<script>${text}</script>`).join("");
  // Held as text until the frame has loaded, so that none of its code runs before: a page that then goes somewhere else
  // loads a second time, which is how the web's host knows. The name stands in the page's errors, which its builder reads.
  const own = `<script type="text/plain">${page.script}\n//# sourceURL=page.js\n</script>`;
  const open = `${START}(document.currentScript.previousElementSibling,${JSON.stringify(start).replace(/</g, "\\u003c")})`;
  return isolatedPage(
    `${html}</head><body>${own}<script>${open}</script></body></html>`,
    `${BLOCK_VIEWPORT}${styles}${STORAGE_STANDINS}${scripts}`,
  );
}

/** What the document starts the page with, out of what the server answered and what the host is. */
export const appPageStart = (
  { page, viewer, standing }: WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> },
  here: Pick<PageStart, "language" | "route" | "look" | "inset"> & { text: KitText },
): PageStart => ({ viewer, standing, appLanguage: page.language, reads: page.reads, ...here });

const WITHOUT = { nothing_live: "nothingLive", no_page: "noPage", needs_update: "needsUpdate" } as const;

/** Why an app has no page to show, in the product's words. Null for a failure like any other, which can be tried again. */
export function appWithoutPage(
  t: TFunction,
  why: { opened: Pick<WorkspaceAppPage, "app" | "without"> } | { error: unknown },
): { title: string; line: string; lock?: true } | null {
  if ("opened" in why) {
    const state = WITHOUT[why.opened.without ?? "no_page"];
    return {
      title: t(`workspaceApps.states.${state}.title`, { name: why.opened.app.name }),
      line: t(`workspaceApps.states.${state}.line`),
    };
  }
  const code = errorCode(why.error);
  if (code === "workspace_app.not_open") {
    const params = why.error instanceof ApiError ? why.error.params : undefined;
    return {
      title: t("workspaceApps.states.notOpen.title", { name: String(params?.app) }),
      line: t("workspaceApps.states.notOpen.line", { owner: String(params?.owner) }),
      lock: true,
    };
  }
  const state = code === "workspace_app.off" ? "off" : isGone(why.error) ? "gone" : null;
  return state && { title: t(`workspaceApps.states.${state}.title`), line: t(`workspaceApps.states.${state}.line`) };
}

const ROUTE_CHARS = 2000;

/**
 * Where a page may ask to move: a path inside its app, starting with one slash. Null for anything else, an outside address
 * and one that climbs out of the app's own among them.
 */
export function appRoute(path: unknown): string | null {
  if (typeof path !== "string" || path.length > ROUTE_CHARS) return null;
  // A browser drops some of these from an address and reads a backslash as a slash.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
  if (!/^\/(?!\/)/.test(path) || /[\\\u0000-\u001f\u007f]/.test(path)) return null;
  const [before = ""] = path.split(/[?#]/);
  const climbs = before.split("/").some((part) => /^(\.|%2e){1,2}$/i.test(part.trim()));
  return climbs || !isWellFormed(before) || appAddress(path) === null ? null : path;
}
const isWellFormed = (path: string) => {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
};

/** A route as the address bar holds it: what a browser would write in another way is written so here already. */
export function appAddress(route: string): string | null {
  try {
    return encodeURI(route).replace(/%25/g, "%");
  } catch {
    // Half of a character.
    return null;
  }
}

/** What a page may ask to open in the product. */
export const APP_OPENS = ["channel", "message", "file", "wiki", "task", "person"] as const;
export type AppOpenKind = (typeof APP_OPENS)[number];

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

type AppFailure = Extract<AppPageAnswer, { ok: false }>["error"];

/** The sentence of each code a page can meet (ADR 0416 §8). A code with none here is the app's own failure to it. */
const SENTENCES = {
  unknown_tool: "unknownTool",
  invalid_input: "invalidInput",
  not_a_read: "notARead",
  too_many_watches: "tooManyWatches",
  message_too_large: "messageTooLarge",
  answer_too_large: "answerTooLarge",
  paused: "paused",
  updating: "updating",
  unreachable: "unreachable",
  timed_out: "timedOut",
  failed: "failed",
  host_not_approved: "hostNotApproved",
  rate_limited: "rateLimited",
  limit_reached: "limitReached",
} as const;

/** What a person reads for a refusal, in their language: the app's own words where it refused in them. */
export function appRefusalText(t: TFunction, failure: AppFailure): string {
  const { code, what, message, seconds } = failure;
  if (code === "app_error" && message) return message;
  if (code === "limit_reached") return t("workspaceApps.refusals.limitReached", { what: limitText(t, what) });
  const key = Object.hasOwn(SENTENCES, code) ? SENTENCES[code as keyof typeof SENTENCES] : "failed";
  return t(`workspaceApps.refusals.${key}`, { host: what ?? "", seconds: seconds ?? 10 });
}

const limitText = (t: TFunction, what: string | undefined) =>
  t(`workspaceApps.limits.${what === "calls_in_flight" ? "calls" : what === "bytes_in_flight" ? "bytes" : "other"}`);
