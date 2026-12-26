/**
 * An app's Versions as people read them and make one live (ADR 0403 §6, §13): what a Version changes in words, the parts
 * of the dialog it goes live by, its files by folder and one beside what it was. One for the web and the phone. What
 * going live comes to change besides gets its part in `goLiveParts`.
 */
import { type DiffFold, type DiffLine, diffLines, foldDiff } from "@agenteschat/ui/diff";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/http";
import type {
  WorkspaceAppFileChange,
  WorkspaceAppFileSide,
  WorkspaceAppMakes,
  WorkspaceAppPlaceKind,
  WorkspaceAppTiming,
  WorkspaceAppVersion,
  WorkspaceAppVersionChange,
  WorkspaceAppVersionFile,
  WorkspaceAppVersionLine,
  WorkspaceAppWentLive,
} from "../api/types";
import { useMakeVersionLive, useWorkspaceAppVersion } from "../api/workspace-app-manage";
import { errorText } from "./errors";
import { joinNames } from "./format";
import { accountHosts } from "./workspace-app-accounts";
import { channelUse } from "./workspace-app-places";
import { accountHeld, fieldsSaid, makesTitle, signInAsks } from "./workspace-app-reach";
import { timingText } from "./workspace-app-schedules";
import { takesVersions } from "./workspace-app-states";
import { appToolKindWords } from "./workspace-app-tools";
import { webhookNotes } from "./workspace-app-webhooks";

/** One thing said of a Version, and what more there is to say of it. */
export interface VersionPoint {
  key: string;
  text: string;
  notes?: string[];
  /** A Durable function whose executions move as whoever makes it live chooses (`useGoLive`'s `choose`). */
  choice?: { name: string; on: boolean; label: string };
}
/** A heading with its points. `alert`: it is in the way of the Version going live, or needs a look before that. */
export interface VersionPart {
  key: string;
  title: string;
  points: VersionPoint[];
  alert?: true;
  /** Has the executions of all these move. */
  all?: { names: string[]; label: string };
}

type Kind =
  | (
      | "tool"
      | "agent"
      | "browser"
      | "person"
      | "skill"
      | "durable"
      | "schedule"
      | "listener"
      | "page"
      | "name"
      | "description"
      | "language"
    )
  /** The places of the workspace it reads. */
  | WorkspaceAppPlaceKind;
const named = (t: TFunction, kind: Kind, name: string) =>
  t("workspaceApps.versions.item", {
    kind: t(
      kind === "browser"
        ? "browser.title"
        : kind === "person"
          ? "channel.unknownPerson"
          : `workspaceApps.versions.kind.${kind}`,
    ),
    name,
  });

const languageName = (locale: string, code: string) =>
  new Intl.DisplayNames([locale], { type: "language", fallback: "code" }).of(code) ?? code;

/** An outside address, null for any public site. */
const hostPoint = (t: TFunction, name: string | null): VersionPoint => ({
  key: `host ${name}`,
  text:
    name === null
      ? t("workspaceApps.outside.web")
      : t("workspaceApps.versions.item", { kind: t("workspaceApps.versions.waitsFor.host"), name }),
});

/** An account of an outside service, by its name in the app. */
const accountPoint = (t: TFunction, name: string | null, notes: string[] = []): VersionPoint => ({
  key: `account ${name}`,
  text: t("workspaceApps.versions.item", { kind: t("workspaceApps.versions.waitsFor.account"), name: name ?? "" }),
  ...(notes.length > 0 ? { notes } : {}),
});

/** An address outside services call it at, by its name in the app. */
const webhookPoint = (t: TFunction, name: string | null, notes: string[] = []): VersionPoint => ({
  key: `webhook ${name}`,
  text: t("workspaceApps.versions.item", { kind: t("workspaceApps.versions.waitsFor.webhook"), name: name ?? "" }),
  ...(notes.length > 0 ? { notes } : {}),
});

