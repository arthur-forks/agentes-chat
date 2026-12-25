/** A Workspace app that gives a page of its browser to the workspace's agent with the work (ADR 0411 §10), on the fakes. */
import type { VisitDrive, VisitDriven } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import type { FakeReply } from "@agenteschat/providers/testing";
import {
  type AgentPages,
  type AppAgentLevel,
  BROWSER_SCOPE,
  captchaJobHandlers,
  connectAppAccount,
  createBrowserToolSource,
  createPageToolSource,
  drainOutbox,
  grantScopes,
  type MachineStatus,
  type ToolSource,
} from "../src/index";
import { createFakeJudge } from "../src/judge";
import { agentAtWork, handIn } from "./assignments-app";
import { type executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import type { Fixture } from "./fixtures";
import { SHOP, type StandIn, standInComputer, visitsApp } from "./visits-app";

export const PASSWORD = "Tr0ub4dor and three";
export const PAGE = `- heading "Orders" [ref=e1]
- textbox "Order number" [ref=e2]
- textbox "Password" [ref=e3]: ••••••
- button "Search" [ref=e4]`;

/**
 * `asks`: a Step opens a page, keeps it and gives it to the agent with `brief`; the wait hears how that ended, and the next
 * Step goes on in the page. `plain`: work with no page. `fails`: its Step fails once, after it gave the work.
 */
const FILES = {
  "index.ts": `${PRELUDE.replace("import { ", "import { account, need, plain, secret, secrets, ").replace(
    'language: "en",',
    `language: "en",
    accounts: { portal: account({ scope: "app", hosts: ["${SHOP}"],
      auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }) }) },
    needs: {
      shop: need.browser({ label: "Reads the orders", sites: ["${SHOP}"] }),
      clerk: need.agent({ label: "Finds the order" }),
    },`,
  )}
const g: Any = globalThis;
const told = async (does: () => Promise<Any>) => {
  try { return await does(); } catch (error: Any) { return { code: error.code, reason: error.reason }; }
};
export default app({
  asks: durable({ input: any }, async (step, { brief = "Find the order 912.", portal, fails, timeout, twice }: Any) => {
    const given = await step.do("give it", { retries: { limit: 1, delay: 1 } }, async (ctx: Any) => {
      const visit = await ctx.needs.shop.open(portal ? { account: "portal" } : {});
      await visit.goto("https://${SHOP}/orders");
      const kept = await visit.keep();
      const { assignment, visit: page } = await ctx.needs.clerk.assign({ brief, visit: kept });
      const meanwhile = await told(() => visit.text("h1"));
      const again = twice && (await told(() => ctx.needs.clerk.assign({ brief, visit: kept })));
      if (fails && !g[fails]) { g[fails] = true; throw new Error("the page changed"); }
      return { assignment, page, kept, meanwhile, again };
    });
    const how = await step.waitFor({ assignment: given.assignment }, timeout ? { timeout } : undefined);
    const after = await step.do("go on", { retries: { limit: 0 } }, (ctx: Any) =>
      told(async () => (await ctx.needs.shop.resume(given.page)).text("h1")));
    return { ...given, how, after };
  }),
  breaks: durable({ input: any }, async (step, { closes, throws = 9, lets, to = "clerk", limit = 0 }: Any) => {
    const failure = { to, doing: "Reads the total of the order 912" };
    try {
      return await step.do("read it", { retries: { limit, delay: 1 }, failure }, async (ctx: Any) => {
        const visit = await ctx.needs.shop.open();
        await visit.goto("https://${SHOP}/orders");
        if (closes) await visit.close();
        g.tried = (g.tried ?? 0) + 1;
        if (g.tried > throws) return "read";
        if (limit) throw new Error("the page changed");
        throw new AppError("changed", "The total isn't where it was");
      });
    } catch (error: Any) {
      if (lets) throw error;
      const { code, reason, handedTo } = error;
      if (!handedTo) return { code, reason };
      const how = await step.waitFor(handedTo);
      const after = await step.do("go on", { retries: { limit: 0 } }, async (ctx: Any) =>
        (await ctx.needs.shop.resume(handedTo.visit)).text("h1"));
      return { code, reason, how, after };
    }
  }),
  plain: durable({ input: any }, async (step) => {
    const given = await step.do("give it", (ctx: Any) => ctx.needs.clerk.assign({ brief: "Say hello." }));
    return step.waitFor(given);
  }),
});
`,
  ...TABLES,
};

