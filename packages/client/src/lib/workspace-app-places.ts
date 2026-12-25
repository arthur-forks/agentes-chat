/**
 * The places of the workspace an app reads or posts in, as people pick and read them (ADR 0409 §6, §14): what a channel
 * or a folder is picked among, and each one the app was given, with how often it read there. One for the web and the
 * phone.
 */
import type { TFunction } from "i18next";
import type { Channel, DriveFolder, WorkspaceAppAccess, WorkspaceAppReadPlace } from "../api/types";
import { folderOutline, folderTrail } from "./drive";
import { formatInt } from "./format";
import { fieldsSaid } from "./workspace-app-reach";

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

type Given = Pick<WorkspaceAppAccess, "places" | "otherReads" | "placesMissing">;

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

export type PlaceRow = ReturnType<typeof placeRows>[number];
/** The places it was given, as rows: the ones it reads nothing of any more first. */
export function placeRows(t: TFunction, locale: string, { places = [] }: Given) {
  return places
    .map((one) => ({
      need: one.need,
      title: placeTitle(t, one),
      /** The title inside a sentence: a channel by its #name, anything else in quotation marks. */
      said: one.is === "channel" && one.place ? placeTitle(t, one) : fieldsSaid(t, [placeTitle(t, one)]),
      lines: [
        ...(one.label ? [t("workspaceApps.reads.for", { label: fieldsSaid(t, [one.label]) })] : []),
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
      posts: one.posts === true,
      /** I may let it read there again. */
      again: one.again,
    }))
    .sort((a, b) => Number(b.stopped) - Number(a.stopped));
}

/** What its live Version reads and nobody gave it, or not all of. */
export const missingPlaces = (t: TFunction, { placesMissing = [] }: Given) =>
  placesMissing.map(({ need, is, label, asked }) => ({
    need,
    asked,
    title: t(`workspaceApps.versions.item`, { kind: t(`workspaceApps.versions.kind.${is}`), name: label }),
  }));

/** Its searches, which cover all of its places at once. Null: it made none. */
export function searchesRow(t: TFunction, locale: string, { otherReads = [] }: Given) {
  if (otherReads.every((count) => count === 0)) return null;
  return { title: t("workspaceApps.reads.searches"), line: readsLine(t, locale, otherReads), days: otherReads };
}