type WebhookChange = Extract<WorkspaceAppVersionChange, { what: "webhook" }>;
function webhookChange(t: TFunction, change: WebhookChange): VersionPoint {
  const { name, methods, signed } = change;
  // `methods` is a list of one that comes or goes, and of one that changed what it gained and lost.
  if (Array.isArray(methods))
    return webhookPoint(
      t,
      name,
      change.change === "removed"
        ? [t("workspaceApps.versions.webhookEnds")]
        : webhookNotes(t, { methods, unsigned: !signed }),
    );
  const said = [
    ["methodsMore", methods.added],
    ["methodsLess", methods.removed],
  ] as const;
  const isSigned = typeof signed === "object" ? signed.to : undefined;
  return webhookPoint(t, name, [
    ...said.flatMap(([key, some]) =>
      some.length > 0 ? [t(`workspaceApps.versions.${key}`, { methods: joinNames(some, t) })] : [],
    ),
    ...(isSigned === undefined
      ? []
      : [t(isSigned ? "workspaceApps.versions.nowSigned" : "workspaceApps.webhooks.check.none")]),
  ]);
}

/** Code of the app's that runs by itself: when, and when it did until now. */
const schedulePoint = (
  t: TFunction,
  locale: string,
  name: string,
  timing?: WorkspaceAppTiming,
  was?: WorkspaceAppTiming | null,
): VersionPoint => ({
  key: `schedule ${name}`,
  text: named(t, "schedule", name),
  notes: [
    ...(timing ? [timingText(t, locale, timing)] : []),
    ...(was ? [t("workspaceApps.versions.scheduleWas", { timing: timingText(t, locale, was) })] : []),
  ],
});

const makesPoint = (t: TFunction, what: WorkspaceAppMakes): VersionPoint => ({
  key: `makes ${what}`,
  text: makesTitle(t, what),
});

/** One thing a Version declares or changes, in words. */
export function pointOf(
  t: TFunction,
  locale: string,
  change: WorkspaceAppVersionChange,
  ends: readonly string[],
): VersionPoint {
  if (!("change" in change)) {
    const { what, to } = change;
    const said = what === "language" ? languageName(locale, to) : to;
    return { key: what, text: named(t, what, said) };
  }
  if (change.what === "page" || change.what === "view")
    return { key: change.what, text: t(`workspaceApps.versions.kind.${change.what}`) };
  if (change.what === "makes") return makesPoint(t, change.name);
  if (change.what === "host") {
    const { postReads, change: became } = change;
    if (became === "removed") return hostPoint(t, change.name);
    const note = postReads ? "workspaceApps.reach.postReads" : "workspaceApps.versions.postStops";
    return { ...hostPoint(t, change.name), ...(postReads || became === "changed" ? { notes: [t(note)] } : {}) };
  }
  if (change.what === "webhook") return webhookChange(t, change);
  if (change.what === "schedule") {
    if (change.change === "changed") return schedulePoint(t, locale, change.name, change.timing.to, change.timing.from);
    if (change.change === "added") return schedulePoint(t, locale, change.name, change.timing);
    return { ...schedulePoint(t, locale, change.name), notes: [t("workspaceApps.versions.scheduleEnds")] };
  }
  if (change.what === "listener") {
    const point = { key: `listener ${change.name}`, text: named(t, "listener", change.name) };
    if (change.change !== "changed") return point;
    return { ...point, notes: [t(`workspaceApps.versions.${change.keyed.to ? "listenerKeyed" : "listenerOne"}`)] };
  }
  if (change.what === "place") {
    const { is, name, history = false, posts, reads: messages } = change;
    const far = { now: t("workspaceApps.reach.fromNow"), history: t("workspaceApps.reach.history") };
    const said = is === "channel" ? channelUse(t, { messages, history, posts }, far) : [];
    return {
      key: `place ${name}`,
      text: named(t, is, name),
      ...(change.change === "removed" || said.length === 0 ? {} : { notes: said }),
    };
  }
  if (change.what === "account") {
    const { name, hosts } = change;
    if (change.change !== "changed")
      return accountPoint(
        t,
        name,
        change.change === "added"
          ? [...(change.own ? [t("workspaceApps.reach.accountOwn")] : []), accountHosts(t, change)]
          : [],
      );
    const { added, removed } = hosts as { added: string[]; removed: string[] };
    return accountPoint(t, name, [
      ...(change.held ? [accountHeld(t, change.held)] : []),
      ...(added.length > 0 ? [t("workspaceApps.reach.accountMoreHosts", { hosts: joinNames(added, t) })] : []),
      ...(removed.length > 0 ? [t("workspaceApps.versions.accountLessHosts", { hosts: joinNames(removed, t) })] : []),
      ...(change.readable.length > 0
        ? [
            t("workspaceApps.reach.accountReads", {
              fields: fieldsSaid(t, change.readable),
              count: change.readable.length,
            }),
          ]
        : []),
      ...(change.signIn ? signInAsks(t, change.signIn) : []),
    ]);
  }
  if (change.what !== "tool") return { key: `${change.what} ${change.name}`, text: named(t, change.what, change.name) };
  const point = { key: `tool ${change.name}`, text: named(t, "tool", change.title) };
  if (change.change !== "changed") return { ...point, notes: [appToolKindWords(t, change.does)] };
  const { does, asks, offers, agents } = change;
  const now = [
    does && appToolKindWords(t, does.to),
    asks && t(`workspaceApps.tools.choice.${asks.to}`),
    offers && t(`workspaceApps.versions.${offers.to ? "offered" : "notOffered"}`),
    ends.includes(change.name) ? t("workspaceApps.versions.endsForAgents") : undefined,
  ].filter((one) => one !== undefined);
  return { ...point, notes: now.length > 0 || !agents ? now : [t("workspaceApps.versions.toldOf")] };
}

