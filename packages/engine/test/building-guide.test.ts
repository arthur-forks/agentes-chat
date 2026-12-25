import { afterEach, describe, expect, test } from "bun:test";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, schema } from "@agenteschat/db";
import { built, source } from "../../adapters/test/app-build-contract";
import { buildingGuide, drainOutbox, postPersonMessage, saveSkill, setAgentSkills, setAppsOn } from "../src/index";
import { type Fixture, setup } from "./fixtures";
import { PHONES, PHONES_PAGE } from "./phones-app";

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
    const { declaration, page } = built(await sandbox.build({ orgId: "org-1", appId: "app-1", files: source(app) }));
    await sandbox.close();
    expect(declaration.tools.map(({ path }) => path.join("."))).toEqual(["bills.split", "bills.settle"]);
    expect(page).not.toBeNull();
  });

  test("shows an app that signs in by itself, which builds with its page and declares that it does", async () => {
    const { index, ...others } = PHONES;
    const files = source({ "index.ts": index, "page.tsx": PHONES_PAGE, ...others });
    const sandbox = createFakeAppSandbox();
    const { declaration, page } = built(await sandbox.build({ orgId: "org-1", appId: "app-1", files }));
    await sandbox.close();
    expect(declaration.accounts.phone).toMatchObject({ auth: "held", many: true, reconnectAt: "/phones" });
    expect(page).not.toBeNull();
  });

  test("shows a certificate declared and used by code that builds", async () => {
    const text = readGuide().files.find(({ path }) => path === "accounts.md")?.text ?? "";
    const about = text.slice(text.indexOf("## A certificate"));
    const [declared, used] = [...about.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map(([, code]) => code);
    const index = `import { account, certificate, defineApp, mutation, secrets, z } from "@agenteschat/app";
export default defineApp({ name: "Taxes", description: "Sends them", language: "en", accounts: { ${declared} }, tools: {
  send: mutation({ description: "Sends", input: z.object({ text: z.string() }) }, async (ctx, { text }) => {
    ${used}
    return { certificate, chain, size: signature.byteLength };
  }),
} });`;
    const sandbox = createFakeAppSandbox();
    const files = source({ "index.ts": index });
    const { declaration } = built(await sandbox.build({ orgId: "org-1", appId: "app-1", files }));
    await sandbox.close();
    expect(declaration.accounts.taxes).toMatchObject({ fields: { company: { field: "certificate" } } });
  });

  test("shows one account for each client, checked and gone through by code that builds", async () => {
    const text = readGuide().files.find(({ path }) => path === "accounts.md")?.text ?? "";
    const about = text.slice(text.indexOf("## One for each client"));
    const [declared, used] = [...about.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map(([, code]) => code);
    const index = `import { account, defineApp, durable, mutation, plain, secret, secrets, z } from "@agenteschat/app";
export default defineApp({ name: "Portals", description: "Goes through them", language: "en", accounts: { ${declared} },
  durable: { collect: durable({ input: z.object({ client: z.string() }) }, async () => null) },
  tools: { go: mutation({ description: "Goes", input: z.object({}) }, async (ctx) => { ${used} return null; }) },
});`;
    const sandbox = createFakeAppSandbox();
    const { declaration } = built(
      await sandbox.build({ orgId: "org-1", appId: "app-1", files: source({ "index.ts": index }) }),
    );
    await sandbox.close();
    expect(declaration.accounts.portal).toMatchObject({ many: true, auth: "secrets" });
  });

  /** What an agent with these grants alone was told, with a model that loads the guide, a topic and the team's skill. */
  const talk = async (grants: string[]) => {
    const said: string[] = [];
    f = await setup({
      skillTools: true,
      reply: (request) => {
        // The line about a skill for people is written by a model too, with no tools.
        if (!request.tools?.length) return { chunks: ["ok"] };
        said.push(JSON.stringify(request));
        const calls = [
          { name: "load_skill", input: { name: GUIDE } },
          { name: "read_skill_file", input: { name: GUIDE, path: "tools.md" } },
          { name: "load_skill", input: { name: "deploy" } },
        ];
        const call = calls[said.length - 1];
        return call ? { chunks: [], toolUses: [call] } : { chunks: ["ok"] };
      },
    });
    const { id: skillId } = await saveSkill({ db: f.db, blobs: f.artifactDeps.blobs }, f.owner.id, f.org.id, {
      name: "deploy",
      description: "Before any deploy",
      body: "Tell the team first",
      metadata: {},
      source: "manual",
    });
    await setAgentSkills(f.db, f.owner.id, f.org.id, f.agent.id, [{ skillId, enabled: true }]);
    // The guide only reads, so an agent that asks before every change doesn't ask for it.
    await f.db.update(schema.agents).set({ approvalsLevel: "always" }).where(eq(schema.agents.id, f.agent.id));
    await f.db.delete(schema.agentScopes).where(eq(schema.agentScopes.agentId, f.agent.id));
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
    expect(said[3]).toContain("Tell the team first");
  });

  test("is listed and read by one that may build and has no skills, and nothing else of the workspace's", async () => {
    setAppsOn(true);
    const said = await talk(["apps:build"]);
    expect(said[0]).toContain(`- ${GUIDE}: `);
    expect(said[0]).not.toContain("Before any deploy");
    expect(said[1]).toContain("- tools.md: Tools: what an app can do");
    expect(said[2]).toContain("export default defineApp({");
    expect(said[3]).not.toContain("Tell the team first");
    expect(said[3]).toContain(`The only skill you have is ${GUIDE}`);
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
