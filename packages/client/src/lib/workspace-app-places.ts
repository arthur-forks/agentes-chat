/**
 * The places of the workspace an app reads or posts in, as people pick and read them (ADR 0409 §6, §14): what a channel
 * or a folder is picked among, and each one the app was given, with how often it read there. One for the web and the
 * phone.
 */
import type { TFunction } from "i18next";
import type {
  Channel,
  ChannelWorkspaceApp,
  DriveFolder,
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppReadPlace,
} from "../api/types";
import { folderOutline, folderTrail } from "./drive";
import { formatInt, joinSentences, NAMES_SHOWN, namesText } from "./format";
import { fieldsSaid, forLine, makesTitle } from "./workspace-app-reach";

/** Of the Drive, the files shared with everyone, wherever they are. */
export const EVERYONE_FILES = "everyone";

export interface PlaceChoiceRow {
  id: string;
  name: string;
  /** Of a folder, those it lies in. */
  within?: string;
  /** Only its members read this channel, so the app shows it to more people. */
  private?: true;
}

/** The private ones among them: whoever gives one of these to an app was shown who may come to see it. */
export const privateChannels = (channels: readonly Channel[]): ReadonlySet<string> =>
  new Set(channels.filter(({ visibility }) => visibility === "private").map(({ id }) => id));