const CHANGES = { added: "new", changed: "changed", removed: "gone" } as const;
/** What became of a thing or a file, in a word: "New", "Changed", "Taken away". */
export const changeWord = (t: TFunction, change: WorkspaceAppFileChange) =>
  t(`workspaceApps.versions.${CHANGES[change]}`);

/** What a Version changes, under "New", "Changed" and "Taken away". */
function changeParts(
  t: TFunction,
  locale: string,
  { changes, endsForAgents = [] }: Pick<WorkspaceAppVersion, "changes" | "endsForAgents">,
): VersionPart[] {
  const kindOf = (change: WorkspaceAppVersionChange) => ("change" in change ? change.change : "changed");
  return (["added", "changed", "removed"] as const).flatMap((kind) => {
    const points = changes.filter((one) => kindOf(one) === kind).map((one) => pointOf(t, locale, one, endsForAgents));
    return points.length > 0 ? [{ key: kind, title: changeWord(t, kind), points }] : [];
  });
}

/** What a person has to approve before it can go live. */
function waitsPart(t: TFunction, { waitsFor }: Pick<WorkspaceAppVersion, "waitsFor">): VersionPart[] {
  if (waitsFor.length === 0) return [];
  return [
    { key: "waits", title: t("workspaceApps.versions.waitsFirst"), points: waitsPoints(t, waitsFor), alert: true },
  ];
}

export const waitsPoints = (t: TFunction, waitsFor: WorkspaceAppVersion["waitsFor"]): VersionPoint[] =>
  waitsFor.map(({ kind, name, need, postReads, unsigned, unserved }): VersionPoint => {
    if (kind === "webhook") return webhookPoint(t, name, unsigned ? [t("workspaceApps.webhooks.check.none")] : []);
    if (kind === "account") return accountPoint(t, name, unserved ? [t("errors.workspaceApps.accountNotServed")] : []);
    if (kind === "host")
      return { ...hostPoint(t, name), ...(postReads ? { notes: [t("workspaceApps.reach.postReads")] } : {}) };
    if (kind === "view") return { key: kind, text: t("workspaceApps.versions.kind.view") };
    if (kind === "makes") return makesPoint(t, name as WorkspaceAppMakes);
    const what = { kind: t(`workspaceApps.versions.waitsFor.${kind}`), name: need?.label ?? name };
    return {
      key: `${kind} ${name}`,
      text: t("workspaceApps.versions.item", what),
      ...(unserved ? { notes: [t("workspaceApps.versions.notServed")] } : {}),
    };
  });

/** Whether making it live is going back: another one, made after it, is live. */
export const goesBack = ({ version, live, older }: Pick<WorkspaceAppVersion, "version" | "live" | "older">) =>
  older?.live ?? (live !== null && version.number < live);