type Solving = NonNullable<Parameters<typeof createBrowserToolSource>[0]["captcha"]>;
export type PageAgentsApp = Awaited<ReturnType<typeof pageAgentsApp>>;

/** An agent's browser tools as a server has them: over the page of `pages` it was given, else its own, which is asked of `own`. */
export async function pageTools(
  f: Fixture,
  pages: AgentPages,
  { own = [], solving }: { own?: string[]; solving?: Solving } = {},
): Promise<ToolSource> {
  await grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: null, scope: BROWSER_SCOPE }]);
  const browser = createBrowserToolSource({
    pubsub: f.pubsub,
    captcha: solving,
    machines: {
      hub: {
        status: async (id) =>
          ({
            ...{ id, orgId: f.org.id, name: "Laptop", online: true, execAllowed: true, os: "linux", protocol: 12 },
            ...{ executors: { browser: { available: true, version: "0.39.1" } }, paused: null },
            access: { folders: [], tools: { claude: true, codex: true, commands: true, browser: true } },
          }) as MachineStatus,
        call: async (_, { op }) => {
          own.push(op);
          throw new Error("the agent's own browser isn't in this test");
        },
      },
    },
  });
  return createPageToolSource({ browser, pages });
}

/** `turns`: what the agent's model answers in its run, one each call; the last is said again. */
export async function pageAgentsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  {
    level = "act",
    computer = standInComputer(),
    files = FILES,
    solving,
    ...workspace
  }: {
    level?: AppAgentLevel;
    computer?: StandIn;
    files?: Record<string, string>;
    solving?: Solving;
    machines?: boolean;
  } = {},
) {
  computer.does = ({ verb }) => ({ value: verb === "text" ? "Orders" : null });
  computer.drives = () => ({ screen: { url: `https://${SHOP}/orders`, text: PAGE } });
  let turns: ((request: ModelRequest) => FakeReply | Promise<FakeReply>)[] = [];
  const requests: ModelRequest[] = [];
  const atWork = agentAtWork((request) => {
    const turn = turns[Math.min(requests.length, turns.length - 1)] ?? (() => handIn("Done."));
    requests.push(request);
    return turn(request) as FakeReply;
  });
  /** What the agent's own browser was asked, on its own computer. */
  const own: string[] = [];
  let source: ToolSource | undefined;
  const late: ToolSource = { name: "browser", tools: async (ctx, run) => (await source?.tools(ctx, run)) ?? [] };
  const a = await visitsApp(sandbox, {
    files,
    computer,
    binds: async (f, { kind }) => (kind === "agent" ? { agent: { id: f.agent.id, level } } : {}),
    workspace: { ...atWork.workspace, ...workspace, toolSources: [...atWork.workspace.toolSources, late] },
  });
  const { f } = a;
  source = await pageTools(f, a.visits.agents, { own, solving });
  const { assignments, share, jobs } = atWork.of(a);
  await share({ isOn: true, level });
  const captchas = captchaJobHandlers({
    ...{ db: f.db, pubsub: f.pubsub, pageOf: a.visits.agents.captchaOf },
    hub: { call: () => Promise.reject(new Error("the agent's own browser isn't in this test")) },
    ...(solving ?? { solvers: {}, providerOrder: () => [] }),
    freshRead: async () => ({ url: null }),
    // Sends the form unless what was asked says not to.
    judge: createFakeJudge((kind, _, state) => {
      const { typed } = (state.instruction ?? {}) as { typed?: string };
      return kind === "captcha_submit" ? (/don't send/.test(typed ?? "") ? "held" : "submit_0") : undefined;
    }),
  });
  const its = {
    ...{ a, f, computer, own, assignments, requests, share },
    async connect() {
      await connectAppAccount(a.deps, a.asking, "portal", {
        ...{ over: null, unchecked: true, fields: { user: { value: "ana.prado" }, password: { value: PASSWORD } } },
      });
    },
    works(...does: typeof turns) {
      turns = does;
      requests.length = 0;
    },
    /** Everything there is to do now, the agent's runs among it. */
    async settle() {
      for (let i = 0; i < 60; i++) {
        await a.executions.tick();
        const now = new Date(Math.max(a.now().getTime(), Date.now() + 1000));
        const did = await drainOutbox(f.db, { ...jobs, ...captchas }, { now });
        await a.visits.settled();
        if (did === 0) return;
      }
      throw new Error("it never came to rest");
    },
    /** The workers' second and minute, this much later. */
    async later(ms: number) {
      a.later(ms);
      await a.tick();
      await its.settle();
    },
    async asks(input: object = {}, name = "asks") {
      const id = await a.start(name, input);
      await its.settle();
      return id;
    },
    result: async (id: string) => {
      const row = await a.row(id);
      if (row.state !== "done") throw new Error(`${row.state}: ${JSON.stringify(row.halt ?? row.result)}`);
      return row.result as {
        how: unknown;
        after: unknown;
        meanwhile: unknown;
        again: unknown;
        page: string;
        kept: string;
      };
    },
    visit: async () => {
      const [row] = await a.rows();
      if (!row) throw new Error("it opened no page");
      return row;
    },
    given: async () => {
      const [row] = await f.db.select().from(schema.workspaceAppAssignments);
      if (!row) throw new Error("it gave no work");
      return row;
    },
    /** The work is given and waits for its turn, the page with it. */
    async gives(input: object = {}) {
      const id = await a.start("asks", input);
      for (let did = 1; did > 0; ) {
        await a.executions.tick();
        did = await a.work();
      }
      return id;
    },
    /** A run that works on it now, whose tools a test calls itself. */
    async working(input: object = {}, name = "asks") {
      const id = name === "asks" ? await its.gives(input) : await a.start(name, input);
      await a.executions.tick();
      await a.work();
      await assignments.sweep();
      return { id, ...(await its.hands(id)) };
    },
    /** The tools of the run that works for this execution. */
    async hands(executionId: string) {
      const { agentRuns, workspaceAppAssignments: given } = schema;
      const [row] = await f.db
        .select({ run: agentRuns })
        .from(given)
        .innerJoin(agentRuns, eq(agentRuns.id, given.runId))
        .where(eq(given.executionId, executionId));
      if (!row) throw new Error("no run works on it");
      const { orgId, agentId, channelId, threadRootId, triggerMessageId, id: runId } = row.run;
      const ctx = { db: f.db, orgId, agentId, runId, channelId, threadRootId, triggerMessageId, background: true };
      const tools = f.tools as NonNullable<typeof f.tools>;
      return {
        runId,
        names: async () => (await tools.granted(ctx)).map(({ name }) => name),
        specs: () => tools.granted(ctx),
        /** What it answers the agent, or that it waits for a person. */
        async use(name: string, input: Record<string, unknown> = {}) {
          const did = await tools.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
          return did.type === "result" ? did.output : { content: did.type, isError: true };
        },
      };
    },
    /** What a page answers each kind of thing, the rest as it is. */
    page(how: Partial<Record<VisitDrive["does"], VisitDriven | (() => VisitDriven | Promise<VisitDriven>)>>) {
      const plain = computer.drives;
      computer.drives = (drive) => {
        const its = how[drive.does] ?? plain(drive);
        return typeof its === "function" ? its() : its;
      };
    },
  };
  return its;
}
/** What the last tool the agent used answered. */
export const lastSaid = ({ messages }: ModelRequest): string => {
  const { content } = messages.at(-1) ?? { content: "" };
  if (typeof content === "string") return content;
  return content.map((block) => (block.type === "tool_result" ? block.content : "")).join("\n");
};
