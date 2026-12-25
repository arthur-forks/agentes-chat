/** What an app's code asks for while a call of it runs (`AppCall.ask`): of the platform here, and outside by `outbound.ts`. */
import {
  type AnswerWhole,
  APP_NAME_CHARS,
  APP_SQL_BATCH_BYTES,
  type AppCall,
  type AppCallKind,
  AppRefusal,
  type BlobStoreResolver,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import type { Database } from "@agenteschat/db";
import { z } from "zod";
import { type AskedAccounts, answerAccounts } from "./accounts/ask";
import type { AccountsAsking, AppAccounts } from "./accounts/service";
import { answerFiles } from "./app-files/ask";
import type { AppFileRefs, RefOf } from "./app-files/refs";
import type { AppSpeech } from "./app-files/words";
import { type AssignAsking, answerAssign } from "./assignments/ask";
import type { AppDatabases, AppRef, TableChanges } from "./database";
import { type AskingStep, answerDurable, askBytes, isDurableAsk, writeOf } from "./executions/ask";
import type { AppExecutionDeps } from "./executions/state";
import type { HandlerRef } from "./handlers";
import type { AppHost } from "./hosts";
import { answerListeners } from "./listeners/ask";
import { requireCopy } from "./listeners/holds";
import type { MakesAsk } from "./made/approved";
import { answerMakes } from "./made/ask";
import { answerNotice, isNoticeAsk, NOTICE_ASK_BYTES } from "./notices/ask";
import type { AppOutbound } from "./outbound";
import type { PlaceNeed } from "./places/approved";
import { type AppPlacesDeps, answerPlaces } from "./places/ask";
import { answerPosts } from "./posts/ask";
import { askedInTest } from "./tests/reach";
import type { BrowserNeed } from "./visits/approved";
import { answerVisits, type VisitLine } from "./visits/ask";
import type { AppVisits } from "./visits/service";
import { addressForCode, type WebhookAddresses } from "./webhooks/address";

export interface AppAskDeps {
  /** Where the app's files are (ADR 0415). Left out: it keeps none. */
  db?: Database;
  blobs?: BlobStoreResolver;
  /** Makes what stands for a file on a page. Null, or left out: no page of this server's shows any. */
  fileRefs?: AppFileRefs | null;
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: (Pick<AppDatabases, "run"> & Partial<Pick<AppDatabases, "changed">>) | null;
  /** For `ctx.durable`, `ctx.listeners` and `ctx.notifications`. Null, or left out: this server keeps none of them. */
  executions?: AppExecutionDeps | null;
  /** Null, or left out: nothing of an app's goes outside. */
  outbound?: Pick<AppOutbound, "answer"> | null;
  /** Null, or left out: this server keeps no App accounts. */
  accounts?: (AskedAccounts & Pick<AppAccounts, "clean" | "said">) | null;
  /** Null, or left out: nothing on this server turns speech into text. */
  speech?: AppSpeech | null;
  /** Null, or left out: an app reads nothing of the workspace here. */
  places?: AppPlacesDeps | null;
  /** Null, or left out: no App webhook has an address here. */
  webhooks?: WebhookAddresses | null;
  /** Null, or left out: this server opens no browser for an app. */
  visits?: AppVisits | null;
}

const sqlRequest = z.object({
  statements: z.array(z.tuple([z.string()], z.string().nullable())).min(1),
  nth: z.number().int().min(0).optional(),
});
/** Written as JSON a value may grow to twice its bytes and more: each statement is held to its own limit after. */
const SQL_REQUEST_BYTES = 4 * APP_SQL_BATCH_BYTES;

export interface AppAsking extends AccountsAsking {
  /** What of the app's code asks, by its name in the source. */
  called: { kind: AppCallKind; name: string };
  /** What was called is declared a read, so nothing it asks for may change anything. */
  readOnly: boolean;
  /** The outside hosts that the Version whose code asks declares. */
  hosts: readonly AppHost[];
  /** The places of the workspace that it declares. */
  places: readonly PlaceNeed[];
  /** Whether it asks people for a Lent view. */
  asksViews: boolean;
  /** The agents it declares, by their Needs. Left out: what asks is no Step, which alone gives them work. */
  agents?: AssignAsking["agents"];
  /** The browsers it declares, when the call of a Step ends, and who hears each command (ADR 0411). */
  browsers?: readonly BrowserNeed[];
  /** The people it may ask to come to one, by their Needs. */
  toCome?: readonly string[];
  endsAt?: number;
  did?: (line: VisitLine) => void;
  /** What it makes in the workspace, as it declares. */
  makes: readonly MakesAsk[];
  /** The try of a Step that asks: what it writes and starts is done once, whichever try gets there (ADR 0405 §2). */
  step?: AskingStep;
  /** What the handler that asks was given: how what it starts ends says how that did. */
  handling?: HandlerRef;
  /** Why the app is Paused as somebody reads it: it reads its own data then, and nothing outside. */
  pause?: string | null;
  /** Hears the tables and views its statements read, the executions, and its files. */
  reads?: (tables: string[]) => void;
  /** Hears how many rows its statements changed in each table (`AppStatementsCall.wrote`). */
  wrote?: (changes: TableChanges) => void;
  /** Hears that the answer may hold references to files, which end by themselves. */
  shows?: () => void;
  /** Fires once the call is over, however it ended. */
  over?: AbortSignal;
}

export function answerApp(deps: AppAskDeps, app: AppRef, asking: AppAsking): AppCall["ask"] {
  const accounts = answerAccounts(deps.accounts, app, asking);
  const outside = async (request: Request, isBodyAFile = false): Promise<Response> => {
    if (asking.pause) throw new AppRefusal({ code: "paused", reason: asking.pause, retryable: false });
    if (deps.outbound) return deps.outbound.answer(app, { ...asking, isBodyAFile }, request);
    throw new AppRefusal({ code: "host_not_approved", what: new URL(request.url).hostname, retryable: false });
  };
  const { db, blobs, appDatabases, fileRefs, speech } = deps;
  const { via, person } = asking.caller;
  /** Only for the person whose page asks: an agent, or work nobody waits for, shows no file to anyone. */
  const refTo = (of: RefOf) => {
    if (via !== "page" || !person || !fileRefs) return null;
    asking.shows?.();
    return fileRefs.make({ orgId: app.orgId, appId: app.id, userId: person.id }, of);
  };
  const files =
    db && blobs
      ? answerFiles({ db, blobs, appDatabases, speech }, app, {
          ...asking,
          refTo,
          outside: (request) => outside(request, true),
        })
      : null;
  const places =
    db && blobs && deps.places
      ? answerPlaces(deps.places, { db, blobs, appDatabases }, app, { ...asking, refTo })
      : null;
  const writes = db && blobs && deps.places ? { ...deps.places, accounts: deps.accounts } : null;
  const inPlaces = {
    places,
    posts: writes && answerPosts(writes, app, asking),
    makes: writes && answerMakes(writes, app, asking),
  };
  return askedInTest(db, app, async (request, whole) => {
    const { origin, pathname } = new URL(request.url);
    if (app.copy && db) await requireCopy(db, app);
    if (origin !== PLATFORM_URL) return outside(request);
    const [, of, place = ""] = /^\/(places|posts|makes)\/([\w-]+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && place) {
      if (asking.pause) throw new AppRefusal({ code: "paused", reason: asking.pause, retryable: false });
      const answers = inPlaces[of as keyof typeof inPlaces];
      if (!answers) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
      return (await answers(place, request, whole)) ?? new Response(null, { status: 404 });
    }
    const [, file = ""] = /^\/files\/([\w-]+)$/.exec(pathname) ?? [];
    if (file) {
      if (!files) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
      return (await files(file, request, whole)) ?? new Response(null, { status: 404 });
    }
    if (request.method === "POST" && pathname === "/sql") return answerSql(deps, app, asking, request, whole);
    const [, durable = ""] = /^\/durable\/(\w+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && isDurableAsk(durable))
      return answerJson(deps, askBytes(durable), request, whole, (executions, asked) =>
        answerDurable(executions, app, asking, durable, asked),
      );
    const [, notice = ""] = /^\/notifications\/(\w+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && isNoticeAsk(notice))
      return answerJson(deps, NOTICE_ASK_BYTES, request, whole, (kept, asked) =>
        answerNotice(kept, app, asking, notice, asked),
      );
    if (request.method === "POST" && pathname === "/assignments/assign") {
      if (asking.pause) throw new AppRefusal({ code: "paused", reason: asking.pause, retryable: false });
      if (!db || !blobs) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
      const giving = {
        ...{ db, blobs, accounts: deps.accounts, wake: deps.executions?.wake, now: deps.executions?.now },
        visits: deps.visits ?? deps.executions?.visits,
      };
      return answerAssign(giving, app, { ...asking, agents: asking.agents ?? [] }, request);
    }
    const [, visit = ""] = /^\/visits\/(\w+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && visit) {
      if (asking.pause) throw new AppRefusal({ code: "paused", reason: asking.pause, retryable: false });
      const asked = { ...asking, browsers: asking.browsers ?? [], toCome: asking.toCome ?? [] };
      return (
        (await answerVisits(
          { visits: deps.visits ?? deps.executions?.visits, accounts: deps.accounts },
          app,
          asked,
          visit,
          request,
          whole,
        )) ?? new Response(null, { status: 404 })
      );
    }
    const [, account = ""] = /^\/accounts\/([\w-]+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && account) return accounts(account, request);
    if (request.method === "POST" && pathname === "/webhooks/url") return answerWebhookUrl(deps, app, request);
    const [, listener = ""] = /^\/listeners\/(\w+)$/.exec(pathname) ?? [];
    if (request.method === "POST" && listener) {
      const door = deps.executions?.listeners;
      if (!db || !door) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
      const said = { door, db, accounts: deps.accounts };
      return (
        (await answerListeners(said, app, asking, listener, request, whole)) ?? new Response(null, { status: 400 })
      );
    }
    return new Response(null, { status: 404 });
  });
}

async function answerSql(
  { appDatabases }: AppAskDeps,
  app: AppRef,
  asking: AppAsking,
  request: Request,
  whole: AnswerWhole,
): Promise<Response> {
  if (!appDatabases) throw new AppRefusal({ code: "unreachable", reason: "database", retryable: true });
  const body = await readCapped(new Response(request.body), SQL_REQUEST_BYTES);
  if (!body) throw new AppRefusal({ code: "message_too_large", retryable: false });
  let asked: z.infer<typeof sqlRequest>;
  try {
    asked = sqlRequest.parse(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    // Written by the app's own code, in the place of `ctx.sql`.
    return new Response(null, { status: 400 });
  }
  const { readOnly, reads, wrote, step } = asking;
  const statements = asked.statements.map(([text, ...values]) => ({ text, values }));
  // Without it a write couldn't be told from the same one on a later try.
  if (step && asked.nth === undefined) return new Response(null, { status: 400 });
  const texts = statements.map(({ text }) => text);
  const once = step && writeOf(step, ["sql", ...texts], asked.nth ?? 0);
  return appDatabases.run(app, statements, { readOnly, reads, wrote, once, signal: request.signal, whole });
}

const urlRequest = z.object({ webhook: z.string().max(APP_NAME_CHARS) });
async function answerWebhookUrl({ webhooks }: AppAskDeps, app: AppRef, request: Request): Promise<Response> {
  if (!webhooks) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
  const asked = urlRequest.safeParse(await jsonOf(request, 4096));
  if (!asked.success) return new Response(null, { status: 400 });
  return Response.json(await addressForCode(webhooks, app, asked.data.webhook));
}
/** Undefined: it isn't JSON. */
async function jsonOf(request: Request, most: number): Promise<unknown> {
  const body = await readCapped(new Response(request.body), most);
  if (!body) throw new AppRefusal({ code: "message_too_large", retryable: false });
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

/** What is asked as JSON, `most` bytes of it. `answer` gives null for what no `ctx` of ours asks. */
async function answerJson(
  { executions }: AppAskDeps,
  most: number,
  request: Request,
  whole: AnswerWhole,
  answer: (deps: AppExecutionDeps, asked: unknown) => Promise<string | null>,
): Promise<Response> {
  if (!executions) throw new AppRefusal({ code: "unreachable", reason: "server", retryable: true });
  const asked = await jsonOf(request, most);
  if (asked === undefined) return new Response(null, { status: 400 });
  let isAsk = true;
  const answered = await whole(async () => {
    const text = await answer(executions, asked);
    isAsk = text !== null;
    return text ?? "null";
  });
  return isAsk ? answered : new Response(null, { status: 400 });
}