/** What the Versions between it and the live one said of themselves. */
function betweenPart(t: TFunction, version: WorkspaceAppVersion): VersionPart[] {
  const { between, betweenMore, against } = version;
  if (between.length === 0) return [];
  const back = version.older?.against ?? (against !== null && version.version.number < against);
  return [
    {
      key: "between",
      title: t(`workspaceApps.versions.${back ? "goesWith" : "brings"}`),
      points: [
        ...between.map(({ number, message }) => ({
          key: String(number),
          text: t("workspaceApps.versions.said", { version: number, message }),
        })),
        ...(betweenMore > 0
          ? [{ key: "more", text: t("workspaceApps.versions.moreVersions", { count: betweenMore }) }]
          : []),
      ],
    },
  ];
}

/** The addresses outside services may call from then on. What a first Version has, no comparison with another says. */
function opensPart(t: TFunction, { opens = [] }: WorkspaceAppVersion): VersionPart[] {
  if (opens.length === 0) return [];
  const points = opens.map(({ webhook, methods, unsigned }) =>
    webhookPoint(t, webhook, webhookNotes(t, { methods, unsigned })),
  );
  return [{ key: "opens", title: t("workspaceApps.versions.opens"), points }];
}

/** When its code runs by itself from then on. As with the webhooks, a first Version is compared with nothing. */
function startsPart(t: TFunction, locale: string, { starts = [] }: WorkspaceAppVersion): VersionPart[] {
  if (starts.length === 0) return [];
  const points = starts.map(({ schedule, timing, was, off }) => {
    const point = schedulePoint(t, locale, schedule, timing, was);
    return off ? { ...point, notes: [...(point.notes ?? []), t("workspaceApps.versions.scheduleOff")] } : point;
  });
  return [{ key: "starts", title: t("workspaceApps.versions.starts"), points }];
}

/** What it keeps running that stops, starts or both as it goes live (ADR 0407 §7). */
function listensPart(t: TFunction, { listeners = [] }: WorkspaceAppVersion): VersionPart[] {
  if (listeners.length === 0) return [];
  const points = listeners.map(({ listener, keys, does }) => ({
    key: `${does} ${listener}`,
    text: named(t, "listener", listener),
    notes: [
      does === "restarts"
        ? t("workspaceApps.versions.listenerRestarts", { count: keys })
        : t(`workspaceApps.versions.${does === "stops" ? "listenerStops" : "listenerStarts"}`),
    ],
  }));
  return [{ key: "listens", title: t("workspaceApps.versions.listens"), points }];
}

/** What going live does to the app's data, and what going back leaves of it. */
function dataPart(t: TFunction, version: WorkspaceAppVersion): VersionPart[] {
  const { runs, stays, problem } = version.tables;
  const back = goesBack(version);
  const points: VersionPoint[] = problem
    ? [{ key: "problem", text: t("workspaceApps.versions.dataBlocked", { file: problem }) }]
    : [
        ...(runs.length > 0
          ? [{ key: "runs", text: t("workspaceApps.versions.dataRuns", { count: runs.length }), notes: runs }]
          : []),
        ...(stays.length > 0
          ? [{ key: "stays", text: t("workspaceApps.versions.dataStays", { count: stays.length }), notes: stays }]
          : []),
        ...(back ? [{ key: "kept", text: t("workspaceApps.versions.dataKept") }] : []),
      ];
  if (points.length === 0) return [];
  return [{ key: "data", title: t("workspaceApps.versions.data"), points, ...(problem ? { alert: true } : {}) }];
}

/** By Durable function, whether its executions in flight move. */
type Moving = Record<string, boolean>;

/**
 * What becomes of the executions in flight on other Versions (ADR 0405 §8): of each function whether they move, which the
 * person may choose unless it waits for somebody's word, and how many stay on older code while the tables change under them.
 */
