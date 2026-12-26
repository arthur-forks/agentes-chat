/**
 * A Workspace app that has one of everything an app can have, and an agent that tries its Versions with `test_app` and
 * `query_app_test_data`, for the tests of what a test of a Version reaches (ADR 0412 §5, §6).
 */
import { request as httpRequest } from "node:http";
import { schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  connectAppAccount,
  createAgentRuns,
  createAppToolSource,
  createAppVisits,
  createToolGateway,
  insertMessage,
  type PageLooker,
  submitAppVersion,
  type ToolContext,
  takeVisitPart,
} from "../src/index";
import type { AppCallRecords } from "../src/workspace-apps/call-records";
import { type executionsSandbox, type Outside, PRELUDE, TABLES } from "./executions-app";
import { listenersApp } from "./listeners-app";
import { channel, folder } from "./places-app";
import { addComputer, standInComputer } from "./visits-app";

/** What stands for every service outside: it says what it was called with, and answers `/slow` once told to `go`. */
export function outsideService() {
  const seen: { host: string; method: string; path: string; key: string | null; body: string }[] = [];
  const slow = Promise.withResolvers<void>();
  const service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { headers, method } = req;
      const path = new URL(req.url).pathname;
      seen.push({ host: headers.get("host") ?? "", method, path, key: headers.get("x-key"), body: await req.text() });
      if (path === "/slow") await slow.promise;
      return Response.json({ paid: true });
    },
  });
  const outside: Outside = {
    request: ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
      const { method, path, headers, hostname } = options;
      const to = { hostname: "127.0.0.1", port: service.port, method, path, agent: false };
      return httpRequest({ ...to, headers: { host: hostname, ...(headers as object) } } as never, onAnswer as never);
    }) as unknown as Outside["request"],
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
  };
  return { seen, outside, go: slow.resolve, stop: () => service.stop(true) };
}

const written = new Set<string>();
/**
 * Code for `act` to run, by its own text: the App sandbox makes no code of a text, so it is in the source of every Version
 * built from now on. It has `ctx`, what it was `given`, and `LIVE`, which goes with the text (`by`).
 */
export function code(text: string): string {
  written.add(text);
  return text;
}
const BY = "\n//with ";
export const by = (text: string, live: object) => `${text}${BY}${JSON.stringify(live)}`;
/** The same, that answers what it gave, or the error it could catch. */
export const caught = (text: string) =>
  code(`try { return { gave: await (async () => { ${text} })() }; }
  catch (error: Any) { return { name: error.name, code: error.code, what: error.what, reason: error.reason, message: error.message }; }`);

/**
 * Its tool `act`, its Step, its webhooks and its message handler run the `code` they are sent.
 * `fresh`: it also asks for what nobody approved yet, one of each kind. `seal`: its browser
 * shows a certificate, which leaves the whole of it to approve.
 */