/** The channels I may give an app: a private one only as a member of it. */
export const channelChoices = (channels: readonly Channel[]): PlaceChoiceRow[] =>
  channels
    .filter(({ visibility, isMember }) => visibility === "public" || isMember)
    .map(({ id, name, visibility }) => ({ id, name, ...(visibility === "private" ? { private: true as const } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** The Drive's folders, after the files shared with everyone. */
export const folderChoices = (t: TFunction, folders: DriveFolder[]): PlaceChoiceRow[] => [
  { id: EVERYONE_FILES, name: t("workspaceApps.reach.everyoneFiles") },
  ...folderOutline(folders).map(({ folder: { id, name, parentId } }) => ({
    id,
    name,
    ...(parentId
      ? {
          within: folderTrail(folders, parentId)
            .map((one) => one.name)
            .join(" / "),
        }
      : {}),
  })),
];

type Given = Pick<
  WorkspaceAppAccess,
  "places" | "otherReads" | "placesMissing" | "view" | "viewMissing" | "makes" | "makesMissing"
>;

function placeTitle(t: TFunction, { is, place, everywhere, stopped }: WorkspaceAppReadPlace): string {
  if (is === "wiki") return t("workspaceApps.reads.wiki");
  if (everywhere) return t("workspaceApps.reach.everyoneFiles");
  if (place) return is === "channel" ? `#${place.name}` : place.name;
  return t(`workspaceApps.reads.${stopped === "gone" ? "gone" : "hidden"}`);
}

/** How often it read there, in words. */
export function readsLine(t: TFunction, locale: string, days: readonly number[]): string {
  const week = days.slice(-7).reduce((sum, one) => sum + one, 0);
  return t("workspaceApps.reads.counts", { today: formatInt(locale, days.at(-1) ?? 0), week: formatInt(locale, week) });
}

/** Those days as heights, in percent: a day with a single read is seen beside one of thousands. Null: it read nothing. */
export function dayBars(days: readonly number[]): number[] | null {
  const most = Math.max(0, ...days);
  return most === 0 ? null : days.map((count) => (count > 0 ? Math.max(8, (count / most) * 100) : 0));
}

/** Of a channel, how much of it an app reads and whether it posts there. */
export function channelUse(
  t: TFunction,
  { messages = true, history, posts = false }: { messages?: boolean; history: boolean; posts?: boolean },
  said: { now: string; history: string },
): string[] {
  if (!messages) return posts ? [t("workspaceApps.reads.onlyPosts")] : [];
  return [history ? said.history : said.now, ...(posts ? [t("workspaceApps.reads.posts")] : [])];
}

/** What an app of "Apps here" does in the channel, and in whose names it reads there. Null: it does no such thing. */
export function hereLines(
  t: TFunction,
  { lentBy = [], ...app }: Omit<ChannelWorkspaceApp, "id" | "handle" | "name" | "opens" | "paused">,
) {
  const uses = channelUse(t, app, {
    now: t("workspaceApps.reads.hereNow"),
    history: t("workspaceApps.reads.hereHistory"),
  });
  return {
    use: uses.join(" · ") || null,
    names: lentBy.length > 0 ? t("workspaceApps.reads.hereLent", { names: namesText(t, lentBy, NAMES_SHOWN) }) : null,
  };
}

export interface PlaceRow {
  need: string;
  title: string;
  /** The title inside a sentence. */
  said: string;
  lines: string[];
  /** How often it read there, each of the last fourteen days. Null: nobody who looks after the app is told. */
  days: number[] | null;
  stopped: boolean;
  /** I may let it read there again. */
  again: boolean;
  /** Before it is taken back, and what that sends. `app`: its name. */
  takesBack: (app: string) => { title: string; line: string; change: WorkspaceAppAccessChange };
}
/** The key of that row: no Need's name has an @ in it. */
const VIEW_ROW = "@view";
/** What people let it read in their name, as one of its places: how many do, and never who nor what (ADR 0409 §7). */
function viewRow(
  t: TFunction,
  locale: string,
  { label, used, hears, lent }: NonNullable<WorkspaceAppAccess["view"]>,
): PlaceRow {
  const title = t("workspaceApps.versions.kind.view");
  return {
    need: VIEW_ROW,
    title,
    said: title,
    lines: [
      ...(label ? [forLine(t, label)] : []),
      t("workspaceApps.reads.lent", { total: formatInt(locale, lent) }),
      ...(hears ? [t("workspaceApps.reads.hears")] : []),
      ...(used ? [] : [t("workspaceApps.reads.unused")]),
    ],
    days: null,
    stopped: false,
    again: false,
    takesBack: (name) => ({
      title: t("workspaceApps.reads.lentAsk", { name }),
      line: t("workspaceApps.reads.askingLine"),
      change: { viewOut: true },
    }),
  };
}
/** What it may make in the workspace, as one of its places. */
function makesRow(t: TFunction, { what, label, used }: NonNullable<WorkspaceAppAccess["makes"]>[number]): PlaceRow {
  const title = makesTitle(t, what);
  return {
    ...{ need: `@${what}`, title, said: title, days: null, stopped: false, again: false },
    lines: [...(label ? [forLine(t, label)] : []), ...(used ? [] : [t("workspaceApps.reads.unused")])],
    takesBack: (name) => ({
      title: t("workspaceApps.reads.makesAsk", { name }),
      line: t("workspaceApps.reads.makesLine"),
      change: { makesOut: [what] },
    }),
  };
}
/**
 * The places it was given, as rows: what people let it read in their names, what it may make, the ones it reads nothing of
 * any more, the rest.
 */
export function placeRows(t: TFunction, locale: string, { places = [], view, makes = [] }: Given): PlaceRow[] {
  const rows = places
    .map((one) => ({
      need: one.need,
      title: placeTitle(t, one),
      /** The title inside a sentence: a channel by its #name, anything else in quotation marks. */
      said: one.is === "channel" && one.place ? placeTitle(t, one) : fieldsSaid(t, [placeTitle(t, one)]),
      lines: [
        ...(one.label ? [forLine(t, one.label)] : []),
        ...(one.stopped ? [t(`workspaceApps.reads.${one.stopped === "private" ? "private" : "goneLine"}`)] : []),
        ...(one.is === "channel" && !one.stopped
          ? channelUse(t, one, { now: t("workspaceApps.reach.fromNow"), history: t("workspaceApps.reach.history") })
          : []),
        // Of one where it only posts, that it reads the answers says so.
        ...(one.hears && one.messages !== false && !one.stopped ? [t("workspaceApps.reads.hears")] : []),
        ...(one.used ? [] : [t("workspaceApps.reads.unused")]),
        // Where it only posts it reads nothing by itself.
        ...(one.messages === false ? [] : [readsLine(t, locale, one.reads)]),
      ],
      days: one.reads,
      stopped: one.stopped !== null,
      again: one.again,
    }))
    .map(
      (row, i): PlaceRow => ({
        ...row,
        takesBack: (name) => ({
          title: t("workspaceApps.reads.asking", { name, place: row.said }),
          line: joinSentences(
            t,
            t("workspaceApps.reads.askingLine"),
            places[i]?.posts && t("workspaceApps.reads.askingPosts"),
          ),
          change: { placesOut: [row.need] },
        }),
      }),
    )
    .sort((a, b) => Number(b.stopped) - Number(a.stopped));
  return [...(view ? [viewRow(t, locale, view)] : []), ...makes.map((one) => makesRow(t, one)), ...rows];
}

/** What its live Version reads and nobody gave it, or not all of. `change`: asks for it again. */
export const missingPlaces = (
  t: TFunction,
  { placesMissing = [], viewMissing, makesMissing = [] }: Given,
): { need: string; asked: boolean; title: string; change: WorkspaceAppAccessChange }[] => [
  ...(viewMissing
    ? [
        {
          need: VIEW_ROW,
          asked: viewMissing.asked,
          title: t("workspaceApps.versions.kind.view"),
          change: { viewAgain: true },
        },
      ]
    : []),
  ...makesMissing.map(({ what, asked }) => ({
    ...{ need: `@${what}`, asked, title: makesTitle(t, what), change: { makesAgain: [what] } },
  })),
  ...placesMissing.map(({ need, is, label, asked }) => ({
    need,
    asked,
    title: t(`workspaceApps.versions.item`, { kind: t(`workspaceApps.versions.kind.${is}`), name: label }),
    change: { placesAgain: [need] },
  })),
];

/** Its searches, which cover all of its places at once. Null: it made none. */
export function searchesRow(t: TFunction, locale: string, { otherReads = [] }: Given) {
  if (otherReads.every((count) => count === 0)) return null;
  return { title: t("workspaceApps.reads.searches"), line: readsLine(t, locale, otherReads), days: otherReads };
}
