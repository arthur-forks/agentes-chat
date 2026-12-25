/**
 * `hand_in_answer`: how an agent ends the work an app gave it (ADR 0409 §12). The answer is weighed against the schema the
 * app asked with, the agent told what doesn't fit, and its files copied into the app's own.
 */
import {
  APP_ASSIGNMENT_ANSWER_BYTES,
  APP_ASSIGNMENT_FILE_BYTES,
  APP_ASSIGNMENT_FILES,
  APP_ASSIGNMENT_MISFITS,
  AppRefusal,
} from "@agenteschat/adapters";
import { and, eq, schema, sql } from "@agenteschat/db";
import { type ArtifactActor, fileForAnswer } from "../../artifacts";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { formatBytes } from "../../format";
import { ANSWER_TOOL, ASSIGNED_REFUSALS } from "../../tools/assigned-policy";
import type { JsonSchema } from "../../tools/json-schema";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../../tools/types";
import { bytesOf, writeWhole } from "../app-files/bytes";
import { markedPath, NotTaken } from "../app-files/path";
import { type AppFileDeps, type AppFileValue, deleteFile } from "../app-files/records";
import type { AppRef } from "../database";
import { misfitsOf } from "./fit";
import { assignmentIdOf } from "./share";
import { type Assignment, assignments, byId, endAssignments } from "./state";

export type AnswerDeps = Omit<AppFileDeps, "db">;

const { workspaceAppExecutions: executions } = schema;

const refused = (content: string): ToolOutput => ({ content, isError: true });
const over = () => refused(ASSIGNED_REFUSALS.over);

/** What the agent works on now for an app. Null: nothing, or no more. */
async function workOf(ctx: ToolContext): Promise<Assignment | null> {
  const id = await assignmentIdOf(ctx.db, ctx.runId);
  if (!id) return null;
  const [row] = await ctx.db.select().from(assignments).where(byId(id));
  return row?.state === "running" && row.runId === ctx.runId ? row : null;
}

/** An object is listed as one, since every model gives those; anything else is written as JSON in a text. */
const isObjectSchema = (schema: string) => (JSON.parse(schema) as JsonSchema).type === "object";
function answerInput(schema: string | null): JsonSchema {
  if (schema === null) return { type: "string", minLength: 1, description: "The answer, whole, as text." };
  if (isObjectSchema(schema))
    return { type: "object", description: "The whole answer, of the form the work asks for (# Your answer)." };
  return { type: "string", description: "The whole answer as JSON, of the form the work asks for (# Your answer)." };
}

export function createAssignmentToolSource(deps: AnswerDeps): ToolSource {
  const toolFor = (schema: string | null): ToolDefinition => ({
    name: ANSWER_TOOL,
    description:
      "Hand in the answer to the work a Workspace app gave you, whole and once: it ends the work, and nothing else you write reaches anyone. If it doesn't fit the form the work asks for you are told what is wrong and may hand it in again, twice at most. `files`: the ids of files for the app, which it gets a copy of.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: {
        answer: answerInput(schema),
        files: { type: "array", items: { type: "string" }, maxItems: APP_ASSIGNMENT_FILES },
      },
      required: ["answer"],
      additionalProperties: false,
    },
    describe: () => ({ title: "Hand in the answer" }),
    async execute(input, ctx) {
      const row = await workOf(ctx);
      if (!row || !ctx.runId) return over();
      const weighed = await weigh(ctx, row, input.answer);
      if ("said" in weighed) return weighed.said;
      // Whose files they become: of work that a test gave, the test's.
      const [asks] = await ctx.db
        .select({ id: executions.appId, orgId: executions.orgId })
        .from(executions)
        .where(eq(executions.id, row.executionId));
      if (!asks) return over();
      const app: AppRef = asks;
      const files: AppFileDeps = { ...deps, db: ctx.db };
      const actor: ArtifactActor = {
        type: "agent",
        agentId: ctx.agentId,
        channelId: ctx.channelId,
        runId: ctx.runId,
      };
      const kept: AppFileValue[] = [];
      /** They stay with the app only where the answer does. */
      const letGo = async () => {
        for (const { path } of kept) await deleteFile(files, app, path).catch(() => {});
      };
      try {
        const ids = [...new Set((input.files ?? []) as string[])];
        for (const id of ids) kept.push(await keep(files, app, row.id, actor, id, kept));
        const [ended] = await ctx.db.transaction((tx) =>
          endAssignments(
            tx,
            and(byId(row.id), eq(assignments.runId, ctx.runId as string)),
            { state: "answered", answer: weighed.answer, answerFiles: kept },
            new Date(),
          ),
        );
        if (ended) return { content: "Handed in: the app has your answer. End your turn now, with nothing else." };
        await letGo();
        return over();
      } catch (error) {
        await letGo();
        if (error instanceof AppRefusal)
          return refused(
            `Not handed in: the app has no room for the files (${error.failure.code}). Hand in the answer without them, and say in it what they would have shown.`,
          );
        if ([NotTaken, NotFoundError, ForbiddenError, ValidationError].some((one) => error instanceof one))
          return refused(
            `Not handed in: ${error instanceof Error ? error.message : error}. Hand in the answer again without that file, or with another.`,
          );
        throw error;
      }
    },
  });
  return {
    name: "assignment",
    async tools(ctx) {
      if (!ctx.background) return [];
      const row = await workOf(ctx);
      return row ? [toolFor(row.answerSchema)] : [];
    },
  };
}

