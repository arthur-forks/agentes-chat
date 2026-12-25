/** A Workspace app that drives a browser on a connected computer (ADR 0411), with a stand-in for that computer. */
import {
  type MachineErrorCode,
  type MachineRequest,
  VISITS_PROTOCOL,
  type VisitAnswer,
  type VisitCommand,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  type AppVisits,
  createAppVisits,
  type MachineCaller,
  MachineOfflineError,
  MachineRequestError,
  type ReachApproval,
} from "../src/index";
import { type executionsApp as App, executionsApp, type executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import type { Fixture } from "./fixtures";

export const SHOP = "shop.example.com";

/**
 * Its Durable function `work` goes through `steps`: each is a list of commands for one Step, or a time to sleep. `open`,
 * `resume` and `keep` are the Visit's own, the rest go to the open one. What each came to is its result, a refusal by its
 * code. `fails`: the Step fails the first time, once it did all of that.
 */
export const visiting = ({ sites = [SHOP], more = "" } = {}) => ({
  "index.ts": `${PRELUDE.replace("import { ", "import { need, ")
    .replace(
      'language: "en",',
      `language: "en", needs: { shop: need.browser({ label: "Reads the orders", sites: ${JSON.stringify(sites)} }) },`,
    )
    .replace(
      "const tools = {",
      `const tools = {
  now: mutation({ description: "Opens one at once", input: z.object({}) }, async (ctx: Any) => {
    try { await ctx.needs.shop.open(); return "opened"; } catch (error: Any) { return error.message; }
  }),`,
    )}${more}
const g: Any = globalThis;
const told = async (does: () => Promise<Any>) => {
  try {
    return (await does()) ?? null;
  } catch (error: Any) {
    if (!error.code) return { error: error.message };
    return JSON.parse(JSON.stringify({ code: error.code, what: error.what, reason: error.reason, retryable: error.retryable }));
  }
};
export default app({
  work: durable({ input: any }, async (step, { steps }: Any) => {
    const all: Any[] = [];
    let handle = "";
    for (const [i, one] of steps.entries()) {
      if (typeof one === "string") {
        await step.sleep("rest " + i, one as "1 minute");
        continue;
      }
      const did: Any = await step.do("part " + i, { retries: { limit: 1, delay: 1 }, timeout: "10 minutes" }, async (ctx: Any) => {
        let visit: Any;
        let kept = "";
        const said: Any[] = [];
        for (const [verb, ...args] of one.do)
          said.push(await told(async () => {
            if (verb === "open") return void (visit = await ctx.needs.shop.open(...args));
            if (verb === "resume") return void (visit = await ctx.needs.shop.resume(args[0] ?? handle));
            if (verb === "keep") return void (kept = await visit.keep());
            return visit[verb](...args);
          }));
        if (one.fails && !g[one.fails]) {
          g[one.fails] = true;
          throw new Error("the page changed");
        }
        return { said, kept };
      });
      if (did.kept) handle = did.kept;
      all.push(did.said);
    }
    return all;
  }),
});
`,
  ...TABLES,
});

type Handled = VisitAnswer | Promise<VisitAnswer>;

/** The stand-in: as many browsers as `atOnce`, and `does` for what a page answers. */
export function standInComputer() {
  /** The Visits whose browser is open there, with their sites. */
  const open = new Map<string, string[]>();
  const commands: VisitCommand[] = [];
  const closed: string[] = [];
  const it = {
    open,
    commands,
    closed,
    atOnce: 4,
    offline: false,
    /** What its runner refuses everything with. */
    refuses: null as MachineErrorCode | null,
    asked: 0,
    does: (_: VisitCommand): Handled => ({ value: null }),
    /** Its runner starts again, and knows no Visit of before. */
    restart: () => open.clear(),
  };
  const call: MachineCaller["call"] = async (_machine, asked) => {
    const request: MachineRequest = asked;
    if (it.offline) throw new MachineOfflineError("studio", null);
    if (request.op === "visit.close") {
      closed.push(request.visit);
      return { closed: open.delete(request.visit) } as never;
    }
    if (it.refuses) throw new MachineRequestError(it.refuses, "no");
    if (request.op === "visit.open") {
      it.asked++;
      if (open.size >= it.atOnce) return { busy: true } as never;
      open.set(request.visit, request.sites);
      return { opened: true } as never;
    }
    if (request.op !== "visit.do") throw new Error(`not asked of an app: ${request.op}`);
    const answer: VisitAnswer = open.has(request.visit)
      ? await it.does(request.command)
      : { refused: { code: "visit_expired", reason: "computer_restarted" } };
    commands.push(request.command);
    return answer as never;
  };
  return Object.assign(it, { call });
}

export type StandIn = ReturnType<typeof standInComputer>;

/** A connected computer of the workspace's whose owner lets apps open a browser there, but for what `over` says. */
export async function addComputer(f: Fixture, over: Partial<typeof schema.machines.$inferInsert> = {}) {
  const [machine] = await f.db
    .insert(schema.machines)
    .values({
      ...{ orgId: f.org.id, name: "Studio", pairedByUserId: f.owner.id, protocol: VISITS_PROTOCOL },
      ...{ access: { folders: [], tools: { claude: false, codex: false, commands: false, apps: true } } },
      ...{ online: true, lastSeenAt: new Date() },
      ...over,
    })
    .returning();
  return machine as typeof schema.machines.$inferSelect;
}

/** The app, live, its browser on `computer`. `approves` null: nobody decided yet. */
export async function visitsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  {
    files = visiting(),
    computer = standInComputer(),
    approves = true,
    againMs = 5,
  }: { files?: Record<string, string>; computer?: Pick<StandIn, "call">; approves?: boolean; againMs?: number } = {},
) {
  let visits: AppVisits | undefined;
  let machine: typeof schema.machines.$inferSelect | undefined;
  const app: Awaited<ReturnType<typeof App>> = await executionsApp(
    sandbox,
    files,
    undefined,
    undefined,
    approves
      ? async (f, pieces) => {
          machine = await addComputer(f);
          return pieces.map(
            ({ id, kind }): ReachApproval => (kind === "browser" ? { id, computer: machine?.id } : { id }),
          );
        }
      : null,
    undefined,
    undefined,
    (f, now) => {
      visits = createAppVisits({ db: f.db, machines: computer, now, againMs });
      return visits;
    },
  );
  const its = visits as AppVisits;
  const { workspaceAppVisits, auditLog } = schema;
  return {
    ...app,
    machine: machine as typeof schema.machines.$inferSelect,
    visits: its,
    rows: () =>
      app.f.db
        .select()
        .from(workspaceAppVisits)
        .where(eq(workspaceAppVisits.appId, app.app.id))
        .orderBy(workspaceAppVisits.id),
    audited: () => app.f.db.select().from(auditLog).where(eq(auditLog.action, "workspace_app.visit")),
    /** Starts `work` over these steps and has all of it done; answers with what each command came to. */
    async visit(...steps: (string | { do: unknown[][]; fails?: string })[]) {
      const id = await app.start("work", { steps });
      await app.settle();
      await its.settled();
      const row = await app.row(id);
      if (row.state !== "done") throw new Error(`${row.state}: ${JSON.stringify(row.halt)}`);
      return row.result as unknown[][];
    },
    /** The workers' look, and every close it asked for. */
    async tick() {
      await its.tick();
      await its.settled();
    },
  };
}
