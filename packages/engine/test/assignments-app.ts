/** A Workspace app that gives the workspace's agent work, on the fakes, for the tests of Assignments (ADR 0409 §12). */

import { and, eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import type { FakeReply } from "@agenteschat/providers/testing";
import {
  type AppAgentLevel,
  ASSIGNMENT_JOB,
  changeAgentAppWork,
  createAppAssignments,
  createAssignmentToolSource,
  drainOutbox,
  EXECUTION_JOB,
  type ToolSource,
} from "../src/index";
import { type ExecutionsApp, executionsApp, type executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import type { setup } from "./fixtures";

const { workspaceAppAssignments } = schema;

/**
 * Its Durable function `ask` gives the agent `work` in a Step, waits for how it ends, and says that. `write`: the files it
 * writes first, by path. `answer`: the name of a form. `lists`: it says the files it has by then, not how the work ended.
 */
export const ASSIGNING = {
  "index.ts": `${PRELUDE.replace("import { ", "import { need, ").replace(
    'language: "en",',
    'language: "en", needs: { reader: need.agent({ label: "Reads the leads" }), other: need.agent({ label: "Reads the rest" }) },',
  )}
const FORMS: Any = {
  score: z.object({ score: z.number().int().min(0).max(100), why: z.string().max(200) }),
  count: z.number(),
};
export default app({
  ask: durable({ input: any }, async (step, { work = {}, answer, timeout = "10 minutes", write = {}, who = "reader", lists, twice }: Any) => {
    const given = await step.do("give it", { retries: { limit: twice ? 1 : 0, delay: 1 } }, async (ctx: Any) => {
      for (const [path, text] of Object.entries(write)) await ctx.files.write(path, text as string);
      const given = await ctx.needs[who].assign({ brief: "Read the lead.", ...work, ...(answer ? { answer: FORMS[answer] } : {}) });
      const g: Any = globalThis;
      if (twice && !g[given.assignment]) {
        g[given.assignment] = true;
        throw new Error("the outside service didn't answer");
      }
      return given;
    });
    const said = await step.waitFor(given, { timeout });
    if (!lists) return said;
    return step.do("list", async (ctx: Any) => (await ctx.files.list("")).files.map((file: Any) => file.path));
  }),
  forget: durable({ input: any }, async (step) => {
    await step.do("give it", (ctx: Any) => ctx.needs.reader.assign({ brief: "Nobody waits for this." }));
    return "gone on";
  }),
});
`,
  ...TABLES,
};

type Answers = (request: ModelRequest) => FakeReply;
type Workspace = NonNullable<Parameters<typeof setup>[0]>;
export const use = (name: string, input: object): FakeReply => ({
  chunks: [],
  toolUses: [{ name, input: input as Record<string, unknown> }],
});
export const handIn = (answer: unknown, more: object = {}): FakeReply => ({
  chunks: [],
  toolUses: [{ name: "hand_in_answer", input: { answer, ...more } }],
});

/** For another app's harness: the workspace's agent, whose model answers as `reply` says and which works for the app. */
export function agentAtWork(reply: Answers) {
  let source: ToolSource | undefined;
  const late: ToolSource = {
    name: "assignment",
    tools: async (ctx, brief) => (await source?.tools(ctx, brief)) ?? [],
  };
  return {
    /** What `executionsApp` makes the workspace with. */
    workspace: { artifactTools: true, toolSources: [late], reply } satisfies Workspace,
    /** Once the app is there. */
    of({ f, executions, app }: Pick<ExecutionsApp, "f" | "executions" | "app">) {
      const { blobs } = f.artifactDeps;
      source = createAssignmentToolSource({ blobs });
      const assignments = createAppAssignments({ ...executions.deps, pubsub: f.pubsub });
      return {
        assignments,
        jobs: { ...f.handlers, [EXECUTION_JOB]: executions.run, [ASSIGNMENT_JOB]: assignments.run },
        /** What the agent's manager says of the app's work. */
        share: (change: Parameters<typeof changeAgentAppWork>[2]) =>
          changeAgentAppWork(
            { db: f.db, pubsub: f.pubsub },
            { orgId: f.org.id, userId: f.owner.id, agentId: f.agent.id, appId: app.id },
            change,
          ),
      };
    },
  };
}

export async function assignmentsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  {
    level = "look",
    isOn = true,
    toolSources = [],
    files = ASSIGNING,
    ...workspace
  }: Omit<Workspace, "reply"> & { level?: AppAgentLevel; isOn?: boolean; files?: Record<string, string> } = {},
) {
  /** What the agent's model answers, each call. */
  let answers: Answers = () => handIn("Done.");
  const atWork = agentAtWork((request) => answers(request));
  const app = await executionsApp(
    sandbox,
    files,
    undefined,
    (f) => f.artifactDeps.blobs,
    (f, pieces) => pieces.map(({ id, kind }) => (kind === "agent" ? { id, agent: { id: f.agent.id, level } } : { id })),
    undefined,
    { ...atWork.workspace, ...workspace, toolSources: [...atWork.workspace.toolSources, ...toolSources] },
  );
  const { f, executions } = app;
  const { assignments, share, jobs } = atWork.of(app);
  if (isOn) await share({ isOn: true, ...(level === "act" ? { level } : {}) });
  return {
    ...app,
    assignments,
    share,
    answer(how: Answers) {
      answers = how;
    },
    /** Everything there is to do now, the agent's runs among it. */
    async settle() {
      for (let i = 0; i < 50; i++) {
        await executions.tick();
        // The app's clock stands still, and what else the server does is dated by the database's.
        const now = new Date(Math.max(app.now().getTime(), Date.now() + 1000));
        if ((await drainOutbox(f.db, jobs, { now })) === 0) return;
      }
      throw new Error("it never came to rest");
    },
    /** An Assignment's row, of one of its executions. */
    async given(executionId: string) {
      const [row] = await f.db
        .select()
        .from(workspaceAppAssignments)
        .where(eq(workspaceAppAssignments.executionId, executionId));
      if (!row) throw new Error("it gave no work");
      return row;
    },
    runOf: async (executionId: string) => {
      const [row] = await f.db
        .select({ run: schema.agentRuns, channel: schema.channels })
        .from(workspaceAppAssignments)
        .innerJoin(schema.agentRuns, eq(schema.agentRuns.id, workspaceAppAssignments.runId))
        .innerJoin(schema.channels, eq(schema.channels.id, schema.agentRuns.channelId))
        .where(and(eq(workspaceAppAssignments.executionId, executionId)));
      if (!row) throw new Error("no run works on it");
      return row;
    },
  };
}