/** The answer as JSON, or what the agent is told of it instead. */
async function weigh(
  ctx: ToolContext,
  row: Assignment,
  given: unknown,
): Promise<{ answer: string } | { said: ToolOutput }> {
  const said = (content: string) => ({ said: refused(content) });
  const tooLong = () =>
    said(
      `Not handed in: an answer is at most ${formatBytes(APP_ASSIGNMENT_ANSWER_BYTES)}. Put the long part in a file and hand that in with it.`,
    );
  // Before it is held against the form: what can't be taken isn't worth the work.
  const isTooLong = (text: string) => Buffer.byteLength(text) > APP_ASSIGNMENT_ANSWER_BYTES;
  if (isTooLong(typeof given === "string" ? given : (JSON.stringify(given) ?? ""))) return tooLong();
  // Given again meanwhile, it is another run's.
  const itsOwn = and(byId(row.id), eq(assignments.runId, row.runId as string));
  const answer = await fitting(row, given);
  if (Array.isArray(answer)) {
    const [told] = await ctx.db
      .update(assignments)
      .set({ misfits: sql`${assignments.misfits} + 1` })
      .where(and(itsOwn, eq(assignments.state, "running")))
      .returning({ misfits: assignments.misfits });
    if (!told) return { said: over() };
    if (told.misfits > APP_ASSIGNMENT_MISFITS) {
      await ctx.db.transaction((tx) =>
        endAssignments(tx, itsOwn, { state: "failed", why: "answer_does_not_fit" }, new Date()),
      );
      return said("Not handed in: it still doesn't fit, and the work is over. The app is told so. End your turn now.");
    }
    const left = APP_ASSIGNMENT_MISFITS - told.misfits + 1;
    return said(
      `Not handed in: the answer doesn't fit what the app asked for.\n${answer.map((one) => `- ${one}`).join("\n")}\nCorrect it and hand it in again, whole: ${left === 1 ? "one try is left" : `${left} tries are left`}.`,
    );
  }
  // A text is longer as JSON.
  return isTooLong(answer.json) ? tooLong() : { answer: answer.json };
}

/** It as JSON where it fits, else what is wrong with it. A text that holds the JSON asked for counts as that. */
async function fitting({ answerSchema }: Assignment, given: unknown): Promise<{ json: string } | string[]> {
  if (answerSchema === null) return { json: JSON.stringify(String(given)) };
  const schema = JSON.parse(answerSchema);
  const wrong = await misfitsOf(schema, given);
  if (wrong.length === 0) return { json: JSON.stringify(given) };
  if (typeof given !== "string") return wrong;
  try {
    const read = JSON.parse(given);
    const still = await misfitsOf(schema, read);
    return still.length === 0 ? { json: JSON.stringify(read) } : still;
  } catch {
    return wrong;
  }
}

/** Copies a file the agent reads into the app's own, under a folder of this work's. */
async function keep(
  deps: AppFileDeps,
  app: AppRef,
  assignmentId: string,
  actor: ArtifactActor,
  id: string,
  kept: readonly AppFileValue[],
): Promise<AppFileValue> {
  const file = await fileForAnswer({ db: deps.db, blobs: deps.blobs }, actor, app.orgId, id);
  if (!file) throw new NotTaken(`you have no file ${id}`);
  const size = "stored" in file ? file.stored.size : file.body.byteLength;
  if (size > APP_ASSIGNMENT_FILE_BYTES)
    throw new NotTaken(
      `${file.name} is ${formatBytes(size)}, and an answer's files are ${formatBytes(APP_ASSIGNMENT_FILE_BYTES)} at most`,
    );
  const name = file.name.replace(/[/\p{Cc}]+/gu, " ").trim() || "file";
  const wanted = `assignments/${assignmentId}/${name}`;
  const isTaken = (path: string) => kept.some((one) => one.path === path);
  let path: string | null = wanted;
  for (let i = 2; path !== null && isTaken(path); i++) path = markedPath(wanted, i);
  if (path === null) throw new NotTaken(`the name of ${file.name} is too long`);
  const pieces = "stored" in file ? bytesOf(deps, file.stored) : only(file.body);
  const written = await writeWhole(deps, app, { path, size, type: file.type, most: APP_ASSIGNMENT_FILE_BYTES }, pieces);
  // No Step writes it, so none did before.
  if ("before" in written) throw new Error("a file of an agent's answer was written by no Step");
  return written;
}
async function* only(body: Uint8Array) {
  yield body;
}
