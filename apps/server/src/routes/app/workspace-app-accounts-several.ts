import { setTimeout as sleep } from "node:timers/promises";
import {
  APP_ACCOUNT_KEY_CHARS,
  APP_ACCOUNTS_ARRIVE_MS,
  APP_ACCOUNTS_FILE_BYTES,
  APP_ACCOUNTS_SENT_BYTES,
} from "@agenteschat/adapters/app-guards";
import { beginSeveral, type SeveralLine, TooManyError, ValidationError } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, OrgParams, requireSession, security } from "./context";
import { appConnecting } from "./workspace-app-accounts";

/** A person sends a file again as they mend it. */
const FILES = { limit: 20, windowMs: 60_000 };
/** A check may take a while, and a connection that says nothing is ended by whatever stands between. */
const STILL_HERE_MS = 10_000;

const file = { type: "string", format: "binary" } as const;
/** Said for the docs alone: a schema of zod's would have the files read before the import has its place in memory. */
const Files = {
  type: "object" as const,
  required: ["csv"],
  properties: { csv: file, certificates: { type: "array" as const, items: file } },
};
const Refusal = z.object({
  code: z.string().openapi({ description: "As an error's `code`" }),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
const ofRow = {
  row: z.number().int().openapi({ description: "Where a spreadsheet shows it" }),
  key: z.string().max(APP_ACCOUNT_KEY_CHARS),
};
/** One line of the answer. */
const Line = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("read"),
      total: z.number().int(),
      unnamed: z.number().int().openapi({ description: "Certificate files that no row names" }),
    }),
    z.object({
      kind: z.literal("connected"),
      ...ofRow,
      unchecked: z.boolean().openapi({ description: "Kept without the app's own check, which doesn't run now" }),
    }),
    z.object({ kind: z.literal("had"), ...ofRow }).openapi({ description: "The key is there already, as it was" }),
    z.object({
      kind: z.literal("failed"),
      ...ofRow,
      refusal: Refusal.nullable(),
      check: z
        .object({ why: z.enum(["failed", "timed_out", "unavailable"]), said: z.string().nullable() })
        .nullable()
        .openapi({ description: "What the app's own check said against it, with none of its values" }),
    }),
    z.object({
      kind: z.literal("over"),
      stopped: Refusal.nullable().openapi({ description: "Why it ended before the file did. `null`: it went through" }),
    }),
    z.object({ kind: z.literal("wait") }).openapi({ description: "Nothing new: it still goes on" }),
  ])
  .openapi("WorkspaceAppAccountsSeveralLine");

/**
 * "Add several" (ADR 0408 §7): the accounts of a collection from a CSV file and the certificates it names. The files are
 * read from the request into memory and gone with it; the answer comes as the accounts are connected, a line each.
 */
export function workspaceAppAccountsSeveralRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/several",
      tags: ["Workspace apps"],
      security,
      summary: "Add several accounts to a collection from a CSV file",
      description: `For the app's owner and whoever manages the workspace's apps. Its first line names the columns (\`many.columns\`), and each other one is an account: every row is checked as one filled in by hand, the good ones are connected and the others say why. A key the collection has is left as it was. The answer is a JSON object a line, as they are connected; ending the request stops it, and what is connected stays. Neither file is kept. The CSV file up to ${APP_ACCOUNTS_FILE_BYTES / 1024 ** 2} MiB, all together up to ${APP_ACCOUNTS_SENT_BYTES / 1024 ** 2}. One at a time for a workspace. An audit entry for each account, without a value.`,
      request: {
        params: OrgParams.extend({
          app: z.string().max(64).openapi({ description: "Its handle or its id" }),
          account: z.string().max(200),
        }),
        body: {
          required: true,
          content: { "multipart/form-data": { schema: Files } },
        },
      },
      responses: {
        200: { description: "How it goes, a line at a time", content: { "application/x-ndjson": { schema: Line } } },
        ...errors,
        413: errorResponse("The files are too large (`too_large`)"),
        429: errorResponse("The server is adding other accounts (`workspace_app.accounts_busy`, `rate_limited`)"),
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      if (!(await deps.adapters.rateLimiter.consume(`app-accounts-several:${asking.userId}`, FILES)).allowed)
        throw new TooManyError("Too many tries. Wait a minute.");
      const adding = await beginSeveral(appConnecting(deps), asking, account);
      const over = new AbortController();
      const arrived = new AbortController();
      const signal = AbortSignal.any([c.req.raw.signal, over.signal]);
      let lines: ReturnType<typeof adding.connect>;
      try {
        const form = await Promise.race([
          c.req.raw.formData().catch(() => null),
          sleep(APP_ACCOUNTS_ARRIVE_MS, "late" as const, { signal: arrived.signal }),
        ]).finally(() => arrived.abort());
        if (form === "late")
          throw new ValidationError("The files took too long to arrive", "workspace_app.accounts_broke_off");
        const csv = form?.get("csv");
        if (!form || !(csv instanceof File)) throw new ValidationError("Send the file in the field csv");
        if (csv.size > APP_ACCOUNTS_FILE_BYTES)
          throw new ValidationError("The CSV file is too large", "workspace_app.accounts_file_too_large", {
            max: APP_ACCOUNTS_FILE_BYTES,
          });
        const sent = form.getAll("certificates").filter((one) => one instanceof File);
        const certificates = await Promise.all(
          sent.map(async (one) => ({ name: one.name, content: new Uint8Array(await one.arrayBuffer()) })),
        );
        lines = adding.connect({ csv: new Uint8Array(await csv.arrayBuffer()), certificates }, { signal });
      } catch (error) {
        adding.end();
        throw error;
      }
      return new Response(streamed(lines, over, adding.end), {
        headers: {
          "content-type": "application/x-ndjson",
          "cache-control": "no-store",
          // A proxy that holds an answer back would show nothing until the last account.
          "x-accel-buffering": "no",
        },
      }) as never;
    },
  );

  /** The lines as they come. Whoever leaves ends it, and its place is free once what was under way has ended. */
  function streamed(lines: AsyncGenerator<SeveralLine>, over: AbortController, end: () => void) {
    const encoder = new TextEncoder();
    let still: ReturnType<typeof setInterval> | undefined;
    return new ReadableStream<Uint8Array>({
      start(out) {
        const say = (line: SeveralLine | { kind: "wait" }) => {
          if (!over.signal.aborted) out.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        };
        still = setInterval(() => say({ kind: "wait" }), STILL_HERE_MS);
        const going = async () => {
          try {
            for await (const line of lines) say(line);
          } catch (error) {
            // Its message may quote what the database was given.
            deps.log?.error("adding several accounts of an app broke off", {
              error: (error as Error)?.name ?? "unknown",
            });
            say({ kind: "over", stopped: { code: "workspace_app.accounts_broke_off" } });
          } finally {
            clearInterval(still);
            end();
            if (!over.signal.aborted) out.close();
          }
        };
        void going();
      },
      cancel() {
        over.abort();
      },
    });
  }

  return app;
}
