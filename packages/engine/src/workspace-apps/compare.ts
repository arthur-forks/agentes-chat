/**
 * What one Version of an app has that another hasn't (ADR 0403 §6, §13), for a person to read before it goes live, for its
 * page and for the audit log. Codes and names alone: the apps say it in the reader's language.
 */
import type { AppTiming } from "@agenteschat/adapters";
import { canonicalJson } from "../tools/json-schema";
import { type DeclaredAccount, isHeld, isOwn, readsField } from "./accounts/approved";
import { declaredAgents } from "./assignments/approved";
import { appToolName } from "./call";
import { declaredPeople } from "./hand-offs/people";
import { ANY_SITE, declaredHosts } from "./hosts";
import { listenerOf } from "./listeners/approved";
import { declaredMakes, type Makes } from "./made/approved";
import { type AppToolApproval, type AppToolKind, appToolChoice, appToolKind } from "./offers";
import { declaredPlaces, type PlaceNeed } from "./places/approved";
import { scheduleOf } from "./schedules/state";
import { hostsOf } from "./sign-in/service";
import type { AppVersion } from "./versions";
import { declaredView } from "./views/approved";
import { declaredBrowsers } from "./visits/approved";
import type { DeclaredWebhook } from "./webhooks/approved";

type Declaration = AppVersion["declaration"];

/** A thing both have, and what became of it. */
export interface Turned<T> {
  from: T;
  to: T;
}

/**
 * One difference. A `tool` that `agents` says false of is for the app's page alone. A change with nothing beside its name
 * is one in the texts or the shapes an agent reads. `skill`: an App skill. `durable`: a Durable function. `host`: an
 * outside address it declares, approved or not, by its name, and null for any public site. `account`: an App account it
 * declares, approved or not, with the hosts its credential goes to and the fields the app's code reads. `webhook`: an App
 * webhook, with the methods it is called with and whether the platform checks who calls. `schedule`: when code of its own
 * runs by itself. `view`: it asks people for what they see. `listener`: code of its own that the server keeps running, and whether it runs once for each key. `agent`: one it gives work to. `person`: one it may ask to come to a page. `browser`: one it drives, changed where its sites did. `place`: one of the workspace that it reads, by the name its code has for it. `makes`: a kind of thing it makes there.
 */
export type AppVersionChange =
  | { what: "name" | "description" | "language"; from: string; to: string }
  | { what: "page"; change: "added" | "removed" }
  | {
      what: "tool";
      change: "added" | "removed";
      name: string;
      title: string;
      does: AppToolKind;
      agents: boolean;
    }
  | {
      what: "tool";
      change: "changed";
      name: string;
      title: string;
      agents: boolean;
      /** What it may do, where that is another now. */
      does?: Turned<AppToolKind>;
      /** Whether a call asks a person. */
      asks?: Turned<AppToolApproval>;
      /** Whether agents may be given it. */
      offers?: Turned<boolean>;
    }
  | { what: "skill" | "durable"; change: "added" | "removed" | "changed"; name: string }
  | {
      what: "host";
      change: "added" | "removed" | "changed";
      name: string | null;
      /** Whether a tool that only reads may `POST` to it. */
      postReads: boolean;
    }
  /** `own`: each person connects theirs. `held`: the app's own code signs in, and keeps and reads the sign-in. */
  | { what: "account"; change: "added" | "removed"; name: string; hosts: string[]; own?: true; held?: true }
  | {
      what: "account";
      change: "changed";
      name: string;
      /** The addresses its credential goes to that are new, and the ones it no longer goes to. */
      hosts: { added: string[]; removed: string[] };
      /** The secret fields the app's code came to read itself. */
      readable: string[];
      /** Where a person signs in now and what is asked there, where either is another. */
      signIn?: { host: string; scopes: string[] };
      /** The app's own code came to hold it, for all of these hosts. */
      held?: string[];
    }
  | { what: "webhook"; change: "added" | "removed"; name: string; methods: string[]; signed: boolean }
  | {
      what: "webhook";
      change: "changed";
      name: string;
      methods: { added: string[]; removed: string[] };
      /** Whether its calls are checked, where that is another now. */
      signed?: Turned<boolean>;
    }
  | { what: "schedule"; change: "added" | "removed"; name: string; timing: AppTiming }
  | { what: "schedule"; change: "changed"; name: string; timing: Turned<AppTiming> }
  | { what: "listener"; change: "added" | "removed"; name: string; keyed: boolean }
  | { what: "listener"; change: "changed"; name: string; keyed: Turned<boolean> }
  | { what: "view"; change: "added" | "removed" }
  | { what: "agent" | "person"; change: "added" | "removed"; name: string }
  | { what: "browser"; change: "added" | "removed" | "changed"; name: string }
  /** `name`: which kind of thing it makes in the workspace. */
  | { what: "makes"; change: "added" | "removed"; name: Makes }
  /** Of a channel, `history`: it reads what was said before too. `posts`: it posts there. `reads: false`: and reads nothing else. */
  | ({ what: "place"; change: "added" | "removed" | "changed"; name: string } & Pick<
      PlaceNeed,
      "is" | "history" | "posts" | "reads"
    >);