function flightPart(t: TFunction, version: WorkspaceAppVersion, chosen: Moving): VersionPart[] {
  const { executions = [], tables } = version;
  const { number, state } = version.version;
  // It goes live once somebody has approved it, in this very dialog too, and does as it declares.
  const isGiven = state === "waits";
  const going = executions.filter(({ count }) => count > 0);
  const moves = ({ name, moves }: (typeof going)[number]) => moves !== null && (chosen[name] ?? moves);
  const points: VersionPoint[] = going.map((one) => ({
    key: `flight ${one.name}`,
    text: t("workspaceApps.versions.flight.count", { name: one.name, count: one.count }),
    ...(one.moves === null || isGiven
      ? {
          notes: [
            t(`workspaceApps.versions.flight.${one.moves === null ? "gone" : moves(one) ? "move" : "stay"}`, {
              version: number,
            }),
          ],
        }
      : {
          choice: {
            name: one.name,
            on: moves(one),
            label: t("workspaceApps.versions.flight.move", { version: number }),
          },
        }),
  }));
  const halted = executions.reduce((sum, one) => sum + one.halted, 0);
  if (halted > 0) points.push({ key: "halted", text: t("workspaceApps.versions.flight.halted", { count: halted }) });
  if (points.length === 0) return [];
  const behind = going.filter((one) => !moves(one));
  const left = behind.reduce((sum, { count }) => sum + count, 0);
  const warn = tables.runs.length > 0 && !tables.problem && left > 0;
  const names = behind.filter((one) => one.moves !== null).map(({ name }) => name);
  if (warn) points.push({ key: "behind", text: t("workspaceApps.versions.flight.behind", { count: left }) });
  return [
    {
      key: "flight",
      title: t("workspaceApps.versions.flight.title"),
      points,
      ...(warn ? { alert: true } : {}),
      ...(warn && names.length > 0 && !isGiven
        ? { all: { names, label: t("workspaceApps.versions.flight.moveAll") } }
        : {}),
    },
  ];
}

/** Where a Version declares nothing else than the other: whether its code is another one at least. */
const sameText = (t: TFunction, { files }: Pick<WorkspaceAppVersion, "files">) =>
  t(`workspaceApps.versions.${files.every(({ change }) => change === null) ? "nothing" : "same"}`);

/** What a Version's page says of it, against the one it is compared with. `same`: it declares nothing else. */
export function versionParts(
  t: TFunction,
  locale: string,
  version: WorkspaceAppVersion,
): { parts: VersionPart[]; same: string | null } {
  const declared = changeParts(t, locale, version);
  return {
    parts: [
      ...waitsPart(t, version),
      ...betweenPart(t, version),
      ...declared,
      // What becomes of the data is about going live, whatever it is compared with here.
      ...(version.version.state === "live" ? [] : dataPart(t, version)),
    ],
    same: version.against !== null && declared.length === 0 ? sameText(t, version) : null,
  };
}

/** The Versions one may be compared with, the newest first: those listed so far, the live one and the one picked. */
export const versionsBeside = (
  { version, live, against }: Pick<WorkspaceAppVersion, "version" | "live" | "against">,
  pages: readonly { versions: readonly { number: number }[] }[] = [],
): number[] =>
  [...new Set([...pages.flatMap(({ versions }) => versions.map(({ number }) => number)), live, against])]
    .filter((one) => one !== null && one !== version.number)
    .sort((a, b) => Number(b) - Number(a)) as number[];

/** What the dialog says before a Version goes live: a sentence over it, and its parts. */
function goLiveParts(t: TFunction, locale: string, version: WorkspaceAppVersion, chosen: Moving) {
  const { live, app, built, mayAsk, opens, starts, listeners, changes } = version;
  // A webhook that is new is said once, among those that go live, and so is a schedule that starts or changes, and a
  // Listener that comes or goes with what becomes of it.
  const said = changes.filter(
    (one) =>
      !(opens && one.what === "webhook" && one.change === "added") &&
      !(starts && one.what === "schedule" && one.change !== "removed") &&
      !(
        one.what === "listener" &&
        one.change !== "changed" &&
        listeners?.some(({ listener }) => listener === one.name)
      ),
  );
  const declared = changeParts(t, locale, { ...version, changes: said });
  return {
    lead:
      live === null
        ? t("workspaceApps.versions.first")
        : t(`workspaceApps.versions.${goesBack(version) ? "back" : "takes"}`, { live, app: app.name }),
    parts: [
      ...waitsPart(t, version),
      ...betweenPart(t, version),
      ...declared,
      ...startsPart(t, locale, version),
      ...listensPart(t, version),
      ...opensPart(t, version),
      ...(changes.length === 0 && live !== null
        ? [
            {
              key: "same",
              title: t("workspaceApps.versions.changed"),
              points: [{ key: "same", text: sameText(t, version) }],
            },
          ]
        : []),
      ...dataPart(t, version),
      ...flightPart(t, version, chosen),
    ] as VersionPart[],
    /** Under them: it is only asked for by now, or takes longer than a moment. */
    note: mayAsk ? t("workspaceApps.versions.askNote") : built ? null : t("workspaceApps.versions.rebuild"),
  };
}