export const everything = ({
  fresh = false,
  seal = false,
  more = "",
}: {
  fresh?: boolean;
  seal?: boolean;
  more?: string;
} = {}) => `${PRELUDE.replace(
  "{ AppError,",
  "{ AppError, account, certificate, hmac, generated, listener, need, none, schedule, secret, secrets, webhook,",
).replace(
  'language: "en",',
  `language: "en",
  hosts: ["api.example.com"${fresh ? ', "new.example.com"' : ""}],
  accounts: {
    shop: keyed("api.example.com"),
    shops: account({ scope: "app", many: true, hosts: ["api.example.com"], auth: secrets({ token: secret({ label: "Token" }) }) })${fresh ? ', bank: keyed("bank.example.com")' : ""}${seal ? ', seal: account({ scope: "app", hosts: ["shop.example.com"], auth: secrets({ file: certificate({ label: "Certificate" }) }) })' : ""}
  },
  needs: {
    desk: need.channel({ label: "The desk", post: true, read: "history" }),
    papers: need.folder({ label: "Papers" }),
    helper: need.agent({ label: "Helps" }),
    site: need.browser({ label: "A site", sites: ["shop.example.com"] }),
    keeper: need.person({ label: "Who is asked" }),
    ${fresh ? 'other: need.channel({ label: "Another", post: true, read: "history" }), stranger: need.person({ label: "Another person" }), alone: need.browser({ label: "Another site", sites: ["alone.example.com"] }),' : ""}
  },
  makes: { files: { label: "Files" }, pages: { label: "Pages" }${fresh ? ', tasks: { label: "Tasks" }' : ""} },
  schedules: { nightly: schedule({ every: "1 day" }, (ctx: Any, firing: Any) => note(ctx, "fired " + JSON.stringify(firing))) },
  webhooks: {
    hook: webhook({ methods: ["GET", "POST"], signature: hmac({ header: "x-signature", secret: generated() }), maxBody: "1 KiB",
      respond: { GET: async (_ctx: Any, call: Any) => ({ status: 200, body: "hello " + call.query.who }) }, handle: called }),
    ${fresh ? 'open: webhook({ methods: ["POST"], signature: none(), handle: called }),' : ""}
  },
  listeners: { line: listener({}, line)${fresh ? ", spare: listener({}, line)" : ""} },
  on: { message: (ctx: Any, message: Any) => act(message.text)(ctx, message) },`,
)}
const acts: Record<string, (ctx: Any, given: Any, LIVE: Any) => Promise<Any>> = {
${[...written].map((text) => `${JSON.stringify(text)}: async (ctx, given, LIVE) => { ${text} },`).join("\n")}
};
function act(sent: string) {
  const [text = "", live = "null"] = sent.split(${JSON.stringify(BY)});
  const run = acts[text];
  if (!run) throw new Error("no such code: " + text);
  return (ctx: Any, given?: Any) => run(ctx, given, JSON.parse(live));
}
const keyed = (host: string): Any =>
  account({ scope: "app", hosts: [host], auth: secrets({ key: secret({ label: "Key" }), name: secret({ label: "Name", readable: true }) }) });
const called = (ctx: Any, call: Any) => act(new TextDecoder().decode(call.body))(ctx, call);
async function line(ctx: Any, run: Any) {
  console.log("up");
  run.status("up");
  await new Promise<void>((done) => (run.signal.aborted ? done() : run.signal.addEventListener("abort", () => done())));
}
const goesOn = async (step: Any, given: Any, how: Any) => ({ given, how, after: await step.do("go on", { retries: { limit: 0 } }, async (ctx: Any) => {
  try { return (await (await ctx.needs.site.resume(given.visit)).text("h1")) ?? "on it"; } catch (error: Any) { return error.code; }
}) });
Object.assign(tools, {
  act: mutation({ description: "Runs code", input: z.object({ code: z.string() }) }, (ctx, { code }) => act(code)(ctx)),
});
// ${more}
export default app({
  steps: durable({ input: any }, async (step, code: Any) => step.do("one", { retries: { limit: 0 } }, (ctx) => act(code)(ctx))),
  sleeps: durable({ input: any }, async (step) => {
    await step.sleep("a while", "2 days");
    await step.do("after", (ctx) => note(ctx, "slept"));
    return "up";
  }),
  asks: durable({ input: any }, async (step, brief: Any) => {
    const given = await step.do("give it", (ctx: Any) => ctx.needs.helper.assign({ brief }));
    return step.waitFor(given, { timeout: "10 minutes" });
  }),
  waits: durable({ input: any }, (step) => step.waitFor("answer", { timeout: "1 hour" })),
  hands: durable({ input: any }, async (step, { to, visit: another }: Any) => {
    const given = await step.do("give it", { retries: { limit: 0 } }, async (ctx: Any) => {
      const visit = await ctx.needs.site.open({ profile: "client-1" });
      await visit.goto("https://shop.example.com/orders");
      if (to !== "helper") return visit.handTo(to, { doing: "Solve the captcha of the orders" });
      return ctx.needs.helper.assign({ brief: "Find the order 912.", visit: another ?? (await visit.keep()) });
    });
    return goesOn(step, given, await step.waitFor(given));
  }),
  breaks: durable({ input: any }, async (step) => {
    const failure = { to: "helper", doing: "Reads the total of the orders" };
    try {
      return await step.do("read it", { retries: { limit: 0 }, failure }, async (ctx: Any) => {
        const visit = await ctx.needs.site.open({ profile: "client-1" });
        await visit.goto("https://shop.example.com/orders");
        throw new Error("the total moved");
      });
    } catch (error: Any) {
      if (!error.handedTo) return { handed: null };
      return goesOn(step, error.handedTo, await step.waitFor(error.handedTo));
    }
  }),
});
`;