/** A Version as far as it is compared: `files` are its sources', each with its content's hash. */
export interface Compared {
  declaration: Declaration;
  files: readonly { path: string; sha256: string }[];
  /** Whether it has a page of its own. */
  page: boolean;
}

/** What an agent reads of a tool. Its approval and what it may do are said apart. */
const words = ({ title, description, input, output }: Declaration["tools"][number]) =>
  canonicalJson({ title: title ?? null, description, input, output });
const turned = <T>(from: T, to: T): Turned<T> | undefined => (from === to ? undefined : { from, to });

function toolChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const before = new Map(from.tools.map((tool) => [appToolName(tool), tool]));
  const now = new Map(to.tools.map((tool) => [appToolName(tool), tool]));
  const one = (tool: Declaration["tools"][number], of: Declaration) => ({
    name: appToolName(tool),
    title: tool.title ?? appToolName(tool),
    does: appToolKind(tool, of),
    agents: tool.agents,
  });
  const changes: AppVersionChange[] = [];
  for (const [name, tool] of now) {
    const old = before.get(name);
    if (!old) {
      changes.push({ what: "tool", change: "added", ...one(tool, to) });
      continue;
    }
    const [was, is] = [one(old, from), one(tool, to)];
    const does = turned(was.does, is.does);
    const asks = turned(appToolChoice(old, was.does, "app"), appToolChoice(tool, is.does, "app"));
    const offers = turned(was.agents, is.agents);
    if (does || asks || offers || words(old) !== words(tool))
      changes.push({
        what: "tool",
        change: "changed",
        name,
        title: is.title,
        agents: is.agents,
        ...(does && { does }),
        ...(asks && { asks }),
        ...(offers && { offers }),
      });
  }
  for (const [name, tool] of before)
    if (!now.has(name)) changes.push({ what: "tool", change: "removed", ...one(tool, from) });
  return changes;
}

function hostChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const hostsOf = (one: Declaration) => new Map(declaredHosts(one).map(({ host, postReads }) => [host, postReads]));
  const [before, now] = [hostsOf(from), hostsOf(to)];
  const one = (host: string, postReads: boolean) => ({
    what: "host" as const,
    name: host === ANY_SITE ? null : host,
    postReads,
  });
  return [
    ...[...now].flatMap(([host, postReads]): AppVersionChange[] => {
      const was = before.get(host);
      if (was === postReads) return [];
      return [{ ...one(host, postReads), change: was === undefined ? "added" : "changed" }];
    }),
    ...[...before].flatMap(([host, postReads]): AppVersionChange[] =>
      now.has(host) ? [] : [{ ...one(host, postReads), change: "removed" }],
    ),
  ];
}

function accountChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  /** One the workspace shares that comes to be each person's own is another account: the first goes, the second comes. */
  const same = ({ accounts }: Declaration, name: string, as: DeclaredAccount | undefined) => {
    const one = accounts[name];
    return one && as && isOwn(one) === isOwn(as) ? one : undefined;
  };
  const whole = (one: DeclaredAccount) => ({
    hosts: one.hosts,
    ...(isOwn(one) ? { own: true as const } : {}),
    ...(isHeld(one) ? { held: true as const } : {}),
  });
  const readable = (one: DeclaredAccount) =>
    Object.entries(one.fields).flatMap(([name, field]) =>
      field.field === "secret" && readsField(field) ? [name] : [],
    );
  return [
    ...Object.entries(to.accounts).flatMap(([name, now]): AppVersionChange[] => {
      const was = same(from, name, now);
      if (!was) return [{ what: "account", change: "added", name, ...whole(now) }];
      if (canonicalJson(was) === canonicalJson(now)) return [];
      const hosts = {
        added: now.hosts.filter((host) => !was.hosts.includes(host)),
        removed: was.hosts.filter((host) => !now.hosts.includes(host)),
      };
      const reads = readable(now).filter((field) => !readable(was).includes(field));
      const signIn =
        now.signIn && canonicalJson(was.signIn ?? null) !== canonicalJson(now.signIn)
          ? { signIn: { host: hostsOf(now.signIn).host, scopes: now.signIn.scopes } }
          : {};
      const held = isHeld(now) && !isHeld(was) ? { held: now.hosts } : {};
      return [{ what: "account", change: "changed", name, hosts, readable: reads, ...signIn, ...held }];
    }),
    ...Object.entries(from.accounts).flatMap(([name, was]): AppVersionChange[] =>
      same(to, name, was) ? [] : [{ what: "account", change: "removed", name, ...whole(was) }],
    ),
  ];
}

