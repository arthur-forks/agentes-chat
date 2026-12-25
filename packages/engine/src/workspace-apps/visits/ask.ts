/** `ctx.needs.<browser>.open` and what an open Visit does, as the server answers it (ADR 0411 §3; `packages/app/src/visits.ts` asks). */
import {
  type AnswerWhole,
  APP_VISIT_ATTRIBUTES,
  APP_VISIT_ELEMENT_MAX_MS,
  APP_VISIT_PROFILE_KEY_CHARS,
  APP_VISIT_TEXT_CHARS,
  APP_VISIT_URL_CHARS,
  AppRefusal,
  isOfServer,
  readVisitCommand,
  readVisitTarget,
  type VisitCommand,
  type VisitFileCommand,
  type VisitTarget,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import type { schema } from "@agenteschat/db";
import { z } from "zod";
import { NoSuchFile, NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import type { AskingStep } from "../executions/ask";
import { weighDoing } from "../hand-offs/give";
import type { PlaceNeed } from "../places/approved";
import { fitWords, type SaidDeps } from "../said";
import type { AppVisits, VisitAsking, VisitOptions } from "./service";

interface Asked extends VisitOptions {
  need: string;
  handle: string;
  visit: string;
  command: unknown;
  target: unknown;
  field: string;
  verb: VisitFileCommand["verb"];
  from: unknown;
  timeoutMs: unknown;
  path?: string;
  nth: number;
  to: string;
  doing: string;
}
const A_KEY = `a browser profile is named by a text of 1 to ${APP_VISIT_PROFILE_KEY_CHARS} characters, such as a client's id`;
const need = z.string().max(100);
const id = z.string().max(100);
const ASKS = {
  open: z.object({
    need,
    profile: z.string().min(1).max(APP_VISIT_PROFILE_KEY_CHARS).optional(),
    account: id.optional(),
    key: z.string().optional(),
    person: id.optional(),
  }),
  resume: z.object({ need, handle: id }),
  do: z.object({ visit: id, command: z.unknown() }),
  secret: z.object({ visit: id, target: z.unknown(), field: id }),
  file: z.object({
    ...{ visit: id, verb: z.enum(["screenshot", "pdf", "download"]), path: z.string().optional() },
    ...{ from: z.unknown().optional(), timeoutMs: z.unknown().optional(), nth: z.number().int().min(0) },
  }),
  upload: z.object({ visit: id, target: z.unknown(), path: z.string() }),
  forget: z.object({ key: z.string().min(1).max(APP_VISIT_PROFILE_KEY_CHARS) }),
  keep: z.object({ visit: id }),
  close: z.object({ visit: id }),
  hand: z.object({ visit: id, to: need, doing: z.string(), nth: z.number().int().min(0) }),
};
type What = keyof typeof ASKS;
/** The longest text to fill in, written as JSON, whichever letters it has. */
const ASK_BYTES = 6 * APP_VISIT_TEXT_CHARS + 64 * 1024;
/** On an answer that says what is wrong with what was asked, as `ctx.files` has it. */
const OURS = "x-file-error";

export type VisitLine = schema.WorkspaceAppVisitLine;

export interface VisitsAsking extends Omit<VisitAsking, "step" | "endsAt"> {
  readOnly: boolean;
  step?: AskingStep;
  endsAt?: number;
  /** The channels the Version declares, and the people, who may be asked to come to a page. */
  places: readonly PlaceNeed[];
  toCome: readonly string[];
  /** Hears each command it asked for, once it is over. */
  did?: (line: VisitLine) => void;
}

const said = (target: VisitTarget) =>
  typeof target === "string" ? target : `${target.role} ${JSON.stringify(target.name)}`;
/** What the log says a command was done on: an element, or the host it went to, whose address may carry a client's name. */
function onWhat(command: VisitCommand): string | undefined {
  const from = command.verb === "download" ? command.from : command.verb === "goto" ? command : null;
  if (from && typeof from !== "string" && "url" in from)
    return URL.canParse(from.url) ? new URL(from.url).host || undefined : undefined;
  const target = from ?? ("target" in command ? command.target : undefined);
  return target && said(target);
}
/** What a selector or a field that can't be used is told as, for the code that names it. */
const NOT_TAKEN: Record<string, string> = {
  selector: "is no CSS selector",
  not_a_field: "is no field that takes a text",
  not_a_list: "is no list to choose from",
  not_a_file_field: "is no field that takes a file",
};

const HAND_TAKES = "handTo takes the name of a Need, and { doing }: what the person is to do there";
const A_TARGET = 'a target is a CSS selector, or { role: "button", name: "Its exact name" }';
/** What a command takes, for one that was given something else. */
function howOf(command: unknown): string {
  const verb = typeof command === "object" && command !== null && "verb" in command ? String(command.verb) : "";
  if (verb === "goto") return `goto takes an https address, of at most ${APP_VISIT_URL_CHARS} characters`;
  if (verb === "press")
    return 'press takes one key, such as "Enter", "Tab", "a" or "Control+a", and none that copies or pastes';
  if (verb === "waitFor")
    return `waitFor takes a timeout of at most ${APP_VISIT_ELEMENT_MAX_MS / 60_000} minutes, and ${A_TARGET}`;
  if (verb === "fill") return `fill takes a text of at most ${APP_VISIT_TEXT_CHARS} characters, and ${A_TARGET}`;
  if (verb === "all") return `all takes at most ${APP_VISIT_ATTRIBUTES} names of attributes, and ${A_TARGET}`;
  if (verb === "download")
    return `download takes what to press, or { url }, and a timeout of at most ${APP_VISIT_ELEMENT_MAX_MS / 60_000} minutes; ${A_TARGET}`;
  return A_TARGET;
}

/** Null: this is no path of a Visit's. */
export async function answerVisits(
  { visits, accounts }: { visits: AppVisits | null | undefined } & SaidDeps,
  app: AppRef,
  asking: VisitsAsking,
  what: string,
  request: Request,
  whole: AnswerWhole,
): Promise<Response | null> {
  if (!Object.hasOwn(ASKS, what)) return null;
  try {
    if (asking.readOnly) throw refusal("read_only");
    if (!visits) throw refusal("unreachable", { reason: "server", retryable: true });
    if (what === "forget") {
      const asked = ASKS.forget.safeParse(await request.json().catch(() => null));
      if (!asked.success) throw new NotTaken(A_KEY);
      await visits.deleteProfile(app, asked.data.key);
      return Response.json(null);
    }
    const { step, endsAt } = asking;
    // It may be done again, and it ends with its Step: nothing else closes the browser.
    if (!step || endsAt === undefined) throw new NotTaken("a browser is opened in a Step of a Durable function");
    const body = await readCapped(new Response(request.body), ASK_BYTES);
    if (!body) throw refusal("message_too_large");
    const parsed = ASKS[what as What].safeParse(jsonIn(body));
    if (!parsed.success)
      throw new NotTaken(
        parsed.error.issues.some(({ path }) => path[0] === "profile")
          ? A_KEY
          : what === "hand"
            ? HAND_TAKES
            : "that is no Visit of this app's",
      );
    const asked = parsed.data as Asked;
    const of = { ...asking, step, endsAt };
    const at = Date.now();
    /** Does it, and writes its line for the execution's log. */
    const noted = async <T>(verb: string, target: string | undefined, does: () => Promise<T>): Promise<T> => {
      const did = (error?: string) => {
        const line = { at: new Date(at).toISOString(), ms: Date.now() - at, verb };
        asking.did?.({ ...line, ...(target ? { target } : {}), ...(error ? { error } : {}) });
      };
      try {
        const answer = await does();
        did();
        return answer;
      } catch (error) {
        did(error instanceof AppRefusal ? error.failure.code : "failed");
        throw error;
      }
    };
    if (what === "open")
      return Response.json({ visit: await noted(what, asked.need, () => visits.open(app, of, asked.need, asked)) });
    if (what === "resume") {
      const visit = await noted(what, asked.need, () => visits.resume(app, of, asked.need, asked.handle));
      return Response.json({ visit });
    }
    if (what === "keep" || what === "close") {
      await noted(what, undefined, () => visits[what](app, of, asked.visit));
      return Response.json(null);
    }
    if (what === "hand") {
      const { visit, to, doing, nth } = asked;
      const place = asking.places.find((one) => one.need === to);
      if (!place && !asking.toCome.includes(to)) throw refusal("not_bound", { what: to });
      if (place && !place.posts)
        throw new NotTaken(`the app doesn't post in ${to}: post: true in its Need lets a card go there`);
      // What may hold a secret of the workspace's is told to nobody.
      const [fit] = await fitWords({ accounts }, app, asking, [weighDoing(doing)]);
      if (fit === undefined) throw refusal("unreachable", { reason: "server", retryable: true });
      const whom = place ? { place } : { person: to };
      const gives = () => visits.handTo(app, of, visit, { to: whom, doing: weighDoing(fit), nth });
      return new Response(await noted("handTo", to, gives));
    }
    /** A selector or a field that can't be used is told to the code that names it as its own mistake. */
    const taken = async <T>(target: string, does: () => Promise<T>): Promise<T> => {
      try {
        return await does();
      } catch (error) {
        if (!(error instanceof AppRefusal && error.failure.code === "invalid_input")) throw error;
        const { what = target, reason = "" } = error.failure;
        throw new NotTaken(`${what} ${NOT_TAKEN[reason] ?? "can't be used"}`);
      }
    };
    if (what === "secret") {
      const target = readVisitTarget(asked.target);
      if (target === null) throw new NotTaken(A_TARGET);
      const { visit, field } = asked;
      const types = () => visits.fillSecret(app, of, visit, target, field);
      await taken(said(target), () => noted("fillSecret", said(target), types));
      return Response.json(null);
    }
    if (what === "upload") {
      const target = readVisitTarget(asked.target);
      if (target === null) throw new NotTaken(A_TARGET);
      const { visit, path = "" } = asked;
      const gives = () => visits.upload(app, of, visit, target, path);
      await taken(said(target), () => noted(what, said(target), gives));
      return Response.json(null);
    }
    if (what === "file") {
      const { verb, from, timeoutMs, path, nth } = asked;
      const command = readVisitCommand({ verb, from, timeoutMs, most: 1 });
      if (command?.verb !== verb) throw new NotTaken(howOf(asked));
      const { most: _, ...make } = command;
      const makes = () => visits.makeFile(app, of, asked.visit, { make, path, nth });
      return new Response(await taken(onWhat(command) ?? verb, () => noted(verb, onWhat(command), makes)));
    }
    const command = readVisitCommand(asked.command);
    if (!command || isOfServer(command)) throw new NotTaken(howOf(asked.command));
    return await taken("target" in command ? said(command.target) : "", () =>
      noted(command.verb, onWhat(command), () =>
        whole(async () => JSON.stringify(await visits.do(app, of, asked.visit, command))),
      ),
    );
  } catch (error) {
    if (error instanceof NotTaken)
      return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
    if (error instanceof NoSuchFile)
      return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
    throw error;
  }
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
