/** `ctx.makes.files`, `pages` and `tasks` as the server answers them (ADR 0409 §9; `packages/app/src/makes.ts` asks). */
import type { AnswerWhole } from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import { ConflictError, ValidationError } from "../../errors";
import { PRIORITIES, STATUSES } from "../../issues";
import { AUDIENCE_MAX } from "../../task-access";
import { WIKI_LIMITS } from "../../wiki";
import type { AccountsAsking } from "../accounts/service";
import { NoSuchFile, NotTaken, nameOf, weighPath } from "../app-files/path";
import { isKept, nth } from "../asked";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { writeOf } from "../executions/ask";
import type { AppPlacesDeps, PlacesAsking } from "../places/ask";
import { fitWords, type SaidDeps } from "../said";
import { recordedMakes } from "../tests/records";
import type { MakesAsk } from "./approved";
import { deleteFile, makeFile, updateFile } from "./files";
import { deletePage, makePage, updatePage } from "./pages";
import { settleNew } from "./settle";
import { type Making, NoSuchMade } from "./state";
import { deleteTask, makeTask, updateTask } from "./tasks";

const text = (most: number) =>
  z
    .string()
    .max(most, `at most ${most} characters`)
    .refine(isKept, { message: "it holds a character that no text has" });
const title = (most: number) => text(most).trim().min(1, "it says nothing");
/** Built at the first ask: its limits are of modules that load in a cycle with this one. */
let built: ReturnType<typeof buildAsks> | undefined;
const asksOf = () => {
  built ??= buildAsks();
  return built;
};
function buildAsks() {
  const id = z.string().max(100);
  const file = { file: z.string(), name: title(200).optional() };
  const page = {
    title: title(WIKI_LIMITS.title),
    text: text(WIKI_LIMITS.body),
    tags: z.array(text(40)).max(WIKI_LIMITS.tags).optional(),
  };
  const task = {
    title: title(300),
    description: text(50_000).optional(),
    for: id.nullable().optional(),
    due: z.iso.date("a day is written as 2027-01-31").nullable().optional(),
    priority: z.enum(PRIORITIES).optional(),
    labels: z.array(text(40)).max(20).optional(),
  };
  const sharedWith = z.array(id).max(AUDIENCE_MAX, `at most ${AUDIENCE_MAX} people`).optional();
  return {
    "files-create": z.object({ nth, ...file, sharedWith }),
    "files-update": z.object({ nth, id, ...file }),
    "files-delete": z.object({ nth, id }),
    "pages-create": z.object({ nth, ...page, folder: text(WIKI_LIMITS.folder).optional(), sharedWith }),
    "pages-update": z.object({ nth, id, ...page }).partial({ title: true, text: true }),
    "pages-delete": z.object({ nth, id }),
    "tasks-create": z
      .object({ nth, ...task, in: z.string().max(100).optional(), sharedWith })
      .refine(
        (asked) => asked.for || asked.in,
        "a task is for a person of the app's audience, or in a channel it posts in",
      )
      .refine((asked) => !(asked.in && asked.sharedWith), "whoever reads its channel sees it: it takes no sharedWith"),
    "tasks-update": z.object({ nth, id, ...task, status: z.enum(STATUSES).optional() }).partial({ title: true }),
    "tasks-delete": z.object({ nth, id }),
  };
}
type Asks = ReturnType<typeof buildAsks>;
type What = keyof Asks;
/** What a page says, written as JSON, whichever letters it has. */
const ASK_BYTES = 2 * 1024 * 1024;
/** On an answer that says what is wrong with what was asked, as `ctx.files` has it. */
const OURS = "x-file-error";
const isId = (given: string) => z.uuid().safeParse(given).success;

export interface MakesAsking {
  /** What the Version whose code asks makes in the workspace, as it declares. */
  makes: readonly MakesAsk[];
}

const MAKING = { makeFile, updateFile, deleteFile, makePage, updatePage, deletePage, makeTask, updateTask, deleteTask };

