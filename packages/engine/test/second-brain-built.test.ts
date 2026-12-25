/**
 * An agent builds the second brain of `docs/examples/second-brain` with what it has for building: the guide's topics and
 * the tools `create_app` and `change_app`. Its model is a stand-in, which writes what the example holds: this shows that
 * the way there is open, and not that a real model would find it from the guide.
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
import { executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { approvesBrain, SOURCE } from "./second-brain-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

/** The topics that hold what the example is written with. */
const TOPICS = ["data", "places", "messages", "schedules", "durable", "agents", "views", "pages", "tools"];

test("an agent can read the guide's topics, sends the app's files, and it is live once a person approved what it reaches", async () => {
  let builder: ToolSource | undefined;
  const calls = [
    use("load_skill", { name: "building-workspace-apps" }),
    ...TOPICS.map((topic) => use("read_skill_file", { name: "building-workspace-apps", path: `${topic}.md` })),
    use("read_app", { path: "@agenteschat/app/types.ts" }),
    use("create_app", { name: "Second brain" }),
    use("change_app", {
      app: "second-brain",
      message: "Notes of each night, and answers with their sources",
      changes: Object.entries(SOURCE)
        .filter(([path]) => path !== "README.md")
        .map(([path, text]) => ({ op: "write", path, text })),
    }),
  ];
  const heard: string[] = [];
  const reply = (request: ModelRequest) => {
    heard.push(JSON.stringify(request.messages.at(-1)));
    return calls[heard.length - 1] ?? { chunks: ["It writes its first notes tonight."] };
  };
  const late: ToolSource = {
    name: "apps",
    tools: async (ctx, brief) => (await builder?.tools(ctx, brief)) ?? [],
  };
  const a = await executionsApp(
    sandbox,
    { "index.ts": `${PRELUDE}export default app({});`, ...TABLES },
    undefined,
    (f) => f.artifactDeps.blobs,
    undefined,
    undefined,
    { toolSources: [late], skillTools: true, reply },
  );
  const { f, deps } = a;
  builder = createAppToolSource({ ...deps, publicUrl: "https://chat.example.com" });
  for (const scope of ["apps:build", "skills:read"])
    await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope }).onConflictDoNothing();
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: `@${f.agent.handle} make us a second brain`,
  });
  await drainOutbox(f.db, f.handlers);

  expect(heard).toHaveLength(calls.length + 1);
  for (const [at, topic] of TOPICS.entries()) expect(heard[at + 2]).toContain(`# ${topicTitle[topic]}`);
  expect(heard.filter((said) => /"is_?error":true/i.test(said))).toEqual([]);
  const asking = { ...a.asking, app: "second-brain" };
  const live = async () =>
    (
      await f.db
        .select({ live: schema.workspaceApps.liveVersionId })
        .from(schema.workspaceApps)
        .where(and(eq(schema.workspaceApps.orgId, f.org.id), eq(schema.workspaceApps.handle, "second-brain")))
    )[0]?.live;
  expect(await live()).toBeNull();
  const { request } = await appAccess(f.db, asking);
  if (!request) throw new Error("it asks for nothing");
  // What whoever approves reads, piece by piece.
  expect(request.pieces.map(({ id }) => id).sort()).toEqual([
    ...["agent:writer", "place:decisions", "place:handbook", "place:papers", "place:team", "view"],
  ]);
  await decideReachRequest(deps, { ...asking, request: request.id }, await approvesBrain(f, request.pieces, {}));
  expect(await live()).not.toBeNull();
  const answer = await callFromPage(deps, asking, { tool: "notes.places", input: {}, watch: false });
  expect(answer).toMatchObject({ ok: true, value: { places: [{ stands: "open" }, { stands: "open" }] } });
  await a.close();
});

const topicTitle: Record<string, string> = Object.fromEntries(
  await Promise.all(
    TOPICS.map(async (topic) => {
      const text = await Bun.file(`${import.meta.dir}/../../app/skills/${topic}.md`).text();
      return [topic, /^# (.+)$/m.exec(text)?.[1] ?? ""];
    }),
  ),
);
