/**
 * What a message of an App conversation is about (ADR 0412 §12): the place of the app's page its writer was at, the Version
 * they saw, and the element they marked. The words of an element and its path are the page's, so anybody's: they are cut,
 * shown as text, and told to an agent as outside text.
 */
import {
  APP_FIX_ERROR_CHARS,
  APP_MARK_PATH_CHARS,
  APP_MARK_WORDS_CHARS,
  APP_PAGE_ROUTE_CHARS,
} from "@agenteschat/adapters";
import { type Executor, eq, schema, sql } from "@agenteschat/db";
import { ValidationError } from "../../errors";
import { neutralizeUntrusted, untrustedBlock } from "../../untrusted";
import { appVersion } from "../apps";

const { workspaceApps } = schema;

/** An element of a page: its place in the page's own tree, as the kit names it, and the words it showed. */
export interface AppMark {
  path: string;
  words?: string;
  /** Its pin's. */
  number: number;
}

/** What a client says of the place, before it is weighed. */
export interface AppRefInput {
  /** The page's own route, with its query. */
  route?: string;
  /** The number of the Version they saw. */
  version?: number;
  /** They saw it opened as a test. */
  test?: boolean;
  mark?: { path: string; words?: string } | null;
}

/** `meta.appRef`. */
export interface AppMessageRef {
  appId: string;
  /** What the app was called then. */
  name: string;
  route: string | null;
  version: number | null;
  test: boolean;
  mark: AppMark | null;
}

const CONTROLS = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const oneLine = (value: unknown, most: number): string =>
  typeof value === "string" ? value.replace(CONTROLS, " ").replace(/\s+/g, " ").trim().slice(0, most).trimEnd() : "";

/** A path as the kit writes it, `main>section:2>button`: never a rule or markup. */
const PATH = /^[a-z0-9][a-z0-9:>#._-]*$/i;

function markOf(raw: unknown): Omit<AppMark, "number"> | null {
  const said = raw as { path?: unknown; words?: unknown } | null | undefined;
  if (typeof said?.path !== "string" || said.path.length > APP_MARK_PATH_CHARS || !PATH.test(said.path)) return null;
  const words = oneLine(said.words, APP_MARK_WORDS_CHARS);
  return { path: said.path, ...(words ? { words } : {}) };
}

const routeOf = (raw: unknown): string | null => {
  const route = oneLine(raw, APP_PAGE_ROUTE_CHARS);
  return route.startsWith("/") ? route : null;
};
/** A whole number from 1. */
const countOf = (raw: unknown) => (Number.isInteger(raw) && (raw as number) >= 1 ? (raw as number) : null);

/** `meta.appRef` when it reads right, cut again as it is read. */
export function appRefOf(meta: Record<string, unknown> | null | undefined): AppMessageRef | null {
  const raw = meta?.appRef as Partial<AppMessageRef> | undefined;
  if (!raw || typeof raw !== "object" || typeof raw.appId !== "string") return null;
  const place = markOf(raw.mark);
  const number = countOf(raw.mark?.number);
  return {
    appId: raw.appId,
    name: oneLine(raw.name, 120),
    route: routeOf(raw.route),
    version: countOf(raw.version),
    test: raw.test === true,
    mark: place && number ? { ...place, number } : null,
  };
}

/** The `meta.appRef` of a message posted in `channelId`. Refused where that is no app's conversation, or of a Version it never had. */
export async function appRefHere(db: Executor, channelId: string, raw: AppRefInput): Promise<AppMessageRef> {
  const app = await appOfConversation(db, channelId);
  if (!app) throw new ValidationError("Only a message in an app's conversation points at the app", "message.app_ref");
  const version = countOf(raw.version);
  const place = raw.mark ? markOf(raw.mark) : null;
  if ((raw.mark && !place) || (raw.version !== undefined && !(version && (await appVersion(db, app, version)))))
    throw new ValidationError("This points at nothing of the app", "message.app_ref");
  const mark = place && { ...place, number: await nextNumber(db, channelId) };
  return { appId: app.id, name: app.name, route: routeOf(raw.route), version, test: raw.test === true, mark };
}

/** The pins of an app are numbered as they come. Two at the same moment may share one: each message still has its own id. */
async function nextNumber(db: Executor, channelId: string): Promise<number> {
  const { messages } = schema;
  const number = sql<number | string | null>`max((${messages.meta}#>>'{appRef,mark,number}')::int)`;
  const [last] = await db.select({ number }).from(messages).where(eq(messages.channelId, channelId));
  return Number(last?.number ?? 0) + 1;
}

/** An app's name in a sentence of ours: people write it. */
export const nameInWords = (name: string) =>
  neutralizeUntrusted(
    name
      .replace(/["\s]+/g, " ")
      .trim()
      .slice(0, 120),
  ) || "untitled";

/** What a message is about, as the agent reads it under the message. */
export function appRefLine(meta: Record<string, unknown> | null | undefined): string {
  const ref = appRefOf(meta);
  if (!ref) return "";
  const of = ref.version ? ` on Version ${ref.version}${ref.test ? ", opened as a test" : ""}` : "";
  const route = ref.route ? `\n${untrustedBlock("the page's route", ref.route, APP_PAGE_ROUTE_CHARS)}` : "";
  if (!ref.mark) return `\n(about the app's page${of})${route}`;
  const words = ref.mark.words
    ? `\n${untrustedBlock("the element's words", ref.mark.words, APP_MARK_WORDS_CHARS)}`
    : "";
  const path = untrustedBlock("the element's place in the page", ref.mark.path, APP_MARK_PATH_CHARS);
  return `\n(comment ${ref.mark.number}, about an element they marked on the app's page${of})${route}\n${path}${words}`;
}

/** The app an App conversation is of, or null for any other channel. */
export async function appOfConversation(db: Executor, channelId: string) {
  const [app] = await db.select().from(workspaceApps).where(eq(workspaceApps.conversationChannelId, channelId));
  return app && !app.deletedAt ? app : null;
}

/** `meta.appFix`: what the app failed with, in its own words, of a message that "Ask the builder to fix it" posted. */
export interface AppFixMeta {
  /** The Halted execution, for `read_app_activity`. */
  execution?: string;
  /** The platform couldn't build the app again for a newer App kit or protocol number. */
  rebuild?: true;
  errors: { text: string }[];
}

/** `meta.appFix` when it reads right. */
export function appFixOf(meta: Record<string, unknown> | null | undefined): AppFixMeta | null {
  const raw = meta?.appFix as Partial<AppFixMeta> | undefined;
  if (!Array.isArray(raw?.errors)) return null;
  const errors = raw.errors.flatMap((one) => (typeof one?.text === "string" ? [{ text: one.text }] : []));
  return {
    ...(typeof raw.execution === "string" ? { execution: raw.execution } : {}),
    ...(raw.rebuild === true ? { rebuild: true } : {}),
    errors,
  };
}

/** What the agent reads of it under the message. */
export function appFixLine(meta: Record<string, unknown> | null | undefined): string {
  const fix = appFixOf(meta);
  if (!fix) return "";
  const where = fix.execution
    ? `; \`read_app_activity\` with execution ${fix.execution} shows its Steps`
    : fix.rebuild
      ? "; agentes.chat built the same source again with the newest App kit and Authoring package, and this is what the build said. The Building guide says what each App kit changed"
      : "";
  const errors = fix.errors.map(({ text }) => untrustedBlock("the app's error", text, APP_FIX_ERROR_CHARS));
  return `\n(sent by a button: they asked for the repair, and none of these words are theirs${where})${errors.map((one) => `\n${one}`).join("")}`;
}
