/** `ctx.needs` and `ctx.workspace` as the server answers them (ADR 0409 §6; `packages/app/src/places.ts` asks). */
import {
  type AnswerWhole,
  APP_FILE_BYTES,
  APP_FILE_WHOLE_BYTES,
  APP_READ_ITEMS,
  APP_SEARCH_FOUND,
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
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { type AskingStep, writeOf } from "../executions/ask";
import { piecesWhile } from "../while-allowed";
import type { PlaceNeed } from "./approved";
import { changesOf, sinceNow } from "./changes";
import { countRead } from "./counts";
import { canSee, peopleOf } from "./people";
import { listItems, readPage, readsItem, shownIn } from "./read";
import { AS_ITSELF, type BoundPlace, HOLDS, type ItemKind, placeFor, placesNow } from "./readable";
import { searchPlaces } from "./search";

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
const needName = z.string().max(100);
const listName = z.enum(["messages", "tasks", "files", "pages"]);
const cursor = z.string().max(1000);
const ASKS = {
  list: z.object({
    need: needName,
    what: listName,
    after: cursor.optional(),
    limit: z.number().int().min(1).max(APP_READ_ITEMS).optional(),
  }),
  changes: z.object({ need: needName, what: listName, since: cursor }),
  read: z.object({ need: needName, file: z.string() }),
  whole: z.object({ need: needName, file: z.string() }),
  copy: z.object({ need: needName, file: z.string(), to: z.string(), nth: z.number().int().min(0).optional() }),
  show: z.object({ need: needName, files: z.array(z.string()).max(APP_READ_ITEMS) }),
  page: z.object({ need: needName, page: z.string() }),
  search: z.object({ text: z.string().max(1000), limit: z.number().int().min(1).max(APP_SEARCH_FOUND).optional() }),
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
export function answerPlaces(deps: AppPlacesDeps, files: AppFileDeps, app: AppRef, asking: PlacesAsking) {
  const { db } = deps;
  const as = AS_ITSELF;
  /** The place, once this read of it was counted. A Need the running Version doesn't have is bound to nothing. */
  const placed = async (name: string): Promise<BoundPlace> => {
    const declared = asking.places.find((one) => one.need === name);
    if (!declared) throw refusal("not_bound", { what: name });
    const place = await placeFor(db, app, as, declared);
    if (!place.reads) throw new NotTaken(`the app only posts in ${name}: read: "from_now" in its Need asks to read it`);
    await countRead(deps, app, name);
    return place;
  };
  const kindIn = (place: BoundPlace, list: keyof typeof LISTS): ItemKind => {
    const kind = LISTS[list];
    // A channel's files are read off its messages.
    if (!HOLDS[place.kind].includes(kind) || (place.kind === "channel" && kind === "file"))
      throw new NotTaken(`${place.need} has no ${list}`);
    return kind;
  };
  const fileIn = async (place: BoundPlace, id: string) => {
    const reads = isId(id) && HOLDS[place.kind].includes("file") && (await readsItem(db, app, place, "file", id));
    const file = reads ? await fileForApp(deps, app.orgId, id) : null;
    if (!file) throw new NoSuchFile(id);
    return { ...file, size: "stored" in file ? file.stored.size : file.body.byteLength };
  };
  /** Its bytes, for as long as the app may read it and the call that asked goes on (ADR 0401 §3). */
  async function* bytesIn(place: BoundPlace, id: string, file: Awaited<ReturnType<typeof fileIn>>) {
    const refused = async () =>
      (await readsItem(db, app, place, "file", id)) ? null : refusal("not_bound", { what: place.need });
    for await (const piece of piecesWhile(refused, "stored" in file ? bytesOf(deps, file.stored) : [file.body])) {
      asking.over?.throwIfAborted();
      yield piece;
    }
    asking.over?.throwIfAborted();
  }

  const answers: { [W in What]: (asked: z.infer<(typeof ASKS)[W]>, whole: AnswerWhole) => Promise<Response> } = {
    async list({ need, what, after, limit }, whole) {
      const place = await placed(need);
      const kind = kindIn(place, what);
      return whole(async () => {
        const { items, ...page } = await listItems(db, app, place, kind, { after, limit }, () =>
          sinceNow(db, place, kind),
        );
        return JSON.stringify({ [what]: items, ...page });
      });
    },
    async changes({ need, what, since }, whole) {
      const place = await placed(need);
      const kind = kindIn(place, what);
      return whole(async () => JSON.stringify(await changesOf(db, app, place, kind, since)));
    },
    async read({ need, file: id }) {
      const place = await placed(need);
      const file = await fileIn(place, id);
      const headers = {
        "content-type": "application/octet-stream",
        "x-file-whole": String(file.size <= APP_FILE_WHOLE_BYTES),
      };
      return new Response(await streamOf(bytesIn(place, id, file)), { headers });
    },
    async whole() {
      throw refusal("message_too_large", { what: `at most ${formatBytes(APP_FILE_WHOLE_BYTES)} are read at once` });
    },
    async copy({ need, file: id, to, nth }) {
      if (asking.readOnly) throw refusal("read_only");
      const path = weighPath(to);
      // Without it a write couldn't be told from the same one on a later try.
      if (asking.step && nth === undefined) throw new NotTaken("a Step's write says which time it is");
      const once = asking.step && writeOf(asking.step, ["places", "copy", path], nth ?? 0);
      const before = await doneBefore(files, once);
      if (before !== null) return new Response(before);
      const place = await placed(need);
      const file = await fileIn(place, id);
      const written = { path, size: file.size, type: file.type, most: APP_FILE_BYTES };
      const kept = await writeWhole(files, app, written, bytesIn(place, id, file), once);
      return new Response("before" in kept ? kept.before : JSON.stringify(kept));
    },
    async show({ need, files: ids }, whole) {
      const place = await placed(need);
      if (!HOLDS[place.kind].includes("file")) throw new NotTaken(`${need} has no files`);
      return whole(async () => {
        const there = await shownIn(db, app, place, ids.filter(isId));
        const shown = ids.map((id) => {
          const facts = there.get(id);
          return facts ? { ref: asking.refTo?.({ need: place.need, file: id }) ?? null, ...facts } : null;
        });
        return JSON.stringify(shown);
      });
    },
    async page({ need, page }, whole) {
      const place = await placed(need);
      if (place.kind !== "wiki") throw new NotTaken(`${need} has no pages`);
      return whole(async () => JSON.stringify(isId(page) ? await readPage(db, app, place, page) : null));
    },
    async search(asked, whole) {
      await countRead(deps, app, "");
      const places = await placesNow(db, app, as, asking.places);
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
      const places = await placesNow(db, app, as, asking.places);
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