/** Whether the reader can make it live now or ask for it, and how the button says it. Null: they can't, or it is. */
export function goLiveLabel(t: TFunction, version: WorkspaceAppVersion): string | null {
  const { manages, standing, version: line, tables, mayAsk } = version;
  if (!manages || !takesVersions(standing) || line.state === "live" || tables.problem) return null;
  if (line.state === "waits") return mayAsk ? t("workspaceApps.versions.ask") : null;
  return t(`workspaceApps.versions.${goesBack(version) ? "goBack" : "makeLive"}`);
}

/** Why a Version didn't go live though nobody did anything wrong by asking. */
export function notLiveText(t: TFunction, problem: NonNullable<WorkspaceAppWentLive["problem"]>): string {
  const { why, file } = problem;
  if (why === "source" && file) return t("workspaceApps.versions.failed.file", { file });
  return t(`workspaceApps.versions.failed.${why}`);
}

/** Why a click was refused. Where another Version went live meanwhile, which one it is by now. */
function refusedText(t: TFunction, error: unknown): string {
  const live = error instanceof ApiError && error.code === "workspace_app.live_changed" && error.params?.live;
  return typeof live === "number" ? t("workspaceApps.versions.changedMeanwhile", { live }) : errorText(t, error);
}

/** What stands in place of the question, where there is nothing to ask this person. */
function insteadOf(t: TFunction, { version, standing, manages }: WorkspaceAppVersion): string | null {
  if (version.state === "live") return t("workspaceApps.versions.alreadyLive", { version: version.number });
  if (standing.state === "archived") return t("errors.workspaceApps.archived");
  if (!takesVersions(standing)) return t("workspaceApps.refusals.paused");
  return manages ? null : t("workspaceApps.versions.ownerDoes");
}

/**
 * A person's hand on a Version that may go live: what it says first (`lead`, `parts`, `note`), its button, and the click,
 * which names the Version it showed as live (ADR 0403 §6). If another went live meanwhile nothing happens, and it says
 * what changes by now.
 */
export function useGoLive(
  t: TFunction,
  locale: string,
  { orgId, app, number }: { orgId: string; app: string; number: number },
) {
  const { data, error, refetch, isFetching } = useWorkspaceAppVersion(orgId, app, number);
  const make = useMakeVersionLive(orgId, app);
  // While it goes live it says what it said when the person asked.
  const [asked, setAsked] = useState<WorkspaceAppVersion | null>(null);
  const version = asked ?? data;
  const instead = version ? insteadOf(t, version) : null;
  const [chosen, setChosen] = useState<Moving>({});
  const says =
    version && instead === null ? goLiveParts(t, locale, version, chosen) : { lead: instead, parts: [], note: null };
  // Whoever closed it as it went live is told elsewhere how that ended.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const notLive = (went: WorkspaceAppWentLive | null, error: unknown) =>
    went?.problem ? notLiveText(t, went.problem) : error ? refusedText(t, error) : null;
  return {
    version,
    error,
    refetch,
    ...says,
    title: t(`workspaceApps.versions.${instead === null ? "confirm" : "one"}`, { version: number }),
    label: version ? goLiveLabel(t, version) : null,
    busy: asked !== null,
    /** Has the executions in flight of these functions move to it, or stay on the Version they are on. */
    choose: (names: readonly string[], on: boolean) =>
      setChosen((before) => ({ ...before, ...Object.fromEntries(names.map((name) => [name, on])) })),
    /** What it says is being read again, so nothing can be said yes to. */
    reading: isFetching && asked === null,
    /** Why the last click came to nothing. */
    refused: asked ? null : notLive(make.data ?? null, make.error),
    /**
     * How the click ended, in words. `done`: it is live, or on its way. `open`: the person still has this before them,
     * where `refused` says why it isn't. `asks`: the request that has to be approved for it first.
     */
    press: async (): Promise<{ done: boolean; text: string; open: boolean; asks?: string } | null> => {
      if (!version) return null;
      setAsked(version);
      let [went, failed]: [WorkspaceAppWentLive | null, unknown] = [null, null];
      try {
        // The rest does as the Version declares.
        const moving = Object.entries(chosen).filter(([name]) => version.executions?.some((one) => one.name === name));
        went = await make.mutateAsync({
          version: number,
          live: version.live,
          ...(moving.length > 0 ? { moving: Object.fromEntries(moving) } : {}),
        });
      } catch (thrown) {
        failed = thrown;
      }
      setAsked(null);
      const refused = notLive(went, failed);
      const how = went?.state === "going" || went?.state === "asked" ? went.state : "done";
      const text = refused ?? t(`workspaceApps.versions.${how}`, { version: number });
      return { done: refused === null, text, open: open.current, ...(went?.request ? { asks: went.request } : {}) };
    },
  };
}

