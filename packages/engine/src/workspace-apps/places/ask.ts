/** `ctx.needs` and `ctx.workspace` as the server answers them (ADR 0409 §6; `packages/app/src/places.ts` asks). */
import {
  type AnswerWhole,
  APP_FILE_BYTES,
  APP_FILE_WHOLE_BYTES,
  APP_READ_ITEMS,
  APP_SEARCH_FOUND,
  type AppCaller,
  type AppCallKind,
  type RateLimiter,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import type { Database } from "@agenteschat/db";
import { z } from "zod";
import { type ArtifactDeps, fileForApp } from "../../artifacts";
import { formatBytes } from "../../format";
import type { SearchDeps } from "../../search";
import { bytesOf, streamOf, writeWhole } from "../app-files/bytes";
import { NoSuchFile, NotTaken, weighPath } from "../app-files/path";
import { type AppFileDeps, doneBefore } from "../app-files/records";
import type { RefOf } from "../app-files/refs";
import { refusal } from "../database/answers";
import { type AppRef, appItself } from "../database/records";
import { type AskingStep, writeOf } from "../executions/ask";
import type { HandlerRef } from "../handlers";
import { noteViewRead, startedBy, type ViewReadOf } from "../views/reads";
import { piecesWhile } from "../while-allowed";
import type { PlaceNeed } from "./approved";
import { changesOf, sinceNow } from "./changes";
import { countRead, IN_A_NAME } from "./counts";
import { canSee, peopleOf } from "./people";
import { listItems, packed, readPage, readsItem, shownIn, unpacked } from "./read";
import { type AppPlace, type BoundPlace, HOLDS, type ItemKind, placeFor, placesNow } from "./readable";
import { searchPlaces } from "./search";
import { channelsOfView, isOfView, type LentView, type ViewAsked, viewNotLent, viewOf } from "./view";

export interface AppPlacesDeps extends SearchDeps {
  db: Database;
  blobs: ArtifactDeps["blobs"];
  pubsub?: ArtifactDeps["pubsub"];
  rateLimiter: RateLimiter;
  now?: () => Date;
}
export interface PlacesAsking {
  /** The places that the Version whose code asks declares. */
  places: readonly PlaceNeed[];
  /** Whether it asks people for a Lent view. */
  asksViews: boolean;
  /** Who is behind the call, and what of the app's code asks. */
  caller: AppCaller;
  called: { kind: AppCallKind; name: string };
  handling?: HandlerRef;
  readOnly: boolean;
  step?: AskingStep;
  /** What stands for a file on the page that asks. Null: no person's page does. */
  refTo?: (of: RefOf) => string | null;
  /** Fires once the call that asks is over. */
  over?: AbortSignal;
}

const LISTS = { messages: "message", tasks: "task", files: "file", pages: "page" } as const satisfies Record<
  string,
  ItemKind
>;
/** What a list is of, as a person reads what was read in their name, and as a refusal names it. */
const PLACES = { message: "channel", task: "tasks", file: "files", page: "wiki" } as const satisfies Record<
  ItemKind,
  ViewReadOf["kind"]
>;
const ASKED = { ...PLACES, message: "channels" } as const satisfies Record<ItemKind, ViewAsked>;
const ONE_FILE = { kind: "files", items: 1 } as const;
const channelOf = (place: AppPlace) => (place.kind === "view" ? (place.channelId ?? "") : "");
const needName = z.string().max(100);
const listName = z.enum(["messages", "tasks", "files", "pages"]);
const cursor = z.string().max(1000);
/** Where a read is made: in a place the app was given, by its Need, or in the name of a person, in a channel of theirs. */
const where = {
  need: needName.optional(),
  as: z.string().max(200).optional(),
  channel: z.string().max(100).optional(),
};
const ASKS = {
  list: z.object({
    ...where,
    what: listName,
    after: cursor.optional(),
    limit: z.number().int().min(1).max(APP_READ_ITEMS).optional(),
  }),
  changes: z.object({ need: needName, what: listName, since: cursor }),
  read: z.object({ ...where, file: z.string() }),
  whole: z.object({ ...where, file: z.string() }),
  copy: z.object({ ...where, file: z.string(), to: z.string(), nth: z.number().int().min(0).optional() }),
  show: z.object({ ...where, files: z.array(z.string()).max(APP_READ_ITEMS) }),
  page: z.object({ ...where, page: z.string() }),
  search: z.object({
    as: where.as,
    text: z.string().max(1000),
    limit: z.number().int().min(1).max(APP_SEARCH_FOUND).optional(),
  }),
  channels: z.object({
    as: z.string().max(200),
    after: cursor.optional(),
    limit: z.number().int().min(1).max(APP_READ_ITEMS).optional(),
  }),
  lent: z.object({ person: z.string().max(200) }),
  people: z.object({}),
  "can-see": z.object({
    person: z.string().max(200),
    thing: z.union([
      z.strictObject({ need: needName }),
      z.strictObject({ file: z.string() }),
      z.strictObject({ page: z.string() }),
      z.strictObject({ task: z.string() }),
    ]),
  }),
};
type What = keyof typeof ASKS;
const ASK_BYTES = 16 * 1024;
/** On an answer that says what is wrong with what was asked, as `ctx.files` has it. */
const OURS = "x-file-error";
const isId = (given: string) => z.uuid().safeParse(given).success;

/** One for each call. Null: this is no path of `ctx.needs` or `ctx.workspace`. */
export function answerPlaces(deps: AppPlacesDeps, files: AppFileDeps, asks: AppRef, asking: PlacesAsking) {
  const { db } = deps;
  // What a test reads is what the app may: only where it keeps a copy is its own (ADR 0412 §6).
  const app = appItself(asks);
  const now = () => deps.now?.() ?? new Date();
  /** The place, once this read of it was counted. A Need the running Version doesn't have is bound to nothing. */
  const placed = async (name: string): Promise<BoundPlace> => {
    const declared = asking.places.find((one) => one.need === name);
    if (!declared) throw refusal("not_bound", { what: name });
    const place = await placeFor(db, app, declared);
    if (!place.reads) throw new NotTaken(`the app only posts in ${name}: read: "from_now" in its Need asks to read it`);
    await countRead(deps, app, name);
    return place;
  };
  const lentBy = (person: string): Promise<LentView | null> =>
    asking.asksViews ? viewOf(db, app, asking.caller, person) : Promise.resolve(null);
  /** The view of a person who lends it to this call, once this read was counted. */
  const viewed = async (person: string, what: ViewAsked): Promise<LentView> => {
    if (!asking.asksViews) throw new NotTaken("the app asks nobody for what they see: its definition has no lentView");
    const view = await lentBy(person);
    if (!view) throw viewNotLent(what);
    await countRead(deps, app, IN_A_NAME);
    return view;
  };
  type Where = { need?: string; as?: string; channel?: string };
  /** Where a read is made, whichever way it was named. */
  const at = async ({ need, as: person, channel }: Where, kind: ItemKind): Promise<AppPlace> => {
    if (person === undefined) {
      if (need === undefined) throw new NotTaken("a read names a Need, or a person");
      return placed(need);
    }
    if (kind === "message" && !isId(channel ?? "")) throw new NotTaken("channel is the id of a channel");
    const view = await viewed(person, ASKED[kind]);
    const place = { kind: "view" as const, view, channelId: kind === "message" ? (channel as string) : null };
    // One the person isn't in, or not any more, is to the app as one that isn't there.
    if (kind === "message" && !(await isOfView(db, app, place))) throw refusal("not_bound", { what: "channel" });
    return place;
  };
  /** Has the person read what this gave of theirs. Nothing of a place that is the app's own. */
  const note = (place: AppPlace, of: ViewReadOf | readonly ViewReadOf[]) =>
    place.kind === "view"
      ? noteViewRead(db, app, [place.view.person], startedBy(asking), [of].flat(), now())
      : Promise.resolve();
  /** Its view may have been taken back meanwhile, and a read of a place that isn't bound any more says so. */
  const lostOf = (place: AppPlace) =>
    place.kind === "view" ? viewNotLent("files") : refusal("not_bound", { what: place.need });
  const kindIn = (place: AppPlace, list: keyof typeof LISTS): ItemKind => {
    const kind = LISTS[list];
    if (place.kind === "view") return kind;
    // A channel's files are read off its messages.
    if (!HOLDS[place.kind].includes(kind) || (place.kind === "channel" && kind === "file"))
      throw new NotTaken(`${place.need} has no ${list}`);
    return kind;
  };
  const fileIn = async (place: AppPlace, id: string) => {
    const reads = isId(id) && HOLDS[place.kind].includes("file") && (await readsItem(db, app, place, "file", id));
    const file = reads ? await fileForApp(deps, app.orgId, id) : null;
    if (!file) throw new NoSuchFile(id);
    return { ...file, size: "stored" in file ? file.stored.size : file.body.byteLength };
  };
  /** Its bytes, for as long as the app may read it and the call that asked goes on (ADR 0401 §3). */
  async function* bytesIn(place: AppPlace, id: string, file: Awaited<ReturnType<typeof fileIn>>) {
    const refused = async () => ((await readsItem(db, app, place, "file", id)) ? null : lostOf(place));
    for await (const piece of piecesWhile(refused, "stored" in file ? bytesOf(deps, file.stored) : [file.body])) {
      asking.over?.throwIfAborted();
      yield piece;
    }
    asking.over?.throwIfAborted();
  }

  const answers: { [W in What]: (asked: z.infer<(typeof ASKS)[W]>, whole: AnswerWhole) => Promise<Response> } = {
    async list({ what, after, limit, ...where }, whole) {
      const place = await at(where, LISTS[what]);
      const kind = kindIn(place, what);
      return whole(async () => {
        // Of a view there is no list of what changed: its messages are heard, and the rest is read again.
        const { items, ...page } = await listItems(db, app, place, kind, { after, limit }, async () =>
          place.kind === "view" ? "" : sinceNow(db, place, kind),
        );
        await note(place, { kind: PLACES[kind], place: channelOf(place), items: items.length });
        if (place.kind === "view") return JSON.stringify({ [what]: items, next: page.next });
        return JSON.stringify({ [what]: items, ...page });
      });
    },
    async changes({ need, what, since }, whole) {
      const place = await placed(need);
      const kind = kindIn(place, what);
      return whole(async () => JSON.stringify(await changesOf(db, app, place, kind, since)));
    },
    async read({ file: id, ...where }) {
      const place = await at(where, "file");
      const file = await fileIn(place, id);
      await note(place, ONE_FILE);
      const headers = {
        "content-type": "application/octet-stream",
        "x-file-whole": String(file.size <= APP_FILE_WHOLE_BYTES),
      };
      return new Response(await streamOf(bytesIn(place, id, file)), { headers });
    },
    async whole() {
      throw refusal("message_too_large", { what: `at most ${formatBytes(APP_FILE_WHOLE_BYTES)} are read at once` });
    },
    async copy({ file: id, to, nth, ...where }) {
      if (asking.readOnly) throw refusal("read_only");
      const path = weighPath(to);
      // Without it a write couldn't be told from the same one on a later try.
      if (asking.step && nth === undefined) throw new NotTaken("a Step's write says which time it is");
      const once = asking.step && writeOf(asking.step, ["places", "copy", path], nth ?? 0);
      const before = await doneBefore(files, once);
      if (before !== null) return new Response(before);
      const place = await at(where, "file");
      const file = await fileIn(place, id);
      await note(place, ONE_FILE);
      const written = { path, size: file.size, type: file.type, most: APP_FILE_BYTES };
      const kept = await writeWhole(files, asks, written, bytesIn(place, id, file), once);
      return new Response("before" in kept ? kept.before : JSON.stringify(kept));
    },
    async show({ files: ids, ...where }, whole) {
      const place = await at(where, "file");
      if (!HOLDS[place.kind].includes("file")) throw new NotTaken(`${where.need} has no files`);
      const refOf = (file: string) =>
        asking.refTo?.(place.kind === "view" ? { as: place.view.person, file } : { need: place.need, file }) ?? null;
      return whole(async () => {
        const there = await shownIn(db, app, place, ids.filter(isId));
        const shown = ids.map((id) => {
          const facts = there.get(id);
          return facts ? { ref: refOf(id), ...facts } : null;
        });
        await note(place, { kind: "files", items: shown.filter((one) => one !== null).length });
        return JSON.stringify(shown);
      });
    },
    async page({ page, ...where }, whole) {
      const place = await at(where, "page");
      if (!HOLDS[place.kind].includes("page")) throw new NotTaken(`${where.need} has no pages`);
      return whole(async () => {
        const found = isId(page) ? await readPage(db, app, place, page) : null;
        await note(place, { kind: "wiki", items: found ? 1 : 0 });
        return JSON.stringify(found);
      });
    },
    async channels({ as: person, after, limit = APP_READ_ITEMS }, whole) {
      const view = await viewed(person, "channels");
      const from = after === undefined ? undefined : unpacked(after, z.tuple([z.uuid()]), "after")[0];
      return whole(async () => {
        const found = await channelsOfView(db, app, view, { after: from, limit: limit + 1 });
        const channels = found.slice(0, limit);
        await noteViewRead(
          db,
          app,
          [view.person],
          startedBy(asking),
          [{ kind: "channel", items: channels.length }],
          now(),
        );
        const last = found.length > limit ? channels.at(-1) : undefined;
        return JSON.stringify({ channels, next: last ? packed([last.id]) : null });
      });
    },
    async lent({ person }) {
      await countRead(deps, app, IN_A_NAME);
      return Response.json((await lentBy(person)) !== null);
    },
    async search({ as: person, ...asked }, whole) {
      if (person !== undefined) {
        const place = { kind: "view" as const, view: await viewed(person, "workspace"), channelId: null };
        return whole(async () => {
          const found = await searchPlaces(deps, app, [place], asked);
          const read = new Map<string, ViewReadOf>();
          for (const one of found) {
            const [kind, of = ""] = [PLACES[one.kind], one.channel?.id];
            read.set(`${kind} ${of}`, { kind, place: of, items: (read.get(`${kind} ${of}`)?.items ?? 0) + 1 });
          }
          await note(place, [...read.values()]);
          return JSON.stringify(found);
        });
      }
      await countRead(deps, app, "");
      const places = await placesNow(db, app, asking.places);
      return whole(async () => JSON.stringify(await searchPlaces(deps, app, places, asked)));
    },
    async people(_, whole) {
      await countRead(deps, app, "");
      return whole(async () => JSON.stringify(await peopleOf(db, app)));
    },
    async "can-see"({ person, thing }) {
      if ("need" in thing) {
        const place = await placed(thing.need);
        return Response.json(await canSee(db, app, [place], person, { place }));
      }
      await countRead(deps, app, "");
      const [kind, id] =
        "file" in thing
          ? (["file", thing.file] as const)
          : "page" in thing
            ? (["page", thing.page] as const)
            : (["task", thing.task] as const);
      if (!isId(id)) return Response.json(false);
      const places = await placesNow(db, app, asking.places);
      return Response.json(await canSee(db, app, places, person, { kind, id }));
    },
  };

  return async (what: string, request: Request, whole: AnswerWhole): Promise<Response | null> => {
    if (!Object.hasOwn(ASKS, what)) return null;
    try {
      const body = await readCapped(new Response(request.body), ASK_BYTES);
      if (!body) throw refusal("message_too_large");
      const asked = ASKS[what as What].safeParse(jsonIn(body));
      if (!asked.success) {
        const [issue] = asked.error.issues;
        throw new NotTaken(`${issue?.path.join(".") || "what was asked"}: ${issue?.message}`);
      }
      return await answers[what as What](asked.data as never, whole);
    } catch (error) {
      if (error instanceof NotTaken)
        return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
      if (error instanceof NoSuchFile)
        return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
      throw error;
    }
  };
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
