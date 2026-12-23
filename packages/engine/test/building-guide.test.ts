import { afterEach, describe, expect, test } from "bun:test";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { built, source } from "../../adapters/test/app-build-contract";
import { buildingGuide, drainOutbox, postPersonMessage, saveSkill, setAppsOn } from "../src/index";
import { type Fixture, setup } from "./fixtures";

const GUIDE = "building-workspace-apps";

let f: Fixture | undefined;
afterEach(async () => {
  setAppsOn(false);
  await f?.close();
  f = undefined;
});

const readGuide = () => {
  setAppsOn(true);
  const guide = buildingGuide();
  if (!guide) throw new Error("no guide");
  return guide;
};

describe("the Building guide", () => {
  test("has a short body, and says every topic it has files for in words", () => {
    const { body, files } = readGuide();
    expect(body.split("\n").length).toBeLessThanOrEqual(100);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter(({ path, title }) => title === path)).toEqual([]);
  });

  test("shows an app that builds as it is written there", async () => {
    // A block's first line names its file: "```ts index.ts".
    const blocks = readGuide().files.flatMap(({ text }) => [...text.matchAll(/^```tsx? (\S+)\n([\s\S]*?)^```$/gm)]);
    const app = Object.fromEntries(blocks.map(([, path = "", code = ""]) => [path, code]));
    expect(Object.keys(app).sort()).toEqual(["index.ts", "lib/split.ts", "page.tsx"]);
    const sandbox = createFakeAppSandbox();
    const { declaration, page } = built(await sandbox.build({ orgId: "org-1", files: source(app) }));
    await sandbox.close();
    expect(declaration.tools.map(({ path }) => path.join("."))).toEqual(["bills.split", "bills.settle"]);
    expect(page).not.toBeNull();
  });

  /** What the agent was told and answered, with a model that loads the guide and then reads a topic. */
  const talk = async (grants: string[]) => {
    const said: string[] = [];
    f = await setup({
      skillTools: true,
      reply: (request) => {
        said.push(JSON.stringify(request));
        const calls = [
          { name: "load_skill", input: { name: GUIDE } },
          { name: "read_skill_file", input: { name: GUIDE, path: "tools.md" } },
        ];
        const call = calls[said.length - 1];
        return call ? { chunks: [], toolUses: [call] } : { chunks: ["ok"] };
      },
    });
    await f.db
      .insert(schema.agentScopes)
      .values(grants.map((scope) => ({ orgId: f?.org.id ?? "", agentId: f?.agent.id ?? "", scope })))
      .onConflictDoNothing();
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev make us an app",
    });
    await drainOutbox(f.db, f.handlers);
    return said;
  };

  test("is listed and read by an agent that may build", async () => {
    setAppsOn(true);
    const said = await talk(["skills:read", "apps:build"]);
    expect(said[0]).toContain(`- ${GUIDE}: `);
    expect(said[1]).toContain("- tools.md: Tools: what an app can do");
    expect(said[2]).toContain("export default defineApp({");
  });

  test("is no other agent's, and nobody's where the server builds no apps", async () => {
    setAppsOn(true);
    const other = await talk(["skills:read", "*"]);
    expect(other[0]).not.toContain(GUIDE);
    expect(other[1]).toContain(`No skill named ${GUIDE}`);
    await f?.close();
    setAppsOn(false);
    const off = await talk(["skills:read", "apps:build"]);
    expect(off[0]).not.toContain(GUIDE);
    expect(off[1]).toContain(`No skill named ${GUIDE}`);
  });

  test("keeps its name to itself", async () => {
    f = await setup();
    const asked = saveSkill({ db: f.db, blobs: f.artifactDeps.blobs }, f.owner.id, f.org.id, {
      name: GUIDE,
      description: "Ours",
      body: "Do as we say",
      metadata: {},
      source: "manual",
    });
    await expect(asked).rejects.toMatchObject({ code: "skill.name_reserved" });
  });
});