const isChecked = ({ signature }: DeclaredWebhook) => signature.signature !== "none";
function webhookChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const one = (name: string, webhook: DeclaredWebhook) => ({
    ...{ what: "webhook" as const, name, methods: webhook.methods, signed: isChecked(webhook) },
  });
  return [
    ...Object.entries(to.webhooks).flatMap(([name, now]): AppVersionChange[] => {
      const was = from.webhooks[name];
      if (!was) return [{ ...one(name, now), change: "added" }];
      if (canonicalJson(was) === canonicalJson(now)) return [];
      const methods = {
        added: now.methods.filter((method) => !was.methods.includes(method)),
        removed: was.methods.filter((method) => !now.methods.includes(method)),
      };
      const signed = turned(isChecked(was), isChecked(now));
      return [{ what: "webhook", change: "changed", name, methods, ...(signed && { signed }) }];
    }),
    ...Object.entries(from.webhooks).flatMap(([name, was]): AppVersionChange[] =>
      to.webhooks[name] ? [] : [{ ...one(name, was), change: "removed" }],
    ),
  ];
}

function scheduleChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  return [
    ...Object.entries(to.schedules).flatMap(([name, timing]): AppVersionChange[] => {
      const was = scheduleOf(from, name);
      if (!was) return [{ what: "schedule", change: "added", name, timing }];
      return canonicalJson(was) === canonicalJson(timing)
        ? []
        : [{ what: "schedule", change: "changed", name, timing: { from: was, to: timing } }];
    }),
    ...Object.entries(from.schedules).flatMap(([name, timing]): AppVersionChange[] =>
      scheduleOf(to, name) ? [] : [{ what: "schedule", change: "removed", name, timing }],
    ),
  ];
}

function listenerChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  return [
    ...Object.entries(to.listeners).flatMap(([name, { keyed }]): AppVersionChange[] => {
      const was = listenerOf(from, name);
      if (!was) return [{ what: "listener", change: "added", name, keyed }];
      return was.keyed === keyed
        ? []
        : [{ what: "listener", change: "changed", name, keyed: { from: was.keyed, to: keyed } }];
    }),
    ...Object.entries(from.listeners).flatMap(([name, { keyed }]): AppVersionChange[] =>
      listenerOf(to, name) ? [] : [{ what: "listener", change: "removed", name, keyed }],
    ),
  ];
}

/** One bound to another kind of thing by the same name is another place. */
function placeChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const [before, now] = [declaredPlaces(from), declaredPlaces(to)];
  const one = ({ need: name, label: _, ...place }: PlaceNeed) => ({ what: "place" as const, name, ...place });
  const same = (list: PlaceNeed[], { need, is }: PlaceNeed) => list.find((it) => it.need === need && it.is === is);
  return [
    ...now.flatMap((place): AppVersionChange[] => {
      const was = same(before, place);
      if (!was) return [{ ...one(place), change: "added" }];
      const isSame = was.history === place.history && was.posts === place.posts && was.reads === place.reads;
      return isSame ? [] : [{ ...one(place), change: "changed" }];
    }),
    ...before.flatMap((place): AppVersionChange[] => (same(now, place) ? [] : [{ ...one(place), change: "removed" }])),
  ];
}

function viewChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const [was, now] = [declaredView(from) !== null, declaredView(to) !== null];
  return was === now ? [] : [{ what: "view", change: now ? "added" : "removed" }];
}

