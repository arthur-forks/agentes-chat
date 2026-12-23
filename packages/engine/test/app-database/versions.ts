/** Versions of an app whose code is no concern: what it is built to is built once. */
import type { AppDeclaration, AppSandbox } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { running, source } from "../../../adapters/test/app-build-contract";

const CODE = { "index.ts": running("") };

/** The source of a Version that brings `migrations`, by their names in the folder. */
export const sourceWith = (migrations: Record<string, string>) =>
  source({
    ...CODE,
    ...Object.fromEntries(Object.entries(migrations).map(([name, text]) => [`migrations/${name}`, text])),
  });

type Tools = AppDeclaration["tools"];

/**
 * Its one tool is `run`, which reads. `seen` counts the builds, `hosts` is what a Version asks to reach, and `tools`
 * what it makes of its tools.
 */
export function builtOnce() {
  const sandbox = createFakeAppSandbox();
  const built = sandbox.build({ orgId: "org", files: source(CODE) });
  const seen = { builds: 0, hosts: [] as string[], tools: (tools: Tools) => tools };
  const build: AppSandbox["build"] = async () => {
    seen.builds++;
    const answer = await built;
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    const { declaration } = answer.built;
    const made = { ...declaration, hosts: seen.hosts, tools: seen.tools(declaration.tools) };
    return { ok: true, built: { ...answer.built, declaration: made } };
  };
  return { build, seen, close: () => sandbox.close() };
}