export type TestedApp = Awaited<ReturnType<typeof testedApp>>;
/** Its Version 1 is live, with all it asks for approved. */
export async function testedApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  { outside, workspace }: Pick<NonNullable<Parameters<typeof listenersApp>[2]>, "outside" | "workspace"> = {},
  index = everything(),
) {
  const made = { desk: "", papers: "", studio: "" };
  const computer = standInComputer();
  const l = await listenersApp(sandbox, index, {
    ...{ outside, workspace },
    blobsOf: (f) => f.artifactDeps.blobs,
    visitsOf(f, now, parts) {
      const { db } = f;
      const { blobs } = parts;
      computer.put = (id, number, bytes) =>
        takeVisitPart({ db, blobs }, { machineId: made.studio, id, number }, async () => bytes);
      return createAppVisits({ db, machines: computer, ...parts, now });
    },
    async approves(f, pieces) {
      made.desk = (await channel(f, { name: "desk" })).id;
      made.papers = (await folder(f, "Papers")).id;
      made.studio = (await addComputer(f)).id;
      const places = {
        "place:desk": { channel: made.desk, history: true },
        "place:papers": { folder: made.papers },
      } as Record<string, object>;
      return pieces.map(({ id, kind }) => ({
        id,
        ...(places[id] ? { place: places[id] } : {}),
        ...(kind === "agent" ? { agent: { id: f.agent.id, level: "look" as const } } : {}),
        ...(kind === "browser" ? { computer: made.studio } : {}),
        ...(kind === "person" ? { person: f.owner.id } : {}),
      })) as never;
    },
  });
  const { f, deps, databases } = l;
  Object.assign(deps.places as object, { pubsub: f.pubsub });
  await connectAppAccount(deps, l.asking, "shop", {
    ...{ over: null, unchecked: true },
    fields: { key: { value: "the key of shop" }, name: { value: "our own name" } },
  });
  await connectAppAccount(deps, l.asking, "shops", {
    ...{ key: "north", over: null },
    fields: { token: { value: "the token of north" } },
  });
  await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope: "apps:build" });
  /** The agent's browser: none, until a test puts one here. */
  const browser: { looker: PageLooker | null } = { looker: null };
  const tools = createAppToolSource({
    ...{ ...deps, appDatabases: databases, executions: l.executions.deps },
    ...{ publicUrl: "https://chat.example.com", computers: { hub: computer } },
    looker: {
      whyNot: async (ctx) => (browser.looker ? browser.looker.whyNot(ctx) : "Your computer studio is offline."),
      look: (ctx, request) => {
        if (!browser.looker) throw new Error("asked of no browser");
        return browser.looker.look(ctx, request);
      },
    },
  });
  const gateway = createToolGateway({ sources: [tools] });

  /** A run that `userId` asked for. */
  const askedBy = async (userId = f.owner.id): Promise<ToolContext> => {
    const trigger = await insertMessage(f.db, {
      ...{ orgId: f.org.id, channelId: f.general.id, author: { type: "person", userId } as const },
      body: "Try the app",
    });
    const [run] = await f.db.transaction((tx) => createAgentRuns(tx, trigger, [f.agent.id], "mention"));
    if (!run) throw new Error("no run");
    return {
      ...{ db: f.db, orgId: f.org.id, agentId: f.agent.id, runId: run.id, channelId: f.general.id },
      ...{ threadRootId: trigger.id, triggerMessageId: trigger.id },
    };
  };
  let ctx = await askedBy();
  const invoke = (name: string, input: Record<string, unknown>) =>
    gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input: { app: "long-work", ...input } });
  const told = async (name: string, input: Record<string, unknown>) => {
    const answer = await invoke(name, input);
    if (answer.type !== "result") throw new Error(`not a result: ${answer.type}`);
    return answer.output as { content: string; isError?: boolean; data?: Record<string, unknown> };
  };
  const test = (input: Record<string, unknown> = {}) => told("test_app", input);
  let newest = 1;
  return {
    ...{ l, f, deps, computer, browser, papers: made.papers, invoke, test },
    /** One of the agent's tools as the gateway has it, and what it calls it with. */
    async tool(name: string) {
      const tool = (await tools.tools(ctx)).find((one) => one.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      return { tool, ctx: { ...ctx, toolUseId: `tu_${crypto.randomUUID()}` } };
    },
    query: (sql?: string, more: Record<string, unknown> = {}) =>
      told("query_app_test_data", { ...(sql === undefined ? {} : { sql }), ...more }),
    /** Once each plain call's record is written. */
    recorded: () => (deps.appSandbox.records as AppCallRecords | undefined)?.flush(),
    /** From now on the agent works for somebody else. */
    async as(userId: string) {
      ctx = await askedBy(userId);
    },
    /** Its next Version, kept and not live. */
    async next(index = everything({ more: `Version ${newest + 1}` }), files: Record<string, string> = {}) {
      const kept = await submitAppVersion(deps, {
        ...{ orgId: f.org.id, appId: l.app.id, base: newest, message: "Another", held: true },
        ...{ files: source({ "index.ts": index, ...TABLES, ...files }), by: { userId: f.owner.id } },
      });
      if (!kept.ok) throw new Error(JSON.stringify(kept));
      newest = kept.version.number;
      return kept.version;
    },
    /** Runs `code` as the page's tool of a Version. */
    act: (sent: string) => test({ run: "tool", name: "act", input: { code: sent } }),
    close: () => l.close(),
  };
}
/** What the app's code answered, from the words of the tool. */
// biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
export function answered({ content }: { content: string }): any {
  const found = /answered in \d+ ms:\n<external_data[^>]*>\n([\s\S]*?)\n<\/external_data>/.exec(content);
  if (!found) throw new Error(`it answered nothing: ${content}`);
  return JSON.parse(found[1] as string);
}
