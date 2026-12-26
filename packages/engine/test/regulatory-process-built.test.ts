/**
 * An agent builds the monthly documents of `docs/examples/regulatory-process` with what it has for building: the guide's
 * topics and the tools `create_app` and `change_app`. Its model is a stand-in, which writes what the example holds: this
 * shows that the way there is open, and not that a real model would find it from the guide.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import {
  appAccess,
  callFromPage,
  createAppToolSource,
  decideReachRequest,
  drainOutbox,
  postPersonMessage,
  type ToolSource,
} from "../src/index";
import { use } from "./assignments-app";
import { executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { channel } from "./places-app";
import { SOURCE } from "./regulatory-process-app";
import { addComputer, SYSTEM, visitsApp } from "./visits-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

/** The topics that hold what the example is written with. */
const TOPICS = [
  "data",
  "durable",
  "schedules",
  "visits",
  "accounts",
  "agents",
  "notifications",
  "files",
  "pages",
  "tools",
];

test("an agent can read the guide's topics, sends the app's files, and it is live once a person approved what it reaches", async () => {
  let builder: ToolSource | undefined;
  const skill = "building-workspace-apps";
  const calls = [
    use("load_skill", { name: skill }),
    ...TOPICS.map((topic) => use("read_skill_file", { name: skill, path: `${topic}.md` })),
    use("create_app", { name: "Monthly documents" }),
    use("change_app", {
      app: "monthly-documents",
      message: "Collects each client's documents and leaves an email as a draft",
      changes: Object.entries(SOURCE)
        .filter(([path]) => path !== "README.md")
        .map(([path, text]) => ({ op: "write", path, text })),
    }),
  ];
  const heard: string[] = [];
  const reply = (request: ModelRequest) => {
    heard.push(JSON.stringify(request.messages.at(-1)));
    return calls[heard.length - 1] ?? { chunks: ["It begins on the first of the month."] };
  };
  const late: ToolSource = {
    name: "apps",
    tools: async (ctx, brief) => (await builder?.tools(ctx, brief)) ?? [],
  };
  // Beside another app, whose server's side it shares.
  const a = await visitsApp(sandbox, {
    files: { "index.ts": `${PRELUDE}export default app({});`, ...TABLES },
    workspace: { toolSources: [late], skillTools: true, reply },
  });
  const { f, deps } = a;
  builder = createAppToolSource({ ...deps, publicUrl: "https://chat.example.com" });
  for (const scope of ["apps:build", "skills:read"])
    await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope }).onConflictDoNothing();
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: `@${f.agent.handle} collect our clients' documents each month`,
  });
  await drainOutbox(f.db, f.handlers);

  expect(heard).toHaveLength(calls.length + 1);
  expect(heard.filter((said) => /"is_?error":true/i.test(said))).toEqual([]);
  const asking = { ...a.asking, app: "monthly-documents" };
  const apps = schema.workspaceApps;
  const live = async () =>
    (
      await f.db
        .select()
        .from(apps)
        .where(and(eq(apps.orgId, f.org.id), eq(apps.handle, asking.app)))
    )[0]?.liveVersionId;
  expect(await live()).toBeNull();
  const { request } = await appAccess(f.db, asking);
  if (!request) throw new Error("it asks for nothing");
  // What whoever approves reads, piece by piece.
  expect(request.pieces.map(({ id }) => id).sort()).toEqual([
    ...["account:city_login", "account:fund_login", "account:mail", "account:revenue_login"],
    ...["agent:helper", "browser:city", "browser:fund", "browser:revenue", "place:desk"],
  ]);
  const machine = await addComputer(f, SYSTEM);
  const desk = (await channel(f, { name: "documents" })).id;
  const binds = {
    browser: { computer: machine.id },
    agent: { agent: { id: f.agent.id, level: "look" as const } },
    place: { place: { channel: desk } },
  };
  await decideReachRequest(
    deps,
    { ...asking, request: request.id },
    request.pieces.map(({ id, kind }) => ({ id, ...binds[kind as keyof typeof binds] })),
  );
  expect(await live()).not.toBeNull();
  const answer = await callFromPage(deps, asking, { tool: "months.list", input: {}, watch: false });
  expect(answer).toMatchObject({ ok: true, value: { missing: 0, months: [] } });
  await a.close();
});
