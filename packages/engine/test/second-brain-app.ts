/** The second brain of `docs/examples/second-brain`, whole and as a person would take it, in a workspace of two channels. */
import { afterAll, afterEach, beforeEach } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import type { FakeReply } from "@agenteschat/providers/testing";
import { Glob } from "bun";
import {
  type AppMessageDeps,
  type AppScheduleDeps,
  changeAppAccess,
  createAppMessages,
  createAppSchedules,
  decideReachRequest,
  drainOutbox,
  FIRING_JOB,
  indexSource,
  lendView,
  MESSAGE_JOB,
  type ReachApproval,
  type ReachPieceView,
} from "../src/index";
import { agentAtWork, handIn } from "./assignments-app";
import { executionsApp, executionsSandbox, MINUTE } from "./executions-app";
import { addMember, type Fixture } from "./fixtures";
import { channel, folder, join, message, page } from "./places-app";

const HERE = new URL("../../../docs/examples/second-brain/", import.meta.url).pathname;
export const SOURCE: Record<string, string> = {};
for (const path of new Glob("**/*").scanSync(HERE)) SOURCE[path] = await Bun.file(HERE + path).text();

type Answers = (request: ModelRequest) => FakeReply;
export type BrainApp = Awaited<ReturnType<typeof brainApp>>;
/** Everything one call of the agent's model was sent, as text. */
export const read = (request: ModelRequest) => JSON.stringify(request.messages);
/** The number a brief gave to what holds these words. */
export function nthOf(request: ModelRequest, words: string): number {
  const text = request.messages
    .flatMap(({ content }) =>
      typeof content === "string" ? [content] : content.map((part) => ("text" in part ? part.text : "")),
    )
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
  const atWork = agentAtWork((request) => answers(request));
  const made: Record<string, string> = {};
  const a = await executionsApp(
    sandbox,
    files,
    undefined,
    (f) => f.artifactDeps.blobs,
    (f, pieces) => approvesBrain(f, pieces, made),
    undefined,
    atWork.workspace,
  );
  const { f, executions } = a;
  const agent = atWork.of(a);
  const deps = { ...a.deps, db: f.db, appSandbox: a.appSandbox, appDatabases: a.databases, now: a.now };
  const messages = createAppMessages(deps as AppMessageDeps);
  const schedules = createAppSchedules(deps as AppScheduleDeps);
  await agent.share({ isOn: true });
  const jobs = { ...agent.jobs, [MESSAGE_JOB]: messages.run, [FIRING_JOB]: schedules.run };
  const settle = async () => {
    for (let i = 0; i < 80; i++) {
      await Promise.all([messages.tick(), executions.tick()]);
      if ((await drainOutbox(f.db, jobs, { now: new Date(Math.max(a.now().getTime(), Date.now() + 1000)) })) === 0)
        return;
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
  /** And the minute within which a slot is fired for, by what its schedule drew. */
  const schedulesGoOn = async (ms: number) => {
    a.later(ms + MINUTE);
    await schedules.tick();
    await settle();
  };
  /** Straight in the app's own tables. */
  const inTables = async (statement: (schema: string) => string) => {
    const found = await f.pglite?.query<{ of: string }>(
      "select nspname as of from pg_namespace where nspname ~ '^app_'",
    );
    const of = found?.rows[0]?.of;
    if (!of) throw new Error("The app has no tables.");
    await f.pglite?.exec(statement(of));
  };
  return {
    ...{ ...a, a, owner: f.owner.id, bia, caio, team, decisions, papers, as, settle },
    said: async (body: string, over: Partial<typeof schema.messages.$inferInsert> = {}) =>
      (await message(f, { channelId: team, body, ...over })).id,
    page: (over: Parameters<typeof page>[1]) => page(f, over),
    change: (id: string, set: Partial<typeof schema.messages.$inferInsert>) =>
      f.db.update(schema.messages).set(set).where(eq(schema.messages.id, id)),
    join: (channelId: string, userId: string) => join(f.db, f, channelId, userId),
    leave: (channelId: string, userId: string) =>
      f.db
        .delete(schema.channelMembers)
        .where(and(eq(schema.channelMembers.channelId, channelId), eq(schema.channelMembers.userId, userId))),
    async turnPrivate(channelId: string) {
      await f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, channelId));
      await settle();
    },
    /** Somebody in a channel that turned private says that the app may read it on. */
    async letIn(need: "team" | "decisions", userId: string) {
      await changeAppAccess(a.deps, as(userId), { changes: [], placesOn: [need] });
      await settle();
    },
    /** As if all that the app holds had come that many days ago, and its places the day before. Its database has the real clock. */
    async older(days: number) {
      for (const table of ["messages", "questions"])
        await inTables((of) => `update ${of}.${table} set at = at - interval '${days} days'`);
      const since = new Date(Date.now() - (days + 1) * 24 * 60 * MINUTE);
      await f.db.update(schema.workspaceAppBoundPlaces).set({ readsFrom: since });
    },
    /** As if it had been away for so long that it has to read the whole channel again. */
    async readsAnew(need: "team" | "decisions") {
      await inTables((of) => `update ${of}.read_until set is_whole = false where need = '${need}'`);
      await schedulesGoOn(5 * MINUTE);
    },
    /** Everywhere the app's own tables hold these words. */
    async holds(words: string): Promise<string[]> {
      const tables = await f.pglite?.query<{ schema: string; name: string }>(
        "select schemaname as schema, tablename as name from pg_tables where schemaname ~ '^app_'",
      );
      if (!tables?.rows.length) throw new Error("The app has no tables to look in.");
      const found: string[] = [];
      for (const { schema: of, name } of tables.rows) {
        const held = await f.pglite?.query(`select 1 from ${of}."${name}" t where t::text like $1`, [`%${words}%`]);
        if (held?.rows.length) found.push(name);
      }
      return found;
    },
    /** Has that happen once, right before the app's next statement with these words: between what it read and what it writes. */
    justBefore(words: string, happens: () => Promise<unknown>) {
      const { run } = a.databases;
      a.databases.run = async (...asked) => {
        if (JSON.stringify(asked).includes(words)) {
          a.databases.run = run;
          await happens();
        }
        return run(...asked);
      };
    },
    /** How the agent answers from now on. */
    agent(how: Answers) {
      answers = how;
    },
    /** The app hears what was written, while its agent is still at work. */
    async hears() {
      for (let i = 0; i < 5; i++) {
        await messages.tick();
        await drainOutbox(f.db, jobs, { now: new Date(Date.now() + 1000) });
      }
    },
    channel: (over: Partial<typeof schema.channels.$inferInsert>) => channel(f, over),
    index: (kind: "wiki" | "message", sourceId: string) =>
      indexSource({ db: f.db, search: f.search, gateway: f.gateway }, { orgId: f.org.id, kind, sourceId }),
    /** Whether the agent's manager lets it work for this app. */
    allow: (isOn: boolean) => agent.share({ isOn }),
    /** The app's schedules, as time goes on by this much. */
    later: schedulesGoOn,
    /** From now until the night has come and gone, whatever the hour. */
    async night() {
      await schedulesGoOn(24 * 60 * MINUTE);
    },
    lend: (userId: string) => lendView(a.deps, as(userId), { away: false, history: true }),
    notes: async (userId = f.owner.id): Promise<{ id: string; title: string; place: string }[]> =>
      (await a.call("notes.list", {}, userId)).notes,
    note: (note: string, userId = f.owner.id) => a.call("notes.read", { note }, userId),
    /** The app's own word for why it won't. */
    refusal: (tool: string, input: object, userId: string): Promise<string> =>
      a.call(tool, input, userId).then(
        () => "it did",
        ({ failure }) => failure.appCode ?? failure.code,
      ),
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
