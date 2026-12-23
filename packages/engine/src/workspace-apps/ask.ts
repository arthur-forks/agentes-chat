/** What an app's code asks of the platform while a call of it runs (`AppCall.ask`), beside what goes outside. */
import { type AnswerWhole, APP_SQL_BATCH_BYTES, type AppCall, AppRefusal } from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { z } from "zod";
import type { AppDatabases, AppRef } from "./database";

export interface AppAskDeps {
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: Pick<AppDatabases, "run"> | null;
}

const sqlRequest = z.object({
  statements: z.array(z.tuple([z.string()], z.string().nullable())).min(1),
});
/** Written as JSON a value may grow to twice its bytes and more: each statement is held to its own limit after. */
const SQL_REQUEST_BYTES = 4 * APP_SQL_BATCH_BYTES;

export interface AppAsking {
  /** What was called is declared a read, so nothing it asks for may change anything. */
  readOnly: boolean;
  /** Hears the tables and views its statements read. */
  reads?: (tables: string[]) => void;
}

export function answerApp(deps: AppAskDeps, app: AppRef, asking: AppAsking): AppCall["ask"] {
  return async (request, whole) => {
    const { origin, hostname, pathname } = new URL(request.url);
    // No outside address can be approved yet.
    if (origin !== PLATFORM_URL) throw new AppRefusal({ code: "host_not_approved", what: hostname, retryable: false });
    if (request.method === "POST" && pathname === "/sql") return answerSql(deps, app, asking, request, whole);
    return new Response(null, { status: 404 });
  };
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
  const statements = asked.statements.map(([text, ...values]) => ({ text, values }));
  return appDatabases.run(app, statements, { ...asking, signal: request.signal, whole });
}