/** Who made a Version: "By Dev for Ana". */
export function versionBy(
  t: TFunction,
  { by: { user, agent }, rebuiltOf }: Pick<WorkspaceAppVersionLine, "by" | "rebuiltOf">,
): string | null {
  if (rebuiltOf) return t("workspaceApps.update.by");
  if (user && agent) return t("workspaceApps.versions.byFor", { agent: agent.name, name: user.name });
  const name = (user ?? agent)?.name;
  return name ? t("workspaceApps.versions.by", { name }) : null;
}

/** Where a Version stands, for its chip. Null: it is one of the past, which says nothing. */
export const versionState = (t: TFunction, state: WorkspaceAppVersionLine["state"]) =>
  state === "past" ? null : t(`workspaceApps.versions.state.${state}`);

/* Its source. */

export type VersionFile = WorkspaceAppVersion["files"][number];
/** `path` "": what lies beside the folders. */
export interface VersionFolder {
  path: string;
  files: (VersionFile & { name: string })[];
}

/** The files whose path has `find` in it, and with `changed` only those that changed, by the folder they lie in. */
export function versionFolders(
  files: readonly VersionFile[],
  { find = "", changed = false }: { find?: string; changed?: boolean } = {},
): VersionFolder[] {
  const word = find.trim().toLowerCase();
  const folders = new Map<string, VersionFolder>();
  for (const file of files) {
    if ((changed && !file.change) || !file.path.toLowerCase().includes(word)) continue;
    const at = file.path.lastIndexOf("/");
    const path = file.path.slice(0, Math.max(at, 0));
    const folder = folders.get(path) ?? { path, files: [] };
    folder.files.push({ ...file, name: file.path.slice(at + 1) });
    folders.set(path, folder);
  }
  return [...folders.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** How many files of a folder show before the rest is asked for. */
export const FILES_SHOWN = 20;

const linesOf = (text: string) => (text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : []);

export type FileRow = DiffLine | DiffFold;

/** A file beside what it was, its unchanged stretches folded. Null: one of the two isn't text. */
function fileDiff(before: WorkspaceAppFileSide | null, now: WorkspaceAppFileSide | null): FileRow[] | null {
  if (before?.text === null || now?.text === null) return null;
  return foldDiff(diffLines(linesOf(before?.text ?? ""), linesOf(now?.text ?? "")));
}
/** A file as it is. Null: it isn't text. */
const sideRows = ({ text }: WorkspaceAppFileSide): FileRow[] | null =>
  text === null ? null : linesOf(text).map((line) => ({ kind: "same", text: line }));

/**
 * What a file's page shows: its rows, or `instead` of them why there are none. `cut`: the file goes on past them. Two
 * that read the same may still differ, past the cut or in how their lines end.
 */
export function fileShown(
  t: TFunction,
  { now, before }: Pick<WorkspaceAppVersionFile, "now" | "before">,
  compared: boolean,
): { rows: FileRow[]; instead: string | null; cut: boolean } {
  const cut = Boolean(now?.cut || (compared && before?.cut));
  const none = (word: "wasNot" | "notText" | "sameFile" | "sameShown") => ({
    ...{ rows: [], instead: t(`workspaceApps.versions.${word}`), cut },
  });
  if (!compared && !now) return none("wasNot");
  const rows = compared ? fileDiff(before, now) : now && sideRows(now);
  if (!rows) return { ...none("notText"), cut: false };
  if (compared && rows.every(({ kind }) => kind === "same" || kind === "fold"))
    return none(!cut && now?.text === before?.text ? "sameFile" : "sameShown");
  return { rows, instead: null, cut };
}

/** How many rows of a file show at once: a long one goes on where it is asked to. */
export const ROWS_SHOWN = 1000;
