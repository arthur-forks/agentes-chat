/**
 * What an app's page is told of the ids it holds (ADR 0410 §3, §6), for the host around it to hand on. The page's code
 * reads whatever is drawn in its frame, so it is told only what the app may read anyway, or who is in its audience: never
 * what the person looking may see. Null says no more than that: not whether there is such a thing, nor whose it is.
 */
import { APP_PAGE_LOOKUPS_A_MINUTE, APP_PAGE_NAMES, APP_PAGE_PEOPLE, AppRefusal } from "@agenteschat/adapters";
import { matchesWords } from "@agenteschat/ui/search";
import { z } from "zod";
import { avatarKey } from "../avatars";
import { TooManyError, ValidationError } from "../errors";
import { thumbnail } from "../thumbnail";
import { appItself } from "./database/records";
import { ownNamed } from "./made/named";
import { type AppPageAsking, type AppPageDeps, countOfPage, openAppTo, requireDrawn } from "./page";
import { declaredPlaces } from "./places/approved";
import { countRead, IN_A_NAME } from "./places/counts";
import { NAMED_KINDS, type NamedKind, namedIn } from "./places/named";
import { type PersonInAudience, peopleOf } from "./places/people";
import { placesNow } from "./places/readable";
import { viewOf } from "./places/view";
import { namedInTest } from "./tests/records";
import { noteViewRead, type ViewReadOf } from "./views/reads";

export const PAGE_THINGS = ["person", ...NAMED_KINDS] as const;
export interface PageThing {
  kind: (typeof PAGE_THINGS)[number];
  id: string;
}
export interface PageName {
  name: string;
  /** Of a person: their photo made small, a WebP in base64. Without it their initials stand for them. */
  picture?: string;
}
export interface PagePerson extends PageName {
  id: string;
  /** What tells two of the same name apart. */
  handle?: string;
}

const LOOKUPS: [string, number] = ["app-page-lookup", APP_PAGE_LOOKUPS_A_MINUTE];
const isId = (given: string) => z.uuid().safeParse(given).success;
/** As the rows have it. */
const keyOf = ({ kind, id }: PageThing) => `${kind} ${kind === "person" ? id : id.toLowerCase()}`;

/** What a person approved, and who is in the audience, is the app's own, in a test of it too. */
async function asked(deps: AppPageDeps, asking: AppPageAsking) {
  const opened = await openAppTo(deps.db, asking);
  requireDrawn(opened.standing);
  await countOfPage(deps, { app: opened.app, userId: opened.viewer.id }, LOOKUPS);
  return opened;
}

/** The names of these, in their order. Null for each that the app may not read, and for a person outside its audience. */
export async function pageNames(
  deps: AppPageDeps,
  asking: AppPageAsking,
  things: readonly PageThing[],
): Promise<(PageName | null)[]> {
  if (things.length > APP_PAGE_NAMES) throw new ValidationError("Too many things at once");
  const its = await asked(deps, asking);
  const names = new Map<string, PageName>();
  const people = things.flatMap(({ kind, id }) => (kind === "person" ? [id] : []));
  if (people.length > 0)
    for (const { id, handle: _, ...one } of await facesOf(
      deps,
      its.app.orgId,
      await peopleOf(deps.db, appItself(its.app), people),
    ))
      names.set(keyOf({ kind: "person", id }), one);
  // A Paused app reads nothing of the workspace (ADR 0414 §4). Who its people are is no reading of it.
  if (its.standing.state !== "paused")
    for (const { kind, id, name } of await thingsNamed(deps, its, things)) names.set(keyOf({ kind, id }), { name });
  return things.map((thing) => names.get(keyOf(thing)) ?? null);
}

/**
 * Of these, what the app made itself, what it reads in its own places, and then through the view of whoever looks, if they
 * lend it theirs.
 */