/** One for each call. Null: this is no path of what an app makes. */
export function answerMakes(
  deps: AppPlacesDeps & SaidDeps,
  app: AppRef,
  asking: PlacesAsking & AccountsAsking & MakesAsking,
): (what: string, request: Request, whole: AnswerWhole) => Promise<Response | null> {
  // What a test makes is written down, and is in no list of the workspace's (ADR 0412 §6).
  const making = app.test ? recordedMakes : MAKING;
  const settle = async (id: string) => {
    if (!app.test) await settleNew(deps, app, id);
  };
  /** Every text of what is asked with no secret of the app's accounts in it. */
  const fit = async <T extends object>(asked: T): Promise<T> => {
    const words = Object.entries(asked).flatMap(([key, value]) =>
      SAID.has(key) ? [value].flat().filter((one) => typeof one === "string") : [],
    );
    const clean = await fitWords(deps, app, asking, words);
    // What may hold a secret of the workspace's is written nowhere.
    if (clean.includes(undefined)) throw refusal("unreachable", { reason: "server", retryable: true });
    const next = () => clean.shift() as string;
    return Object.fromEntries(
      Object.entries(asked).map(([key, value]) => {
        if (!SAID.has(key)) return [key, value];
        if (Array.isArray(value)) return [key, value.map(next)];
        return [key, typeof value === "string" ? next() : value];
      }),
    ) as T;
  };
  /** The path of a file the app keeps. Its own name is the file's in the Drive, unless it is given another. */
  const fileOf = async (given: { file: string; name?: string }) => {
    const path = weighPath(given.file);
    const [name] = given.name ? [] : await fitWords(deps, app, asking, [nameOf(path)]);
    if (!given.name && name !== nameOf(path)) throw new NotTaken("the file's name holds a secret of the app's");
    return path;
  };
  return async (what, request, whole) => {
    const asks = asksOf();
    if (!Object.hasOwn(asks, what)) return null;
    try {
      if (asking.readOnly) throw refusal("read_only");
      const body = await readCapped(new Response(request.body), ASK_BYTES);
      if (!body) throw refusal("message_too_large");
      const kind = what.split("-")[0] as MakesAsk["what"];
      if (!asking.makes.some((one) => one.what === kind))
        throw new NotTaken(`the app declares no ${kind} that it makes: makes: { ${kind}: { label } } asks to`);
      const asked = taken<z.infer<Asks[What]>>(asks[what as What].safeParse(jsonIn(body)));
      const as = <W extends What>(_what: W) => asked as z.infer<Asks[W]>;
      // Without it a write couldn't be told from the same one on a later try.
      if (asking.step && asked.nth === undefined) throw new NotTaken("a Step's write says which time it is");
      const target = "id" in asked ? asked.id : null;
      if (target !== null && !isId(target)) throw new NoSuchMade(kind, target);
      const once = asking.step && writeOf(asking.step, ["makes", what, ...(target ? [target] : [])], asked.nth ?? 0);
      const now = () => deps.now?.() ?? new Date();
      const how: Making = { once, over: asking.over, by: asking.caller.person?.id, now };
      const its = target ?? "";
      const acts: Record<What, () => Promise<unknown>> = {
        "files-create": async () => {
          const given = await fit(as("files-create"));
          return making.makeFile(deps, app, { ...given, file: await fileOf(given) }, how);
        },
        "files-update": async () => {
          const given = await fit(as("files-update"));
          return making.updateFile(deps, app, its, { ...given, file: weighPath(given.file) }, how);
        },
        "files-delete": () => making.deleteFile(deps, app, its, how),
        "pages-create": async () => making.makePage(deps, app, await fit(as("pages-create")), how),
        "pages-update": async () => making.updatePage(deps, app, its, await fit(as("pages-update")), how),
        "pages-delete": () => making.deletePage(deps, app, its, how),
        "tasks-create": async () => {
          const given = as("tasks-create");
          const place = given.in === undefined ? undefined : asking.places.find(({ need }) => need === given.in);
          if (given.in !== undefined && !place) throw refusal("not_bound", { what: given.in });
          if (place && !place.posts)
            throw new NotTaken(`the app doesn't post in ${given.in}: post: true in its Need asks to`);
          return making.makeTask(deps, app, { ...(await fit(given)), place }, how);
        },
        "tasks-update": async () => {
          await making.updateTask(deps, app, its, await fit(as("tasks-update")), how);
          await settle(its);
        },
        "tasks-delete": () => making.deleteTask(deps, app, its, how),
      };
      const act = acts[what as What];
      if (target === null)
        return await whole(async () => {
          const answer = (await act()) as string;
          await settle((JSON.parse(answer) as { id: string }).id);
          return answer;
        });
      await act();
      return Response.json(null);
    } catch (error) {
      // The wiki and the tasks say what is wrong with a title or a folder themselves.
      const isTheirs = error instanceof ValidationError || error instanceof ConflictError;
      if (isTheirs || error instanceof NotTaken || error instanceof NoSuchMade)
        return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
      if (error instanceof NoSuchFile)
        return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
      throw error;
    }
  };
}
/** What of an ask is a text that people read. */
const SAID = new Set(["title", "text", "description", "name", "folder", "tags", "labels"]);

function taken<T>(parsed: z.ZodSafeParseResult<T>): T {
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new NotTaken(`${issue?.path.join(".") || "what was asked"}: ${issue?.message}`);
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
