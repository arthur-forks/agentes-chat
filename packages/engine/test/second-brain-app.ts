/** The second brain of `docs/examples/second-brain`, whole and as a person would take it, in a workspace of two channels. */
import { afterAll, afterEach, beforeEach } from "bun:test";
import { schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import { Glob } from "bun";
import {
  type AppMessageDeps,
  type AppScheduleDeps,
  ASSIGNMENT_JOB,
  changeAgentAppWork,
  changeAppAccess,
  createAppAssignments,
  createAppMessages,
  createAppSchedules,
  createAssignmentToolSource,
  decideReachRequest,
  drainOutbox,
  EXECUTION_JOB,
  FIRING_JOB,
  lendView,
  MESSAGE_JOB,
  type ReachApproval,
  type ReachPieceView,
  type ToolSource,
} from "../src/index";
import { handIn } from "./assignments-app";
import { executionsApp, executionsSandbox, MINUTE } from "./executions-app";
import { addMember, type Fixture } from "./fixtures";
import { channel, folder, join, message, page } from "./places-app";

const HERE = new URL("../../../docs/examples/second-brain/", import.meta.url).pathname;
export const SOURCE: Record<string, string> = {};
for (const path of new Glob("**/*").scanSync(HERE)) SOURCE[path] = await Bun.file(HERE + path).text();

type Answers = (request: ModelRequest) => ReturnType<typeof handIn> | Promise<ReturnType<typeof handIn>>;
export type BrainApp = Awaited<ReturnType<typeof brainApp>>;
/** Everything one call of the agent's model was sent, as text. */
export const read = (request: ModelRequest) => JSON.stringify(request.messages);
/** The number a brief gave to what holds these words. */
export function nthOf(request: ModelRequest, words: string): number {
  const text = request.messages
    .flatMap(({ content }) => (typeof content === "string" ? [content] : content.map((part) => ("text" in part ? part.text : ""))))
    .join("\n");
  const before = text.slice(0, text.indexOf(words));
  const nth = [...before.matchAll(/^\[(\d+)\] /gm)].at(-1)?.[1];
  if (!text.includes(words) || !nth) throw new Error(`the agent was never given "${words}"`);
  return Number(nth);
}

/** A person's yes to all it asks for: `team` is open to everyone, `decisions` a private channel of the owner's. */
export async function approvesBrain(f: Fixture, pieces: ReachPieceView[], made: Record<string, string>) {
  made.team ??= (await channel(f, { name: "team" })).id;
  made.decisions ??= (await channel(f, { name: "decisions", visibility: "private" })).id;
  made.papers ??= (await folder(f, "Papers")).id;
  await join(f.db, f, made.decisions, f.owner.id);
  return pieces.map(({ id }): ReachApproval => {
    const [kind, name = ""] = id.split(":");
    if (kind === "agent") return { id, agent: { id: f.agent.id, level: "look" } };
    if (id === "place:papers") return { id, place: { folder: made.papers as string } };
    return { id, ...(made[name] ? { place: { channel: made[name] as string }, knowsPrivate: true } : {}) };
  });
}

export async function brainApp(sandbox: ReturnType<typeof executionsSandbox>, files = SOURCE) {
  let answers: Answers = () => handIn({ notes: [] });
  let source: ToolSource | undefined;
  const late: ToolSource = { name: "assignment", tools: async (ctx, brief) => (await source?.tools(ctx, brief)) ?? [] };
  const made: Record<string, string> = {};
  const a = await executionsApp(
    sandbox,
    files,
    undefined,
    (f) => f.artifactDeps.blobs,
    (f, pieces) => approvesBrain(f, pieces, made),
    undefined,
    { artifactTools: true, toolSources: [late], reply: (request) => answers(request) as never },
  );
  const { f, executions } = a;
  source = createAssignmentToolSource({ blobs: f.artifactDeps.blobs });
  const assignments = createAppAssignments({ ...executions.deps, pubsub: f.pubsub });
  const deps = { ...a.deps, db: f.db, appSandbox: a.appSandbox, appDatabases: a.databases, now: a.now };
  const messages = createAppMessages(deps as AppMessageDeps);
  const schedules = createAppSchedules(deps as AppScheduleDeps);
  await changeAgentAppWork(
    { db: f.db, pubsub: f.pubsub },
    { orgId: f.org.id, userId: f.owner.id, agentId: f.agent.id, appId: a.app.id },
    { isOn: true },
  );
  const jobs = {
    ...f.handlers,
    [EXECUTION_JOB]: executions.run,
    [ASSIGNMENT_JOB]: assignments.run,
    [MESSAGE_JOB]: messages.run,
    [FIRING_JOB]: schedules.run,
  };
  const settle = async () => {
    for (let i = 0; i < 80; i++) {
      await Promise.all([messages.tick(), executions.tick()]);
      if ((await drainOutbox(f.db, jobs, { now: new Date(Math.max(a.now().getTime(), Date.now() + 1000)) })) === 0) return;
    }
    throw new Error("it never came to rest");
  };
  const as = (userId: string) => ({ ...a.asking, userId });
  const { team, decisions, papers } = made as Record<"team" | "decisions" | "papers", string>;
  const [bia, caio] = [
    (await addMember(f.db, f.org.id, "member", "Bia")).id,
    (await addMember(f.db, f.org.id, "member", "Caio")).id,
  ];
  await join(f.db, f, decisions, bia);
  const { request } = await changeAppAccess(a.deps, a.asking, {
    changes: [bia, caio].map((id) => ({ who: { type: "person" as const, id }, level: "use" as const })),
  });
  if (request)
    await decideReachRequest(
      a.deps,
      { ...a.asking, request: request.id },
      request.pieces.map(({ id }) => ({ id, knowsPrivate: true })),
    );
  await settle();
  return {
    ...{ ...a, bia, caio, team, decisions, papers, as, settle },
    said: async (body: string, over: Partial<typeof schema.messages.$inferInsert> = {}) =>
      (await message(f, { channelId: team, body, ...over })).id,
    page: (over: Parameters<typeof page>[1]) => page(f, over),
    /** How the agent answers from now on. */
    agent(how: Answers) {
      answers = how;
    },
    /** The app's schedules, as time goes on by this much. */
    async later(ms: number) {
      a.later(ms);
      await schedules.tick();
      await settle();
    },
    /** From now until the night has come and gone, whatever the hour. */
    async night() {
      a.later(24 * 60 * MINUTE);
      await schedules.tick();
      await settle();
    },
    lend: (userId: string) => lendView(a.deps, as(userId), { away: false, history: true }),
    notes: async (userId = f.owner.id): Promise<{ id: string; title: string; place: string }[]> =>
      (await a.call("notes.list", {}, userId)).notes,
    note: (note: string, userId = f.owner.id) => a.call("notes.read", { note }, userId),
    async ask(question: string, userId = f.owner.id): Promise<string> {
      const { id } = await a.call("questions.ask", { question }, userId);
      await settle();
      return id;
    },
    answer: (question: string, userId = f.owner.id) => a.call("questions.read", { question }, userId),
  };
}

/** For a test file: a new brain for each of its tests. */
export function eachWithBrain() {
  const sandbox = executionsSandbox();
  afterAll(() => sandbox.close());
  const its = {} as { b: BrainApp };
  beforeEach(async () => {
    its.b = await brainApp(sandbox);
  });
  afterEach(() => its.b.close());
  return its;
}