async function thingsNamed(
  deps: AppPageDeps,
  { app: asks, version, viewer }: Awaited<ReturnType<typeof openAppTo>>,
  things: readonly PageThing[],
) {
  const { db } = deps;
  const app = appItself(asks);
  const left = new Map(
    things.flatMap(({ kind, id }) =>
      kind !== "person" && isId(id) ? [[keyOf({ kind, id }), { kind, id: id.toLowerCase() }] as const] : [],
    ),
  );
  const found: { kind: NamedKind; id: string; name: string }[] = [];
  if (left.size === 0) return found;
  const ids = [...left.values()].map(({ id }) => id);
  // What the app itself made is nothing of a test's, which knows what it made there.
  for (const one of await (asks.test ? namedInTest(db, asks, ids) : ownNamed(db, app, ids)))
    if (left.delete(keyOf(one))) found.push(one);
  if (left.size === 0 || !version) return found;
  const take = async (places: Parameters<typeof namedIn>[2], need: string) => {
    await countRead({ ...deps, now: deps.places?.now }, app, need);
    const ids: Partial<Record<NamedKind, string[]>> = {};
    for (const { kind, id } of left.values()) ids[kind] = [...(ids[kind] ?? []), id];
    const named = await namedIn(db, app, places, ids);
    for (const one of named) left.delete(keyOf(one));
    found.push(...named);
    return named;
  };
  try {
    const places = await placesNow(db, app, declaredPlaces(version.declaration));
    if (places.length > 0) await take(places, "");
    if (left.size === 0 || !version.declaration.lentView) return found;
    const view = await viewOf(db, app, { via: "page", person: viewer }, viewer.id);
    if (!view) return found;
    const lent = await take([{ kind: "view", view, channelId: null }], IN_A_NAME);
    await noteViewRead(db, app, [viewer.id], null, readsOf(lent), deps.places?.now?.() ?? new Date());
  } catch (error) {
    if (!(error instanceof AppRefusal) || error.failure.code !== "rate_limited") throw error;
    const { seconds = null, what } = error.failure;
    // Of all it may read in a day nothing is left: the page says what it does of anything it can't name.
    if (what === "reads_a_day") return found;
    throw new TooManyError("The app reads too often", "rate_limited", { seconds });
  }
  return found;
}

const VIEW_KINDS = { channel: "channel", file: "files", wiki: "wiki", task: "tasks" } as const satisfies Record<
  NamedKind,
  ViewReadOf["kind"]
>;
/** What the person is told was read in their name: how many of each, never which. */
function readsOf(named: readonly { kind: NamedKind }[]): ViewReadOf[] {
  const counts = new Map<ViewReadOf["kind"], number>();
  for (const { kind } of named) counts.set(VIEW_KINDS[kind], (counts.get(VIEW_KINDS[kind]) ?? 0) + 1);
  return [...counts].map(([kind, items]) => ({ kind, items }));
}

/** The people of the app's audience that a PersonPicker offers: all of them, or those that what was typed is about. */
export async function pagePeople(
  deps: AppPageDeps,
  asking: AppPageAsking,
  typed: string,
): Promise<{ people: PagePerson[]; more: boolean }> {
  const { app } = await asked(deps, asking);
  const found = (await peopleOf(deps.db, appItself(app))).filter(({ name, handle }) =>
    matchesWords(`${name} ${handle ?? ""}`, typed.trim()),
  );
  return {
    people: await facesOf(deps, app.orgId, found.slice(0, APP_PAGE_PEOPLE)),
    more: found.length > APP_PAGE_PEOPLE,
  };
}

/** With the photo that each keeps here. One that is on another site's address stays there: the frame reaches none. */
async function facesOf(deps: AppPageDeps, orgId: string, people: readonly PersonInAudience[]): Promise<PagePerson[]> {
  const store = await deps.blobs.forConfig(orgId, null);
  return Promise.all(
    people.map(async ({ id, name, handle, picture }) => {
      const key = avatarKey(id, picture);
      const small = key
        ? await thumbnail(`platform/${key}`, 96, async () => (await store.get(key))?.body ?? new Uint8Array())
        : null;
      return {
        id,
        name,
        ...(handle ? { handle } : {}),
        ...(small ? { picture: Buffer.from(small).toString("base64") } : {}),
      };
    }),
  );
}