/** The agents it gives work to, or the people it may ask to come. */
function someoneChanges(what: "agent" | "person", from: Declaration, to: Declaration): AppVersionChange[] {
  const declared = what === "agent" ? declaredAgents : declaredPeople;
  const [was, now] = [from, to].map((one) => declared(one).map(({ need }) => need)) as [string[], string[]];
  const only = (these: string[], those: string[], change: "added" | "removed") =>
    these.filter((name) => !those.includes(name)).map((name) => ({ what, change, name }));
  return [...only(now, was, "added"), ...only(was, now, "removed")];
}
function browserChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const [before, now] = [from, to].map((one) => {
    return new Map(
      declaredBrowsers(one).map(({ need, sites, certificates = [] }) => [
        need,
        [[...sites].sort(), [...certificates].sort()].map((names) => names.join(" ")).join("; "),
      ]),
    );
  }) as [Map<string, string>, Map<string, string>];
  return namedChanges("browser", [...before.keys()], [...now.keys()], (name) => before.get(name) === now.get(name));
}
function makesChanges(from: Declaration, to: Declaration): AppVersionChange[] {
  const [before, now] = [declaredMakes(from), declaredMakes(to)].map((list) => list.map(({ what }) => what));
  const missing = (list: Makes[] = [], other: Makes[] = []) => list.filter((what) => !other.includes(what));
  return [
    ...missing(now, before).map((name) => ({ what: "makes" as const, change: "added" as const, name })),
    ...missing(before, now).map((name) => ({ what: "makes" as const, change: "removed" as const, name })),
  ];
}

/** Named things in both: added, removed, and changed where `same` says so. */
function namedChanges(
  what: "skill" | "durable" | "browser",
  before: readonly string[],
  now: readonly string[],
  same: (name: string) => boolean,
): AppVersionChange[] {
  return [
    ...now.flatMap((name): AppVersionChange[] => {
      if (!before.includes(name)) return [{ what, change: "added", name }];
      return same(name) ? [] : [{ what, change: "changed", name }];
    }),
    ...before
      .filter((name) => !now.includes(name))
      .map((name): AppVersionChange => ({ what, change: "removed", name })),
  ];
}

/** What turns `from` into `to`. */
export function versionChanges(from: Compared, to: Compared): AppVersionChange[] {
  const [before, now] = [from.declaration, to.declaration];
  const texts = (["name", "description", "language"] as const).flatMap((what): AppVersionChange[] =>
    before[what] === now[what] ? [] : [{ what, from: before[what], to: now[what] }],
  );
  const page: AppVersionChange[] =
    from.page === to.page ? [] : [{ what: "page", change: to.page ? "added" : "removed" }];
  const names = ({ skills }: Declaration) => skills.map(({ name }) => name);
  const within = ({ files }: Compared, folder: string) =>
    files
      .filter(({ path }) => path.startsWith(folder))
      .map(({ path, sha256 }) => `${path}:${sha256}`)
      .sort()
      .join();
  return [
    ...texts,
    ...page,
    ...accountChanges(before, now),
    ...hostChanges(before, now),
    ...webhookChanges(before, now),
    ...scheduleChanges(before, now),
    ...listenerChanges(before, now),
    ...placeChanges(before, now),
    ...viewChanges(before, now),
    ...someoneChanges("agent", before, now),
    ...someoneChanges("person", before, now),
    ...browserChanges(before, now),
    ...makesChanges(before, now),
    ...toolChanges(before, now),
    ...namedChanges("skill", names(before), names(now), (name) => {
      const folder = `skills/${name}/`;
      return within(from, folder) === within(to, folder);
    }),
    ...namedChanges(
      "durable",
      Object.keys(before.durable),
      Object.keys(now.durable),
      (name) => canonicalJson(before.durable[name]) === canonicalJson(now.durable[name]),
    ),
  ];
}

/** How many things agents are told of an app a Version adds, changes and takes away (ADR 0414 §12). */
export function toldCounts(changes: readonly AppVersionChange[]) {
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const change of changes) {
    if (change.what === "name" || change.what === "description" || change.what === "language") counts.changed++;
    else if (change.what === "skill") counts[change.change]++;
    else if (change.what !== "tool") continue;
    else if (change.change !== "changed") counts[change.change] += change.agents ? 1 : 0;
    else if (change.offers) counts[change.agents ? "added" : "removed"]++;
    else if (change.agents) counts.changed++;
  }
  return counts;
}

/** What became of a file from one Version to another. */
export type AppFileChangeKind = "added" | "changed" | "removed";
export function fileChanges(from: Compared["files"], to: Compared["files"]): Map<string, AppFileChangeKind> {
  const before = new Map(from.map(({ path, sha256 }) => [path, sha256]));
  const changes = new Map<string, AppFileChangeKind>();
  for (const { path, sha256 } of to) {
    const was = before.get(path);
    if (was !== sha256) changes.set(path, was === undefined ? "added" : "changed");
    before.delete(path);
  }
  for (const path of before.keys()) changes.set(path, "removed");
  return changes;
}
