/** `ctx.needs.<agent>.assign` as the server answers it (ADR 0409 §12; `packages/app/src/places.ts` asks). */
import {
  APP_ASSIGNMENT_BRIEF_CHARS,
  APP_ASSIGNMENT_FILE_BYTES,
  APP_ASSIGNMENT_FILES,
  APP_ASSIGNMENT_SCHEMA_BYTES,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { z } from "zod";
import { formatBytes } from "../../format";
import type { AccountsAsking } from "../accounts/service";
import { NoSuchFile, NotTaken, nameOf, weighPath } from "../app-files/path";
import { filesThere } from "../app-files/records";
import { isKept } from "../asked";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { type AskingStep, writeOf } from "../executions/ask";
import { givenBefore } from "../hand-offs/give";
import { fitWords, type SaidDeps } from "../said";
import type { AppVisits, LentPage } from "../visits/service";
import { weighSchema } from "./fit";
import { type GiveDeps, giveWork } from "./give";
import { assignments, byId } from "./state";

const asked = z.object({
  need: z.string().max(100),
  nth: z.number().int().min(0),
  brief: z
    .string()
    .max(APP_ASSIGNMENT_BRIEF_CHARS, `a brief is at most ${APP_ASSIGNMENT_BRIEF_CHARS} characters`)
    .refine(isKept, { message: "it holds a character that no text has" })
    .refine((text) => text.trim() !== "", { message: "a brief says what the agent is to do" }),
  files: z
    .array(z.string())
    .max(APP_ASSIGNMENT_FILES, `a brief takes at most ${APP_ASSIGNMENT_FILES} files`)
    .optional(),
  answer: z.record(z.string(), z.unknown()).optional(),
  visit: z.string().max(100).optional(),
  maxCostUsd: z.number().positive("it is more than nothing").max(1_000_000).optional(),
});
/** Written as JSON, whichever letters it has. */
const ASK_BYTES = 6 * APP_ASSIGNMENT_BRIEF_CHARS + 2 * APP_ASSIGNMENT_SCHEMA_BYTES + 64 * 1024;
/** On an answer that says what is wrong with what was asked, as `ctx.files` has it. */
const OURS = "x-file-error";
const NANO_USD = 1_000_000_000;

export interface AssignAsking extends AccountsAsking {
  readOnly: boolean;
  /** The agents that the Version whose code asks declares. */
  agents: readonly string[];
  step?: AskingStep;
  over?: AbortSignal;
}
export interface AssignDeps extends GiveDeps, SaidDeps {
  /** Null, or left out: this server's apps open no browser. */
  visits?: Pick<AppVisits, "lend"> | null;
}

export async function answerAssign(
  deps: AssignDeps,
  app: AppRef,
  asking: AssignAsking,
  request: Request,
): Promise<Response> {
  try {
    if (asking.readOnly) throw refusal("read_only");
    const { step } = asking;
    // Without one a repeat couldn't be told from more work, and nothing would wait for the answer.
    if (!step) throw new NotTaken("an agent is given work in a Step of a Durable function");
    const body = await readCapped(new Response(request.body), ASK_BYTES);
    if (!body) throw refusal("message_too_large");
    const parsed = asked.safeParse(jsonIn(body));
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      throw new NotTaken(`${issue?.path.join(".") || "what was asked"}: ${issue?.message}`);
    }
    const { need, nth, brief, files = [], answer, maxCostUsd, visit } = parsed.data;
    if (!asking.agents.includes(need)) throw refusal("not_bound", { what: need });
    const paths = files.map(weighPath);
    if (new Set(paths).size < paths.length) throw new NotTaken("files names the same one twice");
    for (const { path, size } of await filesThere(deps.db, app, paths))
      if (size > APP_ASSIGNMENT_FILE_BYTES)
        throw new NotTaken(
          `${path} is ${formatBytes(size)}, and a brief lends files of ${formatBytes(APP_ASSIGNMENT_FILE_BYTES)} at most`,
        );
    const schema = answer ? await weighSchema(answer) : null;
    const names = paths.map(nameOf);
    const [text, form, ...fit] = await fitWords(deps, app, asking, [brief, schema, ...names]);
    // What may hold a secret of the workspace's is told to no agent.
    if (text === undefined || (schema && form === undefined) || fit.includes(undefined))
      throw refusal("unreachable", { reason: "server", retryable: true });
    if (fit.some((name, i) => name !== names[i])) throw new NotTaken("a file's name holds a secret of the app's");
    if (form && !isJson(form)) throw new NotTaken("answer: its schema holds a secret of the app's");
    const once = writeOf(step, ["assignments", need], nth);
    const give = (page?: LentPage) =>
      giveWork(
        deps,
        app,
        {
          ...{ need, brief: text, files: paths, answerSchema: form ?? null, page },
          capNanoUsd: maxCostUsd === undefined ? null : Math.max(1, Math.round(maxCostUsd * NANO_USD)),
        },
        { once, executionId: step.execution, personId: asking.caller.person?.id ?? null, over: asking.over },
      );
    if (visit === undefined) return Response.json({ assignment: await give() });
    // The page may be the agent's by now, or gone.
    const before = await givenBefore(deps.db, once);
    if (before !== null) return Response.json({ assignment: before, visit: (await givenPage(deps, before)) ?? visit });
    if (!deps.visits) throw refusal("unreachable", { reason: "server", retryable: true });
    return Response.json({ assignment: await deps.visits.lend(app, step, visit, give), visit });
  } catch (error) {
    if (error instanceof NotTaken)
      return Response.json({ why: error.message }, { status: 400, headers: { [OURS]: "1" } });
    if (error instanceof NoSuchFile)
      return Response.json({ missing: error.path }, { status: 404, headers: { [OURS]: "1" } });
    throw error;
  }
}

/** The page that went with the work, by its handle. */
export async function givenPage({ db }: Pick<AssignDeps, "db">, assignment: string): Promise<string | null> {
  const [row] = await db.select({ visit: assignments.visitId }).from(assignments).where(byId(assignment));
  return row?.visit ?? null;
}

function jsonIn(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
